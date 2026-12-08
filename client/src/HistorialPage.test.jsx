// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { HistorialPage } from './HistorialPage.jsx';
import { HomePage } from './HomePage.jsx';

// SCRUM-77 / US-021. Solo datos ficticios.
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const SOLICITUD = '11111111-1111-4111-8111-111111111111';
const solicitud = (extra = {}) => ({
  id: SOLICITUD, hallazgoId: '22222222-2222-4222-8222-222222222222', hallazgoDescripcion: 'Mochila azul ficticia',
  facultad: 'Facultad Ficticia', estado: 'Validada', hallazgoEstado: 'Devuelto',
  creadaEn: '2026-12-05T10:00:00Z', decididaEn: '2026-12-05T11:00:00Z', ...extra,
});
const eventos = [
  { id: 'e1', fecha: '2026-12-05T10:00:00Z', accion: 'CREACION', actor: { rol: 'USUARIO', correo: 'usuario@example.com' }, entidad: 'SOLICITUD', estadoAnterior: null, estadoNuevo: 'Pendiente', motivo: null },
  { id: 'e2', fecha: '2026-12-05T11:00:00Z', accion: 'DECISION', actor: { rol: 'CONSERJE', correo: null }, entidad: 'SOLICITUD', estadoAnterior: 'Pendiente', estadoNuevo: 'Validada', motivo: 'Recoger en Conserjería por la mañana.' },
  { id: 'e3', fecha: '2026-12-05T11:30:00Z', accion: 'ENTREGA', actor: { rol: 'CONSERJE', correo: null }, entidad: 'HALLAZGO', estadoAnterior: 'Activo', estadoNuevo: 'Devuelto', motivo: null },
  { id: 'e4', fecha: '2026-12-05T12:00:00Z', accion: 'CONSULTA', actor: { rol: 'USUARIO', correo: 'usuario@example.com' }, entidad: 'SOLICITUD', estadoAnterior: 'Validada', estadoNuevo: 'Validada', motivo: null },
];
const ok = data => ({ ok: true, status: 200, json: async () => data });
const fail = status => ({ ok: false, status, json: async () => ({}) });

function stub({ rol = 'USUARIO', pages = [[solicitud()]], detalle = ok({ solicitudId: SOLICITUD, historial: eventos }) } = {}) {
  const fetch = vi.fn(async url => {
    if (url === '/api/profile/me') return ok({ id: 'yo', email: 'usuario@example.com', rol, activo: true });
    if (url.startsWith('/api/solicitudes/historial?')) {
      const offset = Number(new URL(url, 'http://localhost').searchParams.get('offset'));
      return ok({ solicitudes: pages[offset / 20] ?? [] });
    }
    if (url.endsWith('/historial')) return detalle;
    return fail(404);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function openDetail(options) {
  const fetch = stub(options);
  const user = userEvent.setup();
  render(<HistorialPage />);
  await user.click(await screen.findByRole('button', { name: 'Ver historial de la solicitud de Mochila azul ficticia' }));
  await screen.findByRole('list', { name: 'Movimientos de la solicitud' });
  return { user, fetch };
}

it('AC-02: lista las solicitudes del historial con su estado y el del hallazgo', async () => {
  const fetch = stub();
  render(<HistorialPage />);
  expect(await screen.findByText('Mochila azul ficticia')).toBeInTheDocument();
  expect(screen.getByText('Solicitud Validada')).toBeInTheDocument();
  expect(screen.getByText('Hallazgo Devuelto')).toBeInTheDocument();
  expect(fetch.mock.calls.find(([url]) => url.startsWith('/api/solicitudes/historial?'))[0]).toBe('/api/solicitudes/historial?limit=20&offset=0');
});

it('AC-01 y AC-05: muestra los movimientos en orden, con estados, actor y motivo', async () => {
  await openDetail();
  const items = within(screen.getByRole('list', { name: 'Movimientos de la solicitud' })).getAllByRole('listitem');
  expect(items).toHaveLength(4);
  expect(items[0]).toHaveTextContent('Solicitud creada');
  expect(items[0]).toHaveTextContent('Solicitud: Estado inicial: Pendiente');
  expect(items[1]).toHaveTextContent('Decisión');
  expect(items[1]).toHaveTextContent('Pendiente → Validada');
  expect(items[1]).toHaveTextContent('Recoger en Conserjería por la mañana.');
  expect(items[2]).toHaveTextContent('Hallazgo: Activo → Devuelto');
  expect(items[3]).toHaveTextContent('Estado en ese momento: Validada');
});

it('el correo de otros actores no se muestra cuando llega como null', async () => {
  await openDetail();
  const items = within(screen.getByRole('list', { name: 'Movimientos de la solicitud' })).getAllByRole('listitem');
  expect(items[0]).toHaveTextContent('Por: Usuario · usuario@example.com');
  expect(items[1]).toHaveTextContent('Por: Conserje');
  expect(items[1]).not.toHaveTextContent('null');
});

it.each([
  ['USUARIO', `/api/solicitudes/${SOLICITUD}/historial`],
  ['CONSERJE', `/api/conserjeria/solicitudes/${SOLICITUD}/historial`],
  ['ADMINISTRADOR', `/api/admin/solicitudes/${SOLICITUD}/historial`],
])('AC-02 a AC-04: el %s consulta el detalle por su propia ruta', async (rol, ruta) => {
  const { fetch } = await openDetail({ rol });
  expect(fetch.mock.calls.some(([url]) => url === ruta)).toBe(true);
});

it('AC-06: el historial es solo de lectura (no envía nada que lo cambie)', async () => {
  const { fetch } = await openDetail();
  expect(fetch.mock.calls.every(([, options]) => !options?.method || options.method === 'GET')).toBe(true);
  expect(screen.queryByRole('button', { name: /editar|borrar|eliminar|reabrir/i })).not.toBeInTheDocument();
});

it('AC-07: una solicitud fuera de su ámbito muestra que no está disponible', async () => {
  stub({ detalle: fail(404) });
  const user = userEvent.setup();
  render(<HistorialPage />);
  await user.click(await screen.findByRole('button', { name: 'Ver historial de la solicitud de Mochila azul ficticia' }));
  expect(await screen.findByText('La solicitud no existe o no está dentro de lo que puedes consultar.')).toBeInTheDocument();
});

it('carga más solicitudes cuando hay una página completa', async () => {
  const primera = Array.from({ length: 20 }, (_, i) => solicitud({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, hallazgoDescripcion: `Objeto ${i}` }));
  stub({ pages: [primera, [solicitud({ hallazgoDescripcion: 'Paraguas ficticio' })]] });
  const user = userEvent.setup();
  render(<HistorialPage />);
  await user.click(await screen.findByRole('button', { name: 'Ver más solicitudes' }));
  expect(await screen.findByText('Paraguas ficticio')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Ver más solicitudes' })).not.toBeInTheDocument();
});

it('sin solicitudes lo indica', async () => {
  stub({ pages: [[]] });
  render(<HistorialPage />);
  expect(await screen.findByText('No hay solicitudes de recuperación en tu historial.')).toBeInTheDocument();
});

it('si la sesión caduca, ofrece volver a iniciar sesión', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(fail(401)));
  render(<HistorialPage />);
  expect(await screen.findByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '#inicio-sesion');
});

it.each([
  ['USUARIO', 'Historial de mis solicitudes'],
  ['CONSERJE', 'Historial de recuperación de mi facultad'],
  ['ADMINISTRADOR', 'Historial de recuperación'],
])('la portada del %s enlaza al historial', (rol, texto) => {
  render(<HomePage user={{ id: 'yo', email: 'yo@example.com', rol, activo: true }} />);
  expect(screen.getByRole('link', { name: texto })).toHaveAttribute('href', '#historial-recuperacion');
});
