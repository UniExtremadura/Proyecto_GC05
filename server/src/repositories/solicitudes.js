import { randomUUID } from 'node:crypto';
import { SolicitudError } from '../services/solicitudes.js';
import { getAmbitoCuenta } from '../security/facultades.js';

const REVISION_NO_DISPONIBLE = 'La revisión de solicitudes no está disponible.';
const NO_ENCONTRADA = 'Solicitud no encontrada.';

// SCRUM-149 / US-021-AC-01: registro de consultas autorizadas.
// Conserva el actor, su rol y el estado observado en ese momento.
// Debe ejecutarse dentro de la transaccion de la consulta.
export async function registrarConsultas(client, ambito, solicitudes) {
  if (solicitudes.length === 0) return;

  await client.query(
    `INSERT INTO solicitud_consultas
       (id, solicitud_id, actor_id, actor_rol, estado, created_at)
     SELECT eventos.id,
            eventos.solicitud_id,
            $3::uuid,
            $4::varchar,
            eventos.estado,
            clock_timestamp()
       FROM unnest(
         $1::uuid[],
         $2::uuid[],
         $5::varchar[]
       ) AS eventos(id, solicitud_id, estado)`,
    [
      solicitudes.map(() => randomUUID()),
      solicitudes.map(solicitud => solicitud.id),
      ambito.id,
      ambito.rol,
      solicitudes.map(solicitud => solicitud.estado),
    ],
  );
}


// SCRUM-149 / US-021: comprueba el rol y el ambito actuales
// dentro de la misma transaccion que registra la consulta.
async function autorizarConsulta(client, userId, rolEsperado) {
  const ambito = await getAmbitoCuenta(
    client,
    userId,
    { lock: true },
  );

  if (!ambito) {
    throw new SolicitudError(401, 'Debes iniciar sesión.');
  }

  if (ambito.rol !== rolEsperado) {
    throw new SolicitudError(
      403,
      'No tienes permisos para consultar estas solicitudes.',
    );
  }

  if (ambito.rol === 'CONSERJE' && !ambito.facultadId) {
    throw new SolicitudError(
      403,
      'No tienes ninguna facultad asignada.',
    );
  }

  return ambito;
}

// SCRUM-145 / US-011: motivo con el que se rechazan las demás solicitudes Pendiente
// de un hallazgo cuando se entrega a la persona con la solicitud validada.
export const MOTIVO_HALLAZGO_ENTREGADO =
  'El objeto ya se ha entregado a la persona que acreditó ser su propietaria.';

const MENSAJES_DECISION = {
  Validada: ['SOLICITUD_VALIDADA', 'Tu solicitud de recuperación ha sido validada.'],
  Rechazada: ['SOLICITUD_RECHAZADA', 'Tu solicitud de recuperación ha sido rechazada.'],
};

// Datos que ve Conserjería en el listado (US-011-AC-02). Nunca se usan en vistas públicas.
const CAMPOS_REVISION = `
  s.id,
  s.hallazgo_id AS "hallazgoId",
  s.justificacion,
  s.estado,
  to_json(s.created_at) #>> '{}' AS "creadaEn",
  to_json(s.decidida_en) #>> '{}' AS "decididaEn",
  u.nombre AS "solicitanteNombre",
  u.apellidos AS "solicitanteApellidos",
  h.descripcion AS "hallazgoDescripcion",
  to_char(h.fecha_hallazgo, 'YYYY-MM-DD') AS "fechaHallazgo",
  h.estado AS "hallazgoEstado",
  h.punto_entrega AS "puntoEntrega",
  f.nombre AS facultad,
  c.nombre AS categoria`;

const ORIGEN_REVISION = `
  FROM solicitudes_recuperacion s
  JOIN usuarios u ON u.id = s.solicitante_id
  JOIN hallazgos h ON h.id = s.hallazgo_id
  JOIN facultades f ON f.id = h.facultad_id
  JOIN categorias c ON c.id = h.categoria_id`;

/**
 * SCRUM-145 / US-011-AC-01 y AC-09: facultad activa asignada al Conserje.
 * Con lock, la cuenta y la asignación no pueden cambiar hasta terminar la decisión.
 */
async function facultadDelConserje(client, userId, { lock = false } = {}) {
  const { rows: [cuenta] } = await client.query(
    `SELECT rol FROM usuarios WHERE id = $1 AND activo${lock ? ' FOR SHARE' : ''}`,
    [userId],
  );
  if (!cuenta) throw new SolicitudError(401, 'Debes iniciar sesión.');
  if (cuenta.rol !== 'CONSERJE') {
    throw new SolicitudError(403, 'Solo Conserjería puede revisar solicitudes de recuperación.');
  }

  const { rows: [asignacion] } = await client.query(
    `SELECT a.facultad_id AS "facultadId"
       FROM asignaciones_conserje a
       JOIN facultades f ON f.id = a.facultad_id
      WHERE a.usuario_id = $1 AND f.activo${lock ? ' FOR SHARE OF a, f' : ''}`,
    [userId],
  );
  if (!asignacion) throw new SolicitudError(403, 'No tienes ninguna facultad asignada.');
  return asignacion.facultadId;
}

/**
 * Bloquea el hallazgo y después la solicitud, siempre en este orden, para que decidir
 * y registrar la entrega no se bloqueen entre sí. Una solicitud de otra facultad se
 * trata como inexistente (404), igual que en el resto de recursos ajenos.
 */
async function bloquearSolicitud(client, solicitudId, facultadId) {
  const { rows: [ref] } = await client.query(
    'SELECT hallazgo_id FROM solicitudes_recuperacion WHERE id = $1',
    [solicitudId],
  );
  if (!ref) throw new SolicitudError(404, NO_ENCONTRADA);

  const { rows: [hallazgo] } = await client.query(
    'SELECT id, estado, facultad_id FROM hallazgos WHERE id = $1 FOR UPDATE',
    [ref.hallazgo_id],
  );
  if (!hallazgo || hallazgo.facultad_id !== facultadId) {
    throw new SolicitudError(404, NO_ENCONTRADA);
  }

  const { rows: [solicitud] } = await client.query(
    `SELECT id, estado, solicitante_id
       FROM solicitudes_recuperacion
      WHERE id = $1
      FOR UPDATE`,
    [solicitudId],
  );
  if (!solicitud) throw new SolicitudError(404, NO_ENCONTRADA);

  return { hallazgo, solicitud };
}

/** Cambia el estado, guarda la trazabilidad (AC-08) y el aviso al Usuario (AC-07). */
async function registrarDecision(client, avisos, { solicitud, conserjeId, estado, texto }) {
  const { rows: [actualizada] } = await client.query(
    `UPDATE solicitudes_recuperacion
        SET estado = $2,
            motivo_rechazo = $3,
            instrucciones_recogida = $4,
            decidida_en = CURRENT_TIMESTAMP
      WHERE id = $1 AND estado = 'Pendiente'
      RETURNING id,
                hallazgo_id AS "hallazgoId",
                estado,
                motivo_rechazo AS "motivoRechazo",
                instrucciones_recogida AS "instruccionesRecogida",
                to_json(decidida_en) #>> '{}' AS "decididaEn"`,
    [
      solicitud.id,
      estado,
      estado === 'Rechazada' ? texto : null,
      estado === 'Validada' ? texto : null,
    ],
  );
  if (!actualizada) {
    throw new SolicitudError(409, 'La solicitud ya tiene una decisión y no puede cambiarse.');
  }

  await client.query(
    `INSERT INTO solicitud_decisiones
       (id, solicitud_id, conserje_id, estado_anterior, estado_nuevo, motivo)
     VALUES ($1, $2, $3, 'Pendiente', $4, $5)`,
    [randomUUID(), solicitud.id, conserjeId, estado, estado === 'Rechazada' ? texto : null],
  );

  const [tipo, mensaje] = MENSAJES_DECISION[estado];
  await client.query(
    `INSERT INTO notificaciones (id, usuario_id, solicitud_id, tipo, mensaje, detalle)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [randomUUID(), solicitud.solicitante_id, solicitud.id, tipo, mensaje, texto],
  );

  avisos.push({ solicitanteId: solicitud.solicitante_id, decision: actualizada });
  return actualizada;
}

export function createSolicitudRepository(pool, { sendDecisionNotice } = {}) {
  async function transaction(work) {
    if (!pool) throw new SolicitudError(503, REVISION_NO_DISPONIBLE);
    const client = await pool.connect();
    const avisos = [];
    let result;
    try {
      await client.query('BEGIN');
      result = await work(client, avisos);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    if (sendDecisionNotice) {
      for (const aviso of avisos) await sendDecisionNotice(aviso);
    }
    return result;
  }

  return {
    // SCRUM-145 / US-011: solicitudes de la facultad del Conserje.
    // SCRUM-149 / US-021: registrar las consultas autorizadas.
    async listForReview(userId, estado) {
      return transaction(async client => {
        const ambito = await autorizarConsulta(
          client,
          userId,
          'CONSERJE',
        );

        const { rows } = await client.query(
          `SELECT ${CAMPOS_REVISION}
             ${ORIGEN_REVISION}
            WHERE h.facultad_id = $1
              AND s.estado = $2
              AND ($2 = 'Pendiente' OR h.estado = 'Activo')
            ORDER BY COALESCE(s.decidida_en, s.created_at) ASC, s.id ASC
            LIMIT 200
            FOR SHARE OF h`,
          [ambito.facultadId, estado],
        );

        await registrarConsultas(client, ambito, rows);

        return rows;
      });
    },

    // SCRUM-145 / US-011: detalle privado para Conserjeria.
    // SCRUM-149 / US-021: registrar la consulta autorizada.
    async getForReview(userId, solicitudId) {
      return transaction(async client => {
        const ambito = await autorizarConsulta(
          client,
          userId,
          'CONSERJE',
        );

        const { rows: [solicitud] } = await client.query(
          `SELECT ${CAMPOS_REVISION},
                  s.motivo_rechazo AS "motivoRechazo",
                  s.instrucciones_recogida AS "instruccionesRecogida",
                  r.rasgos AS "rasgosPrivados"
             ${ORIGEN_REVISION}
             LEFT JOIN hallazgo_rasgos_privados r
               ON r.hallazgo_id = h.id
            WHERE s.id = $1 AND h.facultad_id = $2
            FOR SHARE OF h`,
          [solicitudId, ambito.facultadId],
        );

        if (!solicitud) return null;

        await registrarConsultas(client, ambito, [solicitud]);

        return solicitud;
      });
    },

    // SCRUM-145 / US-011-AC-04 a AC-08 y AC-10: validar o rechazar una solicitud Pendiente.
    async decide(userId, solicitudId, { estado, texto }) {
      return transaction(async (client, avisos) => {
        const facultadId = await facultadDelConserje(client, userId, { lock: true });
        const { hallazgo, solicitud } = await bloquearSolicitud(client, solicitudId, facultadId);

        if (solicitud.estado !== 'Pendiente') {
          throw new SolicitudError(409, 'La solicitud ya tiene una decisión y no puede cambiarse.');
        }

        if (estado === 'Validada') {
          if (hallazgo.estado !== 'Activo') {
            throw new SolicitudError(409, 'El hallazgo ya no está activo.');
          }
          const { rowCount } = await client.query(
            `SELECT 1 FROM solicitudes_recuperacion
              WHERE hallazgo_id = $1 AND estado = 'Validada' AND id <> $2`,
            [hallazgo.id, solicitud.id],
          );
          if (rowCount) {
            throw new SolicitudError(409, 'Ya hay otra solicitud validada para este hallazgo.');
          }
        }

        return registrarDecision(client, avisos, { solicitud, conserjeId: userId, estado, texto });
      });
    },

    // SCRUM-145 / US-011-AC-04: el hallazgo pasa a Devuelto al completar la entrega.
    async deliver(userId, solicitudId) {
      return transaction(async (client, avisos) => {
        const facultadId = await facultadDelConserje(client, userId, { lock: true });
        const { hallazgo, solicitud } = await bloquearSolicitud(client, solicitudId, facultadId);

        if (solicitud.estado !== 'Validada') {
          throw new SolicitudError(409, 'Solo se puede registrar la entrega de una solicitud validada.');
        }
        if (hallazgo.estado !== 'Activo') {
          throw new SolicitudError(409, 'El hallazgo ya no está activo.');
        }

        await client.query(
          `UPDATE hallazgos SET estado = 'Devuelto', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [hallazgo.id],
        );
        await client.query(
          `INSERT INTO hallazgo_historial_estados
             (id, hallazgo_id, usuario_id, estado_anterior, estado_nuevo, motivo)
           VALUES ($1, $2, $3, 'Activo', 'Devuelto', $4)`,
          [randomUUID(), hallazgo.id, userId, 'Entregado por Conserjería tras validar la solicitud de recuperación.'],
        );
        // SCRUM-149 / US-021: vincular la entrega a su solicitud.
        // Se registra dentro de la misma transaccion que devuelve
        // el hallazgo y rechaza las demas solicitudes pendientes.
        await client.query(
          `INSERT INTO solicitud_entregas
             (id, solicitud_id, actor_id,
              estado_anterior, estado_nuevo, motivo)
           VALUES ($1, $2, $3, 'Activo', 'Devuelto', $4)`,
          [
            randomUUID(),
            solicitud.id,
            userId,
            'Entregado por Conserjería tras validar la solicitud de recuperación.',
          ],
        );


        // Las demás solicitudes Pendiente del hallazgo ya no pueden prosperar: se rechazan con motivo.
        const { rows: pendientes } = await client.query(
          `SELECT id, estado, solicitante_id
             FROM solicitudes_recuperacion
            WHERE hallazgo_id = $1 AND estado = 'Pendiente'
            ORDER BY id
            FOR UPDATE`,
          [hallazgo.id],
        );
        for (const pendiente of pendientes) {
          await registrarDecision(client, avisos, {
            solicitud: pendiente,
            conserjeId: userId,
            estado: 'Rechazada',
            texto: MOTIVO_HALLAZGO_ENTREGADO,
          });
        }

        return {
          solicitudId: solicitud.id,
          hallazgoId: hallazgo.id,
          hallazgoEstado: 'Devuelto',
          solicitudesRechazadas: pendientes.length,
        };
      });
    },

    // SCRUM-131 / US-019: consultar únicamente las solicitudes propias.
    // SCRUM-149 / US-021: registrar las consultas autorizadas.
    async listOwn(userId) {
      return transaction(async client => {
        const ambito = await autorizarConsulta(
          client,
          userId,
          'USUARIO',
        );

        const { rows } = await client.query(
          `SELECT s.id,
                  s.hallazgo_id AS "hallazgoId",
                  s.estado,
                  CASE WHEN s.estado = 'Rechazada'
                    THEN s.motivo_rechazo ELSE NULL
                  END AS "motivoRechazo",
                  CASE WHEN s.estado = 'Validada'
                    THEN s.instrucciones_recogida ELSE NULL
                  END AS "instruccionesRecogida",
                  to_json(s.created_at) #>> '{}' AS "creadaEn",

                  h.descripcion AS "hallazgoDescripcion",
                  to_char(h.fecha_hallazgo, 'YYYY-MM-DD') AS "fechaHallazgo",
                  f.nombre AS facultad,
                  c.nombre AS categoria
             FROM solicitudes_recuperacion s
             JOIN hallazgos h ON h.id = s.hallazgo_id
             JOIN facultades f ON f.id = h.facultad_id
             JOIN categorias c ON c.id = h.categoria_id
            WHERE s.solicitante_id = $1
            ORDER BY s.created_at DESC, s.id DESC
            LIMIT 200`,
          [ambito.id],
        );

        await registrarConsultas(client, ambito, rows);

        return rows;
      });
    },

    // SCRUM-131 / US-019: detalle de una solicitud propia.
    // SCRUM-149 / US-021: registrar la consulta autorizada.
    async getOwn(userId, solicitudId) {
      return transaction(async client => {
        const ambito = await autorizarConsulta(
          client,
          userId,
          'USUARIO',
        );

        const { rows: [solicitud] } = await client.query(
          `SELECT s.id,
                  s.hallazgo_id AS "hallazgoId",
                  s.justificacion,
                  s.estado,
                  CASE WHEN s.estado = 'Rechazada'
                    THEN s.motivo_rechazo ELSE NULL
                  END AS "motivoRechazo",
                  CASE WHEN s.estado = 'Validada'
                    THEN s.instrucciones_recogida ELSE NULL
                  END AS "instruccionesRecogida",
                  to_json(s.created_at) #>> '{}' AS "creadaEn",
                  h.descripcion AS "hallazgoDescripcion",
                  to_char(h.fecha_hallazgo, 'YYYY-MM-DD') AS "fechaHallazgo",
                  f.nombre AS facultad,
                  c.nombre AS categoria
             FROM solicitudes_recuperacion s
             JOIN hallazgos h ON h.id = s.hallazgo_id
             JOIN facultades f ON f.id = h.facultad_id
             JOIN categorias c ON c.id = h.categoria_id
            WHERE s.id = $1
              AND s.solicitante_id = $2`,
          [solicitudId, ambito.id],
        );

        if (!solicitud) return null;

        await registrarConsultas(client, ambito, [solicitud]);

        return solicitud;
      });
    },
    async create(userId, hallazgoId, justificacion) {
      if (!pool) throw new SolicitudError(503, 'La creación de solicitudes no está disponible.');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows: [user] } = await client.query(
          'SELECT rol FROM usuarios WHERE id = $1 AND activo FOR SHARE', [userId],
        );
        if (!user) throw new SolicitudError(401, 'Debes iniciar sesión.');
        if (user.rol !== 'USUARIO') throw new SolicitudError(403, 'Tu cuenta no puede crear solicitudes.');

        // Mantiene el hallazgo activo hasta terminar la creación, incluso si se intenta retirar a la vez.
        const { rows: [hallazgo] } = await client.query(
          'SELECT estado FROM hallazgos WHERE id = $1 FOR SHARE', [hallazgoId],
        );
        if (!hallazgo) throw new SolicitudError(404, 'Hallazgo no encontrado.');
        if (hallazgo.estado !== 'Activo') throw new SolicitudError(409, 'El hallazgo ya no está activo.');

        const { rows: [solicitud] } = await client.query(
          `INSERT INTO solicitudes_recuperacion (id, solicitante_id, hallazgo_id, justificacion)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (solicitante_id, hallazgo_id) WHERE estado = 'Pendiente' DO NOTHING
           RETURNING id, estado, created_at AS "creadaEn"`,
          [randomUUID(), userId, hallazgoId, justificacion],
        );
        if (!solicitud) throw new SolicitudError(409, 'Ya tienes una solicitud pendiente para este hallazgo.');

        await client.query('COMMIT');
        return solicitud;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
