// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { AdminConserjesPage } from './AdminConserjesPage.jsx';
import { HomePage } from './HomePage.jsx';

// SCRUM-73 / US-025. Solo datos ficticios.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const ADMIN = '11111111-1111-4111-8111-111111111111';
const CONSERJE = '22222222-2222-4222-8222-222222222222';
const USUARIO = '33333333-3333-4333-8333-333333333333';
const CIENCIAS = '44444444-4444-4444-8444-444444444444';
const LETRAS = '55555555-5555-4555-8555-555555555555';
const CERRADA = '66666666-6666-4666-8666-666666666666';

const admin = { id: ADMIN, email: 'admin@example.com', rol: 'ADMINISTRADOR', activo: true };
const conserjes = () => [
  { id: CONSERJE, email: 'conserje@example.com', rol: 'CONSERJE', activo: true, facultad: { id: CIENCIAS, nombre: 'Facultad de Ciencias Ficticia' } },
];
const catalogos = {
  facultades: [
    { id: CIENCIAS, nombre: 'Facultad de Ciencias Ficticia', activo: true },
    { id: LETRAS, nombre: 'Facultad de Letras Ficticia', activo: true },
    { id: CERRADA, nombre: 'Facultad Cerrada Ficticia', activo: false },
  ],
  centros: [], categorias: [],
};
const ok = data => ({ ok: true, status: 200, json: async () => data });
const fail = (status, message = '') => ({ ok: false, status, json: async () => ({ message }) });

function stub({ profile = ok(admin), lista = conserjes(), assign, revoke, cuentas } = {}) {
  let items = structuredClone(lista);
  const fetch = vi.fn(async (url, options = {}) => {
    if (url === '/api/profile/me') return profile;
    if (url === '/api/admin/conserjes') return ok({ conserjes: items });
    if (url === '/api/admin/catalogos') return ok(catalogos);
    if (url.startsWith('/api/admin/cuentas?')) {
      return cuentas ?? ok({ cuentas: [{ id: USUARIO, email: 'usuario@example.com', rol: 'USUARIO', activo: true, createdAt: '2026-01-15T10:00:00Z' }], total: 1, pagina: 1, limite: 10 });
    }
    const id = url.split('/')[4];
    if (options.method === 'PUT') {
      if (assign) return assign;
      const { facultadId } = JSON.parse(options.body);
      const facultad = catalogos.facultades.find(item => item.id === facultadId);
      const saved = { id, email: id === USUARIO ? 'usuario@example.com' : 'conserje@example.com', rol: 'CONSERJE', activo: true, facultad: { id: facultad.id, nombre: facultad.nombre } };
      items = [...items.filter(item => item.id !== id), saved];
      return ok(saved);
    }
    if (options.method === 'DELETE') {
      if (revoke) return revoke;
      items = items.filter(item => item.id !== id);
      return ok({ id, email: 'conserje@example.com', rol: 'USUARIO', activo: true, facultad: null });
    }
    return fail(404);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function open(options) {
  const fetch = stub(options);
  const user = userEvent.setup();
  render(<AdminConserjesPage />);
  await screen.findByText('conserje@example.com');
  return { user, fetch };
}
const calls = (fetch, method) => fetch.mock.calls.filter(([, options]) => options?.method === method);

it('AC-03: muestra cada Conserje con su facultad asignada', async () => {
  const { fetch } = await open();
  expect(fetch.mock.calls[0][0]).toBe('/api/profile/me');
  const item = screen.getByText('conserje@example.com').closest('li');
  expect(within(item).getByText('Facultad de Ciencias Ficticia')).toBeInTheDocument();
  expect(screen.getByText('1 Conserje')).toBeInTheDocument();
});

it('AC-01: busca una cuenta de Usuario activa y la hace Conserje de una facultad', async () => {
  const { user, fetch } = await open();
  await user.type(screen.getByLabelText('Correo de la cuenta'), 'usuario');
  await user.click(screen.getByRole('button', { name: 'Buscar cuenta' }));
  const [busqueda] = fetch.mock.calls.find(([url]) => url.startsWith('/api/admin/cuentas?'));
  const params = new URL(busqueda, 'http://localhost').searchParams;
  expect(params.get('rol')).toBe('USUARIO');
  expect(params.get('activo')).toBe('true');
  await user.click(await screen.findByRole('button', { name: 'Elegir usuario@example.com' }));
  await user.selectOptions(screen.getByLabelText('Facultad asignada'), LETRAS);
  await user.click(screen.getByRole('button', { name: 'Asignar como Conserje' }));
  expect(await screen.findByText('usuario@example.com ya es Conserje de su facultad.')).toBeInTheDocument();
  const [[url, options]] = calls(fetch, 'PUT');
  expect(url).toBe(`/api/admin/cuentas/${USUARIO}/asignacion`);
  expect(JSON.parse(options.body)).toEqual({ facultadId: LETRAS });
  expect(screen.getByText('2 Conserjes')).toBeInTheDocument();
});

it('AC-01 y AC-03: solo ofrece facultades activas', async () => {
  const { user } = await open();
  await user.click(screen.getByRole('button', { name: 'Cambiar facultad de conserje@example.com' }));
  const select = screen.getByLabelText('Nueva facultad');
  expect(within(select).getByRole('option', { name: 'Facultad de Letras Ficticia' })).toBeInTheDocument();
  expect(within(select).queryByRole('option', { name: 'Facultad Cerrada Ficticia' })).not.toBeInTheDocument();
});

it('AC-02: no deja hacer Conserje a una cuenta sin elegir facultad', async () => {
  const { user, fetch } = await open();
  await user.type(screen.getByLabelText('Correo de la cuenta'), 'usuario');
  await user.click(screen.getByRole('button', { name: 'Buscar cuenta' }));
  await user.click(await screen.findByRole('button', { name: 'Elegir usuario@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Asignar como Conserje' }));
  expect(screen.getByText('Selecciona una facultad activa.')).toBeInTheDocument();
  expect(calls(fetch, 'PUT')).toHaveLength(0);
});

it('AC-03: cambia la facultad de un Conserje', async () => {
  const { user, fetch } = await open();
  await user.click(screen.getByRole('button', { name: 'Cambiar facultad de conserje@example.com' }));
  await user.click(screen.getByRole('button', { name: 'Confirmar cambio de facultad' }));
  expect(screen.getByText('Selecciona una facultad diferente a la actual.')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Nueva facultad'), LETRAS);
  await user.click(screen.getByRole('button', { name: 'Confirmar cambio de facultad' }));
  expect(await screen.findByText('Facultad del Conserje actualizada correctamente.')).toBeInTheDocument();
  expect(JSON.parse(calls(fetch, 'PUT')[0][1].body)).toEqual({ facultadId: LETRAS });
  expect(screen.getByText('Facultad de Letras Ficticia')).toBeInTheDocument();
});

it('AC-04: quita el rol Conserje y la cuenta vuelve a ser de Usuario', async () => {
  const { user, fetch } = await open();
  await user.click(screen.getByRole('button', { name: 'Quitar el rol Conserje a conserje@example.com' }));
  expect(screen.getByText(/Conservará sus publicaciones y su historial/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Confirmar y quitar el rol' }));
  expect(await screen.findByText(/ya no es Conserje\. Su cuenta vuelve a ser de Usuario/)).toBeInTheDocument();
  expect(calls(fetch, 'DELETE')[0][0]).toBe(`/api/admin/cuentas/${CONSERJE}/asignacion`);
  expect(screen.getByText('Todavía no hay ningún Conserje asignado.')).toBeInTheDocument();
});

it('AC-09: muestra el motivo que da el servidor cuando la operación no se puede hacer', async () => {
  const { user } = await open({ assign: fail(409, 'Selecciona una facultad activa.') });
  await user.click(screen.getByRole('button', { name: 'Cambiar facultad de conserje@example.com' }));
  await user.selectOptions(screen.getByLabelText('Nueva facultad'), LETRAS);
  await user.click(screen.getByRole('button', { name: 'Confirmar cambio de facultad' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Selecciona una facultad activa.');
});

it('sin cuentas de Usuario que coincidan, lo indica', async () => {
  const { user } = await open({ cuentas: ok({ cuentas: [], total: 0, pagina: 1, limite: 10 }) });
  await user.type(screen.getByLabelText('Correo de la cuenta'), 'nadie');
  await user.click(screen.getByRole('button', { name: 'Buscar cuenta' }));
  expect(await screen.findByText('No hay cuentas activas de Usuario con ese correo.')).toBeInTheDocument();
});

it('AC-08: un Usuario o un Conserje no ve la gestión de asignaciones', async () => {
  stub({ profile: ok({ ...admin, rol: 'CONSERJE' }) });
  render(<AdminConserjesPage />);
  expect(await screen.findByText('Solo los administradores pueden gestionar las asignaciones de Conserjes.')).toBeInTheDocument();
  expect(screen.queryByText('Asignar un nuevo Conserje')).not.toBeInTheDocument();
});

it('si la sesión caduca, ofrece volver a iniciar sesión', async () => {
  stub({ profile: fail(401) });
  render(<AdminConserjesPage />);
  expect(await screen.findByText('Tu sesión ha caducado. Inicia sesión de nuevo.')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '#inicio-sesion');
});

it('la portada del administrador enlaza a la asignación de Conserjes', () => {
  render(<HomePage user={admin} />);
  expect(screen.getByRole('link', { name: 'Asignar Conserjes a facultades' })).toHaveAttribute('href', '#administrar-conserjes');
});
