/** SCRUM-77: contrato de la API del historial de Ángel (SCRUM-149, ver Readme · US-021).
 * Solo lectura (US-021-AC-06): no existe ninguna operación para cambiar el historial.
 * El servidor decide el ámbito con el rol guardado en PostgreSQL, no con lo que envíe el cliente.
 */
export class HistorialApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const messages = {
  400: 'No se ha podido cargar esa página del historial.',
  401: 'Tu sesión ha caducado. Inicia sesión de nuevo.',
  403: 'Tu cuenta no puede consultar este historial.',
  404: 'La solicitud no existe o no está dentro de lo que puedes consultar.',
  503: 'El historial no está disponible en este momento.',
};

// Cada rol consulta el detalle por su propia ruta (US-021-AC-02, AC-03 y AC-04).
const DETALLE = {
  USUARIO: id => `/api/solicitudes/${id}/historial`,
  CONSERJE: id => `/api/conserjeria/solicitudes/${id}/historial`,
  ADMINISTRADOR: id => `/api/admin/solicitudes/${id}/historial`,
};

async function getJson(path, key) {
  let response;
  try {
    response = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  } catch {
    throw new HistorialApiError(0, 'No se pudo conectar con el servidor. Comprueba la conexión.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new HistorialApiError(response.status, messages[response.status] || 'No se ha podido cargar el historial.');
  if (!Array.isArray(data?.[key])) throw new HistorialApiError(response.status, 'La respuesta del servidor no es válida.');
  return data;
}

export const TAMANO_PAGINA = 20;

/** Solicitudes del ámbito del actor, de la más reciente a la más antigua. */
export const getSolicitudesHistorial = (offset = 0) =>
  getJson(`/api/solicitudes/historial?limit=${TAMANO_PAGINA}&offset=${offset}`, 'solicitudes');

/** Eventos de una solicitud en orden cronológico. */
export function getHistorialSolicitud(rol, solicitudId) {
  const path = DETALLE[rol];
  if (!path) return Promise.reject(new HistorialApiError(403, messages[403]));
  return getJson(path(encodeURIComponent(solicitudId)), 'historial');
}
