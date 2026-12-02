/** SCRUM-73: contrato de la API de asignaciones de Ángel (SCRUM-143).
 * La cookie de sesión identifica al administrador. No se envía el rol del actor.
 * Las mutaciones no se reintentan solas: un fallo de red no prueba que no se guardaran.
 */
export class ConserjeApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const messages = {
  401: 'Tu sesión ha caducado. Inicia sesión de nuevo.',
  403: 'No tienes permisos para gestionar asignaciones.',
  415: 'No se han podido enviar los datos en el formato esperado.',
  429: 'Demasiados intentos. Inténtalo más tarde.',
  503: 'La gestión de asignaciones no está disponible en este momento.',
};

async function request(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`/api/admin${path}`, {
      method, credentials: 'same-origin',
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ConserjeApiError(0, 'No se pudo confirmar la operación. Comprueba la conexión y actualiza el listado antes de volver a intentarlo.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // 400, 404 y 409 traen el motivo concreto de SCRUM-143 (cuenta o facultad inexistente, inactiva...).
    const business = [400, 404, 409].includes(response.status);
    throw new ConserjeApiError(response.status,
      (business && typeof data?.message === 'string' ? data.message : messages[response.status]) || 'No se ha podido completar la operación.');
  }
  if (!data || typeof data !== 'object') throw new ConserjeApiError(response.status, 'La respuesta del servidor no es válida.');
  return data;
}

export async function listConserjes() {
  const data = await request('/conserjes');
  if (!Array.isArray(data.conserjes)) throw new ConserjeApiError(200, 'La respuesta del servidor no es válida.');
  return data.conserjes;
}

/** Concede el rol Conserje con esa facultad o, si ya lo era, le cambia la facultad. */
export const assignConserje = (cuentaId, facultadId) =>
  request(`/cuentas/${encodeURIComponent(cuentaId)}/asignacion`, 'PUT', { facultadId });

/** Quita el rol Conserje y su asignación: la cuenta vuelve a ser Usuario. */
export const revokeConserje = (cuentaId) =>
  request(`/cuentas/${encodeURIComponent(cuentaId)}/asignacion`, 'DELETE');
