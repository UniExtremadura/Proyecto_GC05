
import { SolicitudError } from '../services/solicitudes.js';
import { getAmbitoCuenta } from '../security/facultades.js';
import { registrarConsultas } from './solicitudes.js';

// SCRUM-149 / US-021: historial de recuperacion.

const ROLES_PERMITIDOS = new Set([
  'USUARIO',
  'CONSERJE',
  'ADMINISTRADOR',
]);

async function obtenerAmbito(client, userId) {
  const ambito = await getAmbitoCuenta(
    client,
    userId,
    { lock: true },
  );

  if (!ambito) {
    throw new SolicitudError(401, 'Debes iniciar sesión.');
  }

  if (!ROLES_PERMITIDOS.has(ambito.rol)) {
    throw new SolicitudError(403, 'No tienes permisos.');
  }

  if (ambito.rol === 'CONSERJE' && !ambito.facultadId) {
    throw new SolicitudError(
      403,
      'No tienes ninguna facultad asignada.',
    );
  }

  return ambito;
}

// El ambito se obtiene del servidor, nunca del cliente.
function filtroAmbito(ambito) {
  switch (ambito.rol) {
    case 'USUARIO':
      return {
        sql: 's.solicitante_id = $1',
        params: [ambito.id],
      };

    case 'CONSERJE':
      return {
        sql: 'h.facultad_id = $1',
        params: [ambito.facultadId],
      };

    case 'ADMINISTRADOR':
      return {
        sql: 'TRUE',
        params: [],
      };

    default:
      throw new SolicitudError(403, 'No tienes permisos.');
  }
}

// Unifica los cuatro tipos de eventos sin duplicar
// las creaciones y decisiones ya almacenadas.
const CONSULTA_EVENTOS = `
  SELECT eventos.*, u.email AS "actorCorreo"
  FROM (
    SELECT
      s.id,
      'CREACION' AS tipo,
      s.solicitante_id AS "actorId",
      'USUARIO' AS "actorRol",
      s.created_at AS fecha,
      'SOLICITUD' AS entidad,
      NULL::varchar AS "estadoAnterior",
      'Pendiente' AS "estadoNuevo",
      NULL::varchar AS motivo,
      1 AS orden
    FROM solicitudes_recuperacion s
    WHERE s.id = $1

    UNION ALL

    SELECT
      c.id,
      'CONSULTA',
      c.actor_id,
      c.actor_rol,
      c.created_at,
      'SOLICITUD',
      c.estado,
      c.estado,
      NULL::varchar,
      2
    FROM solicitud_consultas c
    WHERE c.solicitud_id = $1

    UNION ALL

    SELECT
      d.id,
      'DECISION',
      d.conserje_id,
      'CONSERJE',
      d.created_at,
      'SOLICITUD',
      d.estado_anterior,
      d.estado_nuevo,
      d.motivo,
      3
    FROM solicitud_decisiones d
    WHERE d.solicitud_id = $1

    UNION ALL

    SELECT
      e.id,
      'ENTREGA',
      e.actor_id,
      'CONSERJE',
      e.created_at,
      'HALLAZGO',
      e.estado_anterior,
      e.estado_nuevo,
      e.motivo,
      4
    FROM solicitud_entregas e
    WHERE e.solicitud_id = $1
  ) eventos
  JOIN usuarios u ON u.id = eventos."actorId"
  ORDER BY eventos.fecha ASC, eventos.orden ASC, eventos.id ASC
`;

export function createHistorialRepository(pool) {
  async function transaction(work) {
    if (!pool) {
      throw new SolicitudError(
        503,
        'El historial de recuperación no está disponible.',
      );
    }

    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const result = await work(client);

      await client.query('COMMIT');

      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    // US-021-AC-02, AC-03, AC-04 y AC-07.
    async list(userId, { limit = 200, offset = 0 } = {}) {
      return transaction(async client => {
        const ambito = await obtenerAmbito(client, userId);
        const filtro = filtroAmbito(ambito);

        const { rows } = await client.query(
          `SELECT
             s.id,
             s.hallazgo_id AS "hallazgoId",
             h.descripcion AS "hallazgoDescripcion",
             f.nombre AS facultad,
             s.estado,
             h.estado AS "hallazgoEstado",
             to_json(s.created_at) #>> '{}' AS "creadaEn",
             to_json(s.decidida_en) #>> '{}' AS "decididaEn"
           FROM solicitudes_recuperacion s
           JOIN hallazgos h ON h.id = s.hallazgo_id
           JOIN facultades f ON f.id = h.facultad_id
           WHERE ${filtro.sql}
           ORDER BY s.created_at DESC, s.id DESC
           LIMIT $${filtro.params.length + 1}
           OFFSET $${filtro.params.length + 2}
           FOR SHARE OF h`,
          [...filtro.params, limit, offset],
        );

        await registrarConsultas(client, ambito, rows);

        return rows;
      });
    },

    // US-021-AC-01 a AC-07.
    async get(userId, solicitudId, rolEsperado) {
      return transaction(async client => {
        const ambito = await obtenerAmbito(client, userId);

        if (ambito.rol !== rolEsperado) {
          throw new SolicitudError(
            403,
            'No tienes permisos para consultar este historial.',
          );
        }

        const filtro = filtroAmbito(ambito);
        const params = [...filtro.params, solicitudId];

        // Mantiene el mismo orden de bloqueo que US-011:
        // cuenta y asignacion, hallazgo y solicitud.
        const { rows: [referencia] } = await client.query(
          `SELECT s.id
           FROM solicitudes_recuperacion s
           JOIN hallazgos h ON h.id = s.hallazgo_id
           WHERE ${filtro.sql}
             AND s.id = $${params.length}
           FOR SHARE OF h`,
          params,
        );

        if (!referencia) {
          throw new SolicitudError(
            404,
            'Solicitud no encontrada.',
          );
        }

        const { rows: [solicitud] } = await client.query(
          `SELECT id, estado
           FROM solicitudes_recuperacion
           WHERE id = $1
           FOR SHARE`,
          [referencia.id],
        );

        if (!solicitud) {
          throw new SolicitudError(
            404,
            'Solicitud no encontrada.',
          );
        }

        await registrarConsultas(
          client,
          ambito,
          [solicitud],
        );

        const { rows } = await client.query(
          CONSULTA_EVENTOS,
          [solicitud.id],
        );

        const historial = rows.map(evento => ({
          id: evento.id,
          fecha: evento.fecha,
          accion: evento.tipo,

          actor: {
            rol: evento.actorRol,
            correo:
              ambito.rol === 'ADMINISTRADOR' ||
              evento.actorId === ambito.id
                ? evento.actorCorreo
                : null,
          },

          entidad: evento.entidad,
          estadoAnterior: evento.estadoAnterior,
          estadoNuevo: evento.estadoNuevo,
          motivo: evento.motivo,
        }));

        return {
          solicitudId: solicitud.id,
          historial,
        };
      });
    },
  };
}
