// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { changeCuentaActivo, changeCuentaRol, listCuentas } from './cuentas.js';

afterEach(() => vi.unstubAllGlobals());
const ok = data => ({ ok: true, status: 200, json: async () => data });
const list = { cuentas: [], total: 0, pagina: 1, limite: 20 };

it('consulta una página de 20 cuentas con la sesión existente', async () => {
  const fetch = vi.fn().mockResolvedValue(ok(list));
  vi.stubGlobal('fetch', fetch);
  expect(await listCuentas()).toEqual(list);
  expect(fetch).toHaveBeenCalledWith('/api/admin/cuentas?pagina=1&limite=20', { method: 'GET', credentials: 'same-origin' });
});
it('combina búsqueda por correo, rol, estado inactivo y paginación', async () => {
  const fetch = vi.fn().mockResolvedValue(ok({ ...list, pagina: 2 }));
  vi.stubGlobal('fetch', fetch);
  await listCuentas({ email: '  ficticio+prueba@example.com ', rol: 'CONSERJE', activo: false, pagina: 2 });
  const params = new URL(fetch.mock.calls[0][0], 'http://localhost').searchParams;
  expect(Object.fromEntries(params)).toEqual({ pagina: '2', limite: '20', email: 'ficticio+prueba@example.com', rol: 'CONSERJE', activo: 'false' });
});
it.each(['USUARIO', 'ADMINISTRADOR'])('cambia a %s enviando solo el nuevo rol', async rol => {
  const fetch = vi.fn().mockResolvedValue(ok({ id: 'id', rol }));
  vi.stubGlobal('fetch', fetch);
  await changeCuentaRol('id', rol);
  expect(fetch).toHaveBeenCalledWith('/api/admin/cuentas/id/rol', {
    method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rol }),
  });
});
it.each([true, false])('envía activo=%s como booleano, sin datos ajenos a la acción', async activo => {
  const fetch = vi.fn().mockResolvedValue(ok({ id: 'id', activo }));
  vi.stubGlobal('fetch', fetch);
  await changeCuentaActivo('id', activo);
  expect(fetch).toHaveBeenCalledWith('/api/admin/cuentas/id/estado', expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ activo }) }));
});
it.each([400, 409])('mantiene el mensaje de negocio %s del servidor', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({ message: 'No se puede desactivar al último administrador activo.' }) }));
  await expect(changeCuentaActivo('id', false)).rejects.toMatchObject({ status, message: 'No se puede desactivar al último administrador activo.' });
});
it.each([401, 403, 404, 413, 415, 429, 500, 503])('HTTP %s no expone errores internos', async status => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({ message: 'SQL secreto' }) }));
  await expect(listCuentas()).rejects.toMatchObject({ status });
  await expect(listCuentas()).rejects.not.toThrow('SQL secreto');
});
it('no repite un cambio de rol cuando falla la conexión', async () => {
  const fetch = vi.fn().mockRejectedValue(new Error('red'));
  vi.stubGlobal('fetch', fetch);
  await expect(changeCuentaRol('id', 'USUARIO')).rejects.toMatchObject({ status: 0 });
  expect(fetch).toHaveBeenCalledOnce();
});
it.each([null, {}, { ...list, cuentas: null }, { ...list, total: -1 }, { ...list, pagina: 0 }])('rechaza respuestas de listado no válidas: %o', async data => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(data)));
  await expect(listCuentas()).rejects.toThrow('La respuesta del servidor no es válida.');
});
it('rechaza una respuesta que no sea JSON', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => { throw new Error(); } }));
  await expect(listCuentas()).rejects.toThrow('La respuesta del servidor no es válida.');
});
