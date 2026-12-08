/** SCRUM-153 / SCRUM-154: contrato confirmado e implementado en el servidor por SCRUM-154.
 * Único punto de conexión: GET /api/admin/auditoria con cookie de sesión.
 * Ver el contrato y ejemplo de respuesta en Readme.md (US-026).
 * Raúl debe comprobar sesión y rol en el servidor, filtrar/paginar en SQL y
 * devolver exclusivamente datos administrativos. Este filtro visual no sustituye eso.
 */
export const AUDIT_OPERATIONS = {
  CREACION: 'Creación', EDICION: 'Edición', ACTIVACION: 'Activación',
  DESACTIVACION: 'Desactivación', CAMBIO_ROL: 'Cambio de rol',
  ASIGNACION: 'Asignación de Conserje', REVOCACION: 'Revocación de Conserje',
};
export const AUDIT_ELEMENTS = {
  CUENTA: 'Cuenta', FACULTAD: 'Facultad', CENTRO: 'Centro',
  CATEGORIA: 'Categoría', ASIGNACION_CONSERJE: 'Asignación de Conserje',
};
export const AUDIT_FIELDS = {
  email: 'Correo', rol: 'Rol', activo: 'Estado activo', nombre: 'Nombre',
  facultadId: 'ID de facultad', facultadNombre: 'Facultad', centroId: 'ID de centro',
  categoriaId: 'ID de categoría', conserjeId: 'ID de Conserje', usuarioId: 'ID de cuenta',
};
export class AuditApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const invalid = () => new AuditApiError(200, 'La respuesta de auditoría no tiene el formato esperado.');
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 500;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

export function validateAuditFilters({ desde = '', hasta = '' }) {
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if ((desde && !validDate(desde)) || (hasta && !validDate(hasta))) return 'Introduce fechas válidas.';
  if (desde && hasta && desde > hasta) return 'La fecha inicial no puede ser posterior a la fecha final.';
  return '';
}
function safeState(value) {
  if (value === null || value === undefined) return null;
  if (!object(value)) throw invalid();
  // Nunca pintar el JSON completo: descartar contraseñas, tokens, solicitudes,
  // avisos y cualquier campo ajeno al contrato administrativo, incluso si llega por error.
  return Object.fromEntries(Object.keys(AUDIT_FIELDS).filter(key => Object.hasOwn(value, key)).map(key => {
    const item = value[key];
    if (item !== null && typeof item !== 'boolean' &&
        !(typeof item === 'number' && Number.isFinite(item)) && !(typeof item === 'string' && item.length <= 500)) throw invalid();
    return [key, item];
  }));
}
function normalizeEntry(entry) {
  if (!object(entry) || !text(entry.id) || !text(entry.fecha) || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(entry.fecha) ||
      !Number.isFinite(Date.parse(entry.fecha)) || !Object.hasOwn(AUDIT_OPERATIONS, entry.operacion) ||
      !object(entry.actor) || !text(entry.actor.id) || !text(entry.actor.email) ||
      !object(entry.elemento) || !Object.hasOwn(AUDIT_ELEMENTS, entry.elemento.tipo) || !text(entry.elemento.id) ||
      (entry.elemento.nombre != null && !text(entry.elemento.nombre))) throw invalid();
  return {
    id: entry.id, fecha: entry.fecha, operacion: entry.operacion,
    actor: { id: entry.actor.id, email: entry.actor.email },
    elemento: { tipo: entry.elemento.tipo, id: entry.elemento.id, nombre: entry.elemento.nombre ?? null },
    anterior: safeState(entry.anterior), posterior: safeState(entry.posterior),
  };
}
export async function listAuditoria({ actor = '', operacion = '', elemento = '', desde = '', hasta = '', pagina = 1, limite = 20 } = {}, { signal } = {}) {
  const error = validateAuditFilters({ desde, hasta });
  if (error || actor.trim().length > 254 || !Number.isSafeInteger(pagina) || pagina < 1 ||
      !Number.isSafeInteger(limite) || limite < 1 || limite > 100 ||
      (operacion && !Object.hasOwn(AUDIT_OPERATIONS, operacion)) || (elemento && !Object.hasOwn(AUDIT_ELEMENTS, elemento))) {
    throw new AuditApiError(400, error || 'Revisa los filtros de auditoría.');
  }
  const params = new URLSearchParams({ pagina: String(pagina), limite: String(limite) });
  Object.entries({ actor: actor.trim(), operacion, elemento, desde, hasta }).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });
  let response;
  try {
    response = await fetch(`/api/admin/auditoria?${params}`, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store', signal });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new AuditApiError(0, 'No se pudo conectar con el servidor. Comprueba la conexión e inténtalo de nuevo.');
  }
  const messages = {
    400: 'Los filtros de auditoría no son válidos. Revísalos e inténtalo de nuevo.',
    401: 'Tu sesión ha caducado. Inicia sesión de nuevo.',
    403: 'Solo los administradores pueden consultar la auditoría.',
    404: 'La consulta de auditoría todavía no está disponible.',
    429: 'Demasiadas consultas. Inténtalo más tarde.',
    503: 'La consulta de auditoría no está disponible en este momento.',
  };
  if (!response.ok) throw new AuditApiError(response.status, messages[response.status] || 'No se ha podido cargar la auditoría. Inténtalo de nuevo.');
  const data = await response.json().catch(() => null);
  if (!object(data) || !Array.isArray(data.registros) || !Number.isSafeInteger(data.total) || data.total < 0 ||
      data.pagina !== pagina || data.limite !== limite || data.registros.length > limite || data.registros.length > data.total) throw invalid();
  return { registros: data.registros.map(normalizeEntry), total: data.total, pagina: data.pagina, limite: data.limite };
}
