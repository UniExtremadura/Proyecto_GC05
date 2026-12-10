import { afterEach, expect, it, vi } from 'vitest';
import { listAuditoria, validateAuditFilters } from './auditoria.js';

afterEach(() => vi.unstubAllGlobals());
const entry = () => ({ id: 'audit-1', fecha: '2026-12-04T12:00:00Z', actor: { id: 'admin-1', email: 'admin@example.com' },
  operacion: 'CAMBIO_ROL', elemento: { tipo: 'CUENTA', id: 'user-1', nombre: 'usuario@example.com' }, anterior: { rol: 'USUARIO' }, posterior: { rol: 'ADMINISTRADOR' } });
const result = () => ({ registros: [entry()], total: 1, pagina: 1, limite: 20 });
function stub(data = result(), status = 200) {
  const fetch = vi.fn().mockResolvedValue({ ok: status === 200, status, json: async () => data });
  vi.stubGlobal('fetch', fetch); return fetch;
}
it('envía únicamente un GET con cookie, sin caché, filtros codificados y señal de cancelación', async () => {
  const fetch = stub(); const controller = new AbortController();
  await listAuditoria({ actor: ' admin+test@example.com ', operacion: 'CAMBIO_ROL', elemento: 'CUENTA', desde: '2026-12-01', hasta: '2026-12-04' }, { signal: controller.signal });
  const [url, options] = fetch.mock.calls[0]; const params = new URL(url, 'http://localhost').searchParams;
  expect(url.startsWith('/api/admin/auditoria?')).toBe(true);
  expect(Object.fromEntries(params)).toEqual({ pagina: '1', limite: '20', actor: 'admin+test@example.com', operacion: 'CAMBIO_ROL', elemento: 'CUENTA', desde: '2026-12-01', hasta: '2026-12-04' });
  expect(options).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
  expect(options).not.toHaveProperty('body');
});
it('omite filtros vacíos y admite un listado sin resultados', async () => {
  const fetch = stub({ registros: [], total: 0, pagina: 1, limite: 20 });
  expect((await listAuditoria()).registros).toEqual([]);
  expect(fetch.mock.calls[0][0]).toBe('/api/admin/auditoria?pagina=1&limite=20');
});
it('descarta campos privados en todos los niveles y conserva valores administrativos falsos y nulos', async () => {
  const data = result(); data.secreto = 'no'; data.registros[0].actor.passwordHash = 'no';
  data.registros[0].elemento.descripcionPrivada = 'no'; data.registros[0].token = 'no';
  data.registros[0].anterior = { activo: false, nombre: null, facultadId: 'f-1', passwordHash: 'no', solicitud: { motivo: 'no' } };
  stub(data); const safe = await listAuditoria();
  expect(JSON.stringify(safe)).not.toContain('"no"');
  expect(safe.registros[0].anterior).toEqual({ activo: false, nombre: null, facultadId: 'f-1' });
  expect(safe.registros[0].actor).toEqual({ id: 'admin-1', email: 'admin@example.com' });
});
it.each([400, 401, 403, 404, 429, 500, 503])('controla el error HTTP %i sin mostrar mensajes internos', async status => {
  stub({ message: 'SQL password=secreto' }, status);
  await expect(listAuditoria()).rejects.toMatchObject({ status, message: expect.not.stringContaining('SQL') });
});
it('controla una caída de red y propaga cancelaciones sin tratarlas como error del usuario', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('interno')).mockRejectedValueOnce(new DOMException('cancelado', 'AbortError')));
  await expect(listAuditoria()).rejects.toMatchObject({ status: 0 });
  await expect(listAuditoria()).rejects.toMatchObject({ name: 'AbortError' });
});
it.each([
  { desde: '2026-12-05', hasta: '2026-12-04' }, { desde: '2026-02-30' }, { hasta: 'no-fecha' },
  { pagina: 0 }, { limite: 101 }, { operacion: 'BORRAR_TODO' }, { elemento: 'SOLICITUD_PRIVADA' }, { actor: 'x'.repeat(255) },
])('rechaza filtros inválidos antes de consultar: %j', async filters => {
  const fetch = stub(); await expect(listAuditoria(filters)).rejects.toMatchObject({ status: 400 }); expect(fetch).not.toHaveBeenCalled();
});
it('acepta un día inclusivo y años bisiestos sin transformar las fechas en el cliente', () => {
  expect(validateAuditFilters({ desde: '2028-02-29', hasta: '2028-02-29' })).toBe('');
});
it.each([
  data => { data.registros[0].fecha = 'fecha-inválida'; },
  data => { data.registros[0].actor = null; },
  data => { data.registros[0].elemento.tipo = 'SOLICITUD'; },
  data => { data.registros[0].operacion = 'DESCONOCIDA'; },
  data => { data.registros[0].posterior = { nombre: { token: 'no' } }; },
  data => { data.pagina = 2; }, data => { data.total = -1; }, data => { data.registros = {}; },
])('rechaza respuestas incompatibles con el contrato', async mutate => {
  const data = result(); mutate(data); stub(data); await expect(listAuditoria()).rejects.toMatchObject({ status: 200 });
});
it('controla un 200 que devuelve HTML o JSON ilegible', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => { throw new Error('HTML'); } }));
  await expect(listAuditoria()).rejects.toMatchObject({ status: 200 });
});
