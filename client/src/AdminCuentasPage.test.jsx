// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { AdminCuentasPage } from './AdminCuentasPage.jsx';
import { HomePage } from './HomePage.jsx';
import { App } from './App.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.location.hash = ''; });
const SELF = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CONSERJE = '33333333-3333-4333-8333-333333333333';
const CREATED = '2026-01-15T10:00:00Z';
const actor = () => ({ id: SELF, email: 'admin@example.com', rol: 'ADMINISTRADOR', activo: true });
const accounts = () => [
  { ...actor(), createdAt: CREATED },
  { id: OTHER, email: 'usuario@example.com', rol: 'USUARIO', activo: true, createdAt: CREATED },
  { id: CONSERJE, email: 'conserje@example.com', rol: 'CONSERJE', activo: false, createdAt: CREATED },
];
const ok = data => ({ ok: true, status: 200, json: async () => data });
const fail = (status, message = '') => ({ ok: false, status, json: async () => ({ message }) });

function stub({ profile = ok(actor()), data = accounts(), mutation, listing } = {}) {
  let items = structuredClone(data);
  const fetch = vi.fn(async (url, options = {}) => {
    if (url === '/api/profile/me') return profile;
    if (options.method === 'PATCH') {
      if (mutation) return mutation(url, options);
      const id = url.split('/')[4];
      const value = JSON.parse(options.body);
      const saved = { ...items.find(item => item.id === id), ...value };
      items = items.map(item => item.id === id ? saved : item);
      return ok(saved);
    }
    if (listing) return listing(url, options);
    const params = new URL(url, 'http://localhost').searchParams;
    const page = Number(params.get('pagina'));
    const filtered = items.filter(item => (!params.get('email') || item.email.includes(params.get('email'))) &&
      (!params.get('rol') || item.rol === params.get('rol')) &&
      (!params.has('activo') || String(item.activo) === params.get('activo')));
    return ok({ cuentas: filtered.slice((page - 1) * 20, page * 20), total: filtered.length, pagina: page, limite: 20 });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
const patches = fetch => fetch.mock.calls.filter(([, options]) => options?.method === 'PATCH');
async function open(options, props = {}) {
  const fetch = stub(options);
  const user = userEvent.setup();
  render(<AdminCuentasPage {...props} />);
  await screen.findByText('usuario@example.com');
  return { user, fetch };
}

it('consulta el perfil real y muestra correo, rol, estado, alta y acciones visibles', async () => {
  const { fetch } = await open();
  expect(fetch.mock.calls[0][0]).toBe('/api/profile/me');
  expect(screen.getByText('Tu cuenta')).toBeInTheDocument();
  expect(screen.getAllByText('15/1/2026')).toHaveLength(3);
  expect(screen.getByRole('button', { name: 'Cambiar rol de usuario@example.com' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Desactivar usuario@example.com' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Activar conserje@example.com' })).toBeVisible();
  expect(screen.getByText('3 cuentas encontradas')).toBeInTheDocument();
});

it('no permite autodesactivarse y explica por qué', async () => {
  const { user, fetch } = await open();
  const button = screen.getByRole('button', { name: 'Desactivar admin@example.com' });
  expect(button).toBeDisabled();
  await user.click(button);
  expect(patches(fetch)).toHaveLength(0);
  expect(screen.getByText('No puedes desactivar tu propia cuenta.')).toBeInTheDocument();
});

it('permite filtrar conserjes pero no ofrece cambiarles el rol desde US-024', async () => {
  const { user, fetch } = await open();
  expect(screen.getByRole('button', { name: 'Cambiar rol de conserje@example.com' })).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('Rol'), 'CONSERJE');
  await user.selectOptions(screen.getByLabelText('Estado'), 'false');
  await user.click(screen.getByRole('button', { name: 'Buscar cuentas' }));
  expect(await screen.findByText('1 cuenta encontrada')).toBeInTheDocument();
  expect(screen.queryByText('usuario@example.com')).not.toBeInTheDocument();
  const last = new URL(fetch.mock.calls.at(-1)[0], 'http://localhost').searchParams;
  expect(last.get('rol')).toBe('CONSERJE');
  expect(last.get('activo')).toBe('false');
});

it('busca al pulsar el botón y limpiar filtros recupera la lista completa', async () => {
  const { user, fetch } = await open();
  const initialCalls = fetch.mock.calls.length;
  await user.type(screen.getByLabelText('Buscar por correo'), 'usuario@');
  expect(fetch).toHaveBeenCalledTimes(initialCalls);
  await user.click(screen.getByRole('button', { name: 'Buscar cuentas' }));
  expect(await screen.findByText('1 cuenta encontrada')).toBeInTheDocument();
  expect(screen.queryByText('admin@example.com')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
  expect(await screen.findByText('3 cuentas encontradas')).toBeInTheDocument();
  expect(screen.getByLabelText('Buscar por correo')).toHaveValue('');
});

it('pagina conservando filtros y limita los botones de los extremos', async () => {
  const many = Array.from({ length: 21 }, (_, index) => ({ id: `id${index}`, email: `persona${index}@example.com`, rol: 'USUARIO', activo: true, createdAt: CREATED }));
  const fetch = stub({ data: many });
  const user = userEvent.setup();
  render(<AdminCuentasPage />);
  await screen.findByText('persona0@example.com');
  expect(screen.getByRole('button', { name: 'Anterior' })).toBeDisabled();
  await user.type(screen.getByLabelText('Buscar por correo'), 'persona');
  await user.click(screen.getByRole('button', { name: 'Buscar cuentas' }));
  await screen.findByText('persona0@example.com');
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));
  expect(await screen.findByText('persona20@example.com')).toBeInTheDocument();
  expect(screen.getByText('Página 2 de 2')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  expect(new URL(fetch.mock.calls.at(-1)[0], 'http://localhost').searchParams.get('email')).toBe('persona');
});

it('explica un listado vacío sin mostrar controles de paginación', async () => {
  stub({ data: [] });
  render(<AdminCuentasPage />);
  expect(await screen.findByText('No hay cuentas que coincidan con los filtros.')).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Páginas de cuentas' })).not.toBeInTheDocument();
});

it('desactiva solo después de confirmar, conserva la explicación del historial y recarga', async () => {
  const { user, fetch } = await open();
  await user.click(screen.getByRole('button', { name: 'Desactivar usuario@example.com' }));
  expect(patches(fetch)).toHaveLength(0);
  expect(screen.getByText(/Se cerrarán las sesiones de esta cuenta/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));
  expect(await screen.findByText('Cuenta desactivada. Sus sesiones se han cerrado y sus datos históricos se conservan.')).toBeInTheDocument();
  expect(patches(fetch)[0]).toEqual([`/api/admin/cuentas/${OTHER}/estado`, expect.objectContaining({ body: '{"activo":false}' })]);
  expect(screen.getByRole('button', { name: 'Activar usuario@example.com' })).toBeInTheDocument();
});

it('activa una cuenta inactiva mediante la API', async () => {
  const { user, fetch } = await open();
  await user.click(screen.getByRole('button', { name: 'Activar conserje@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar activación' }));
  expect(await screen.findByText('Cuenta activada correctamente.')).toBeInTheDocument();
  expect(patches(fetch)[0][1].body).toBe('{"activo":true}');
});

it('cancelar no envía cambios y devuelve el foco al listado', async () => {
  const { user, fetch } = await open();
  await user.click(screen.getByRole('button', { name: 'Desactivar usuario@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Cancelar' }));
  expect(patches(fetch)).toHaveLength(0);
  expect(screen.getByRole('heading', { name: 'Resultados' })).toHaveFocus();
});

it('cambia el rol a Administrador con confirmación, sin ofrecer Conserje', async () => {
  const { user, fetch } = await open();
  await user.click(screen.getByRole('button', { name: 'Cambiar rol de usuario@example.com' }));
  const select = screen.getByLabelText('Nuevo rol');
  expect(Array.from(select.options).map(option => option.value)).toEqual(['USUARIO', 'ADMINISTRADOR']);
  expect(screen.getByRole('button', { name: 'Confirmar cambio de rol' })).toBeDisabled();
  await user.selectOptions(select, 'ADMINISTRADOR');
  await user.click(screen.getByRole('button', { name: 'Confirmar cambio de rol' }));
  expect(await screen.findByText('Rol actualizado correctamente.')).toBeInTheDocument();
  expect(patches(fetch)[0]).toEqual([`/api/admin/cuentas/${OTHER}/rol`, expect.objectContaining({ body: '{"rol":"ADMINISTRADOR"}' })]);
});

it('respeta el rechazo del último administrador y conserva la selección', async () => {
  const { user } = await open({ mutation: async () => fail(409, 'No se puede retirar el rol al último administrador activo.') });
  await user.click(screen.getByRole('button', { name: 'Cambiar rol de admin@example.com' }));
  await user.selectOptions(screen.getByLabelText('Nuevo rol'), 'USUARIO');
  await user.click(screen.getByRole('button', { name: 'Confirmar cambio de rol' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('No se puede retirar el rol al último administrador activo.');
  expect(screen.getByLabelText('Nuevo rol')).toHaveValue('USUARIO');
});

it('advierte al cambiar el propio rol y retira inmediatamente los controles al confirmarlo', async () => {
  const changed = vi.fn();
  const { user } = await open({}, { onAccountChange: changed });
  await user.click(screen.getByRole('button', { name: 'Cambiar rol de admin@example.com' }));
  await user.selectOptions(screen.getByLabelText('Nuevo rol'), 'USUARIO');
  expect(screen.getByText(/Estás cambiando tu propio rol/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Confirmar cambio de rol' }));
  expect(await screen.findByText(/Tu rol se ha cambiado a Usuario/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Buscar cuentas' })).not.toBeInTheDocument();
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ id: SELF, rol: 'USUARIO' }));
});

it.each([401, 403])('rechazo al cargar perfil (%s) no deja controles administrativos', async status => {
  const fetch = stub({ profile: fail(status) });
  render(<AdminCuentasPage />);
  await screen.findByRole('alert');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Buscar cuentas' })).not.toBeInTheDocument();
});

it.each(['USUARIO', 'CONSERJE'])('un perfil %s no llega a pedir la lista de cuentas', async rol => {
  const changed = vi.fn();
  const fetch = stub({ profile: ok({ ...actor(), rol }) });
  render(<AdminCuentasPage onAccountChange={changed} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Solo los administradores');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenCalledWith(expect.objectContaining({ rol }));
});

it.each([401, 403])('si pierde autorización al guardar (%s), oculta los datos', async status => {
  const { user } = await open({ mutation: async () => fail(status) });
  await user.click(screen.getByRole('button', { name: 'Desactivar usuario@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('usuario@example.com')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Buscar cuentas' })).not.toBeInTheDocument();
});

it('los errores de negocio no anuncian éxito ni modifican la lista', async () => {
  const { user } = await open({ mutation: async () => fail(400, 'Revisa los datos de la cuenta.') });
  await user.click(screen.getByRole('button', { name: 'Desactivar usuario@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Revisa los datos de la cuenta.');
  expect(screen.getByRole('button', { name: 'Desactivar usuario@example.com' })).toBeInTheDocument();
});

it('bloquea dobles envíos durante una modificación', async () => {
  let resolve;
  const { user, fetch } = await open({ mutation: () => new Promise(done => { resolve = done; }) });
  await user.click(screen.getByRole('button', { name: 'Desactivar usuario@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));
  expect(screen.getByRole('button', { name: 'Guardando…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Buscar cuentas' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Guardando…' }));
  expect(patches(fetch)).toHaveLength(1);
  await act(async () => resolve(ok({ id: OTHER, email: 'usuario@example.com', rol: 'USUARIO', activo: false })));
  await screen.findByText(/Cuenta desactivada. Sus sesiones/);
});

it('si queda vacía la última página por un cambio de estado, carga la anterior', async () => {
  const many = Array.from({ length: 21 }, (_, index) => ({ id: `id${index}`, email: `persona${index}@example.com`, rol: 'USUARIO', activo: true, createdAt: CREATED }));
  const fetch = stub({ data: many });
  const user = userEvent.setup();
  render(<AdminCuentasPage />);
  await screen.findByText('persona0@example.com');
  await user.selectOptions(screen.getByLabelText('Estado'), 'true');
  await user.click(screen.getByRole('button', { name: 'Buscar cuentas' }));
  await screen.findByText('persona0@example.com');
  await user.click(screen.getByRole('button', { name: 'Siguiente' }));
  await user.click(await screen.findByRole('button', { name: 'Desactivar persona20@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));
  expect(await screen.findByText('Página 1 de 1')).toBeInTheDocument();
  expect(new URL(fetch.mock.calls.at(-1)[0], 'http://localhost').searchParams.get('pagina')).toBe('1');
});

it('permite reintentar un fallo de carga de cuentas', async () => {
  let attempt = 0;
  stub({ listing: async () => ++attempt === 1 ? fail(500) : ok({ cuentas: [], total: 0, pagina: 1, limite: 20 }) });
  render(<AdminCuentasPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Reintentar carga' }));
  expect(await screen.findByText('0 cuentas encontradas')).toBeInTheDocument();
});

it('reintenta la identificación tras un fallo de red sin recargar la página', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('red'))
    .mockResolvedValueOnce(ok(actor()))
    .mockResolvedValueOnce(ok({ cuentas: [], total: 0, pagina: 1, limite: 20 }));
  vi.stubGlobal('fetch', fetch);
  render(<AdminCuentasPage />);
  await userEvent.click(await screen.findByRole('button', { name: 'Reintentar carga' }));
  expect(await screen.findByText('0 cuentas encontradas')).toBeInTheDocument();
  expect(fetch.mock.calls.slice(0, 2).map(([url]) => url)).toEqual(['/api/profile/me', '/api/profile/me']);
});

it('distingue un cambio guardado de un fallo posterior al recargar la lista', async () => {
  let calls = 0;
  const { user } = await open({ listing: async () => ++calls === 1 ? ok({ cuentas: accounts(), total: 3, pagina: 1, limite: 20 }) : fail(500) });
  await user.click(screen.getByRole('button', { name: 'Desactivar usuario@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar desactivación' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/Cuenta desactivada.*No se pudo actualizar/);
  expect(screen.queryByRole('button', { name: 'Confirmar desactivación' })).not.toBeInTheDocument();
});

it.each(['USUARIO', 'CONSERJE', 'ADMINISTRADOR', undefined])('el acceso en portada respeta el rol %s', rol => {
  render(<HomePage user={rol ? { email: 'ficticio@example.com', rol } : null} />);
  expect(screen.queryByRole('link', { name: 'Gestionar cuentas y roles' }) !== null).toBe(rol === 'ADMINISTRADOR');
});

it('la URL directa no recupera permisos por el estado de App', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.location.hash = '#administrar-cuentas';
  stub({ profile: fail(401) });
  render(<App />);
  expect(await screen.findByRole('link', { name: 'Iniciar sesión' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Buscar cuentas' })).not.toBeInTheDocument();
});
