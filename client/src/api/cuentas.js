/** SCRUM-138: contrato de cuentas de SCRUM-140. Cookie de sesión; sin roles del actor ni credenciales.
 * Conserje se consulta/filtra aquí, pero se asigna o revoca en US-025.
 * Nunca reintentar un PATCH automáticamente: una respuesta perdida no implica que no se guardó.
 */
export class CuentaApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const messages = {
  401: 'Tu sesión ha caducado. Inicia sesión de nuevo.',
  403: 'No tienes permisos para administrar cuentas.',
  404: 'La cuenta ya no está disponible. Actualiza el listado.',
  413: 'Los datos enviados son demasiado grandes.',
  415: 'No se han podido enviar los datos en el formato esperado.',
  429: 'Demasiados intentos. Inténtalo más tarde.',
  503: 'La administración de cuentas no está disponible en este momento.',
};
async function request(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`/api/admin/cuentas${path}`, {
      method, credentials: 'same-origin',
      ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new CuentaApiError(0, 'No se pudo confirmar la operación. Comprueba la conexión y actualiza el listado antes de volver a intentarlo.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const business = response.status === 400 || response.status === 409;
    throw new CuentaApiError(response.status,
      (business && typeof data?.message === 'string' ? data.message : messages[response.status]) || 'No se ha podido completar la operación.');
  }
  if (!data || typeof data !== 'object') throw new CuentaApiError(response.status, 'La respuesta del servidor no es válida.');
  return data;
}

export async function listCuentas({ email = '', rol = '', activo = '', pagina = 1, limite = 20 } = {}) {
  const params = new URLSearchParams({ pagina: String(pagina), limite: String(limite) });
  if (email.trim()) params.set('email', email.trim());
  if (rol) params.set('rol', rol);
  // Enviar false explícitamente: omitirlo significaría mostrar todos los estados.
  if (activo !== '' && activo !== null && activo !== undefined) params.set('activo', String(activo));
  const data = await request(`?${params}`);
  if (!Array.isArray(data.cuentas) || !Number.isSafeInteger(data.total) || data.total < 0 ||
      !Number.isSafeInteger(data.pagina) || data.pagina < 1 || !Number.isSafeInteger(data.limite) || data.limite < 1) {
    throw new CuentaApiError(200, 'La respuesta del servidor no es válida.');
  }
  return data;
}
export const changeCuentaRol = (id, rol) => request(`/${encodeURIComponent(id)}/rol`, 'PATCH', { rol });
export const changeCuentaActivo = (id, activo) => request(`/${encodeURIComponent(id)}/estado`, 'PATCH', { activo });
