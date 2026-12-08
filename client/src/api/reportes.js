async function request(path, options) {
  const response = await fetch(path, { credentials: 'same-origin', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    // SCRUM-151: se conserva el código HTTP para que la interfaz distinga 401, 403 y 409.
    throw Object.assign(new Error(data?.message || 'No se pudo completar la operación de reportes.'),
      { status: response.status });
  }
  return data;
}

// SCRUM-151 / US-022-AC-03: los mismos motivos que valida el servidor (services/reportes.js).
export const MOTIVOS_REPORTE = Object.freeze(['Inapropiado', 'Falso', 'Datos personales', 'Otro']);
export const COMENTARIO_REPORTE_MAX = 1000;

export const getMotivosReporte = () => request('/api/reportes/motivos');
export const crearReporte = datos => request('/api/reportes', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(datos),
});
export const getReportes = (moderacion, pagina) =>
  request(`${moderacion ? '/api/admin/reportes' : '/api/reportes/mios'}?pagina=${pagina}`);
export const revisarReporte = id =>
  request(`/api/admin/reportes/${encodeURIComponent(id)}/revision`, { method: 'PATCH' });
