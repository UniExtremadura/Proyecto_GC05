import { AuditoriaError } from '../services/auditoria.js';

/**
 * SCRUM-154 / US-026: indica a los triggers de la migración 016 quién realiza la operación.
 * Solo dura hasta el final de la transacción actual. Sin actor no se registra nada.
 */
export async function fijarActor(client, actorId) {
  if (actorId) {
    await client.query("SELECT set_config('lostfound.actor_id', $1, true)", [actorId]);
  }
}

/**
 * Ejecuta una operación administrativa en una transacción con su actor.
 * Sin actor no hay nada que auditar y la consulta se ejecuta como antes, directamente.
 */
export async function transaccionAuditada(pool, actorId, trabajo) {
  if (!actorId) return trabajo(pool);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await fijarActor(client, actorId);
    const resultado = await trabajo(client);
    await client.query('COMMIT');
    return resultado;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Campos administrativos que puede contener un estado (US-026-AC-06).
const CAMPOS_ESTADO = new Set([
  'email', 'rol', 'activo', 'nombre', 'facultadId', 'facultadNombre',
  'centroId', 'categoriaId', 'conserjeId', 'usuarioId',
]);

function estadoAdministrativo(valor) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null;
  return Object.fromEntries(Object.entries(valor).filter(([clave, dato]) =>
    CAMPOS_ESTADO.has(clave) &&
    (dato === null || typeof dato === 'boolean' || typeof dato === 'number' || typeof dato === 'string')));
}

const escaparLike = texto => texto.replace(/[\\%_]/g, '\\$&');

export function createAuditoriaRepository(pool) {
  return {
    // SCRUM-154 / US-026-AC-03: filtros combinados, orden estable y paginación en SQL.
    async list({ actorId = null, actorEmail = null, operacion = null, elemento = null,
      desde = null, hasta = null, limite = 20, offset = 0 } = {}) {
      if (!pool) throw new AuditoriaError(503, 'La consulta de auditoría no está disponible.');

      // Las fechas son días completos en hora peninsular, con el cambio de horario incluido.
      const filtros = `
        WHERE ($1::uuid IS NULL OR a.actor_id = $1)
          AND ($2::text IS NULL OR u.email ILIKE '%' || $2 || '%')
          AND ($3::text IS NULL OR a.operacion = $3)
          AND ($4::text IS NULL OR a.elemento_tipo = $4)
          AND ($5::date IS NULL OR a.fecha >= ($5::date)::timestamp AT TIME ZONE 'Europe/Madrid')
          AND ($6::date IS NULL OR a.fecha < ($6::date + 1)::timestamp AT TIME ZONE 'Europe/Madrid')`;
      const parametros = [
        actorId, actorEmail === null ? null : escaparLike(actorEmail),
        operacion, elemento, desde, hasta,
      ];

      const { rows } = await pool.query(
        `SELECT a.id::text AS id,
                to_char(a.fecha AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS fecha,
                a.operacion,
                a.actor_id::text AS "actorId",
                u.email AS "actorEmail",
                a.elemento_tipo AS "elementoTipo",
                a.elemento_id::text AS "elementoId",
                a.elemento_nombre AS "elementoNombre",
                a.anterior,
                a.posterior
           FROM auditoria_administrativa a
           JOIN usuarios u ON u.id = a.actor_id
           ${filtros}
          ORDER BY a.fecha DESC, a.id DESC
          LIMIT $7 OFFSET $8`,
        [...parametros, limite, offset],
      );

      const { rows: [{ total }] } = await pool.query(
        `SELECT COUNT(*)::integer AS total
           FROM auditoria_administrativa a
           JOIN usuarios u ON u.id = a.actor_id
           ${filtros}`,
        parametros,
      );

      return {
        total,
        registros: rows.map(fila => ({
          id: fila.id,
          fecha: fila.fecha,
          operacion: fila.operacion,
          actor: { id: fila.actorId, email: fila.actorEmail },
          elemento: { tipo: fila.elementoTipo, id: fila.elementoId, nombre: fila.elementoNombre },
          anterior: estadoAdministrativo(fila.anterior),
          posterior: estadoAdministrativo(fila.posterior),
        })),
      };
    },
  };
}
