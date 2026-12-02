/**
 * SCRUM-143 / US-025: control del ambito territorial.
 *
 * Las comprobaciones con bloqueo deben ejecutarse utilizando
 * el mismo cliente PostgreSQL y dentro de la transaccion
 * de la operacion protegida.
 */

export async function getAmbitoCuenta(client, userId, { lock = false } = {}) {
  const { rows: [cuenta] } = await client.query(
    'SELECT id, rol, activo FROM usuarios WHERE id = $1' +
    (lock ? ' FOR SHARE' : ''),
    [userId],
  );

  if (!cuenta || !cuenta.activo) {
    return null;
  }

  if (cuenta.rol !== 'CONSERJE') {
    return {
      id: cuenta.id,
      rol: cuenta.rol,
      facultadId: null,
    };
  }

  const { rows: [asignacion] } = await client.query(
    'SELECT a.facultad_id AS "facultadId" ' +
    'FROM asignaciones_conserje a ' +
    'JOIN facultades f ON f.id = a.facultad_id ' +
    'WHERE a.usuario_id = $1 AND f.activo = TRUE' +
    (lock ? ' FOR SHARE OF a, f' : ''),
    [cuenta.id],
  );

  return {
    id: cuenta.id,
    rol: cuenta.rol,
    facultadId: asignacion?.facultadId ?? null,
  };
}

/**
 * Comprueba el ambito territorial de gestion de hallazgos.
 * Conserva los permisos anteriores de Usuario y Administrador.
 * No sustituye las comprobaciones de autoria.
 */
export function puedeGestionarFacultad(ambito, facultadId) {
  if (!ambito || typeof facultadId !== 'string') {
    return false;
  }

  if (ambito.rol === 'USUARIO' ||
      ambito.rol === 'ADMINISTRADOR') {
    return true;
  }

  return puedeRevisarFacultad(ambito, facultadId);
}

/**
 * La revision de solicitudes requiere el rol Conserje
 * y una asignacion activa a la facultad correspondiente.
 */
export function puedeRevisarFacultad(ambito, facultadId) {
  return Boolean(
    ambito &&
    ambito.rol === 'CONSERJE' &&
    ambito.facultadId &&
    typeof facultadId === 'string' &&
    ambito.facultadId.toLowerCase() === facultadId.toLowerCase()
  );
}

/**
 * SCRUM-143 / US-025-AC-06.
 *
 * Comprueba que una solicitud pertenece a la facultad
 * activa asignada al Conserje.
 *
 * Para operaciones de decision, utilizar lock: true
 * dentro de la misma transaccion que modifica la solicitud.
 */
export async function puedeRevisarSolicitud(
  client,
  userId,
  solicitudId,
  { lock = false } = {},
) {
  const ambito = await getAmbitoCuenta(
    client,
    userId,
    { lock },
  );

  if (!ambito ||
      ambito.rol !== 'CONSERJE' ||
      !ambito.facultadId) {
    return false;
  }

  const { rows: [solicitud] } = await client.query(
    'SELECT h.facultad_id AS "facultadId" ' +
    'FROM solicitudes_recuperacion s ' +
    'JOIN hallazgos h ON h.id = s.hallazgo_id ' +
    'WHERE s.id = $1' +
    (lock ? ' FOR SHARE OF h FOR UPDATE OF s' : ''),
    [solicitudId],
  );

  if (!solicitud) {
    return false;
  }

  return puedeRevisarFacultad(
    ambito,
    solicitud.facultadId,
  );
}
