// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { AdminAuditoriaPage } from './AdminAuditoriaPage.jsx';
import { HomePage } from './HomePage.jsx';
import { App } from './App.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.location.hash = ''; });
const profile = (rol = 'ADMINISTRADOR') => ({ id: 'admin-1', email: 'admin@example.com', rol });
const entry = (id = '1') => ({ id, fecha: '2026-12-04T12:00:00Z', actor: { id: 'admin-1', email: 'admin@example.com' },
  operacion: 'DESACTIVACION', elemento: { tipo: 'CUENTA', id: 'user-1', nombre: 'usuario@example.com' },
  anterior: { activo: true, rol: 'USUARIO' }, posterior: { activo: false, rol: 'USUARIO' } });
const ok = data => ({ ok: true, status: 200, json: async () => data });
const fail = status => ({ ok: false, status, json: async () => ({ message: 'error interno no publicable' }) });
function stub({ rol = 'ADMINISTRADOR', profileResponse, listing } = {}) {
  const fetch = vi.fn(async (url, options) => {
    if (url === '/api/profile/me') return profileResponse || ok(profile(rol));
    if (listing) return listing(url, options);
    return ok({ registros: [entry()], total: 1, pagina: 1, limite: 20 });
  });
  vi.stubGlobal('fetch', fetch); return fetch;
}
async function open(options, props) {
  const fetch = stub(options); const user = userEvent.setup(); render(<AdminAuditoriaPage {...props} />);
  await screen.findByText('1 registro encontrado'); return { fetch, user };
}
it('muestra actor, fecha, operación, elemento y comparación accesible de estados sin acciones de escritura', async () => {
  const { fetch, user } = await open();
  expect(fetch.mock.calls[0][0]).toBe('/api/profile/me');
  expect(screen.getByText('Desactivación · Cuenta')).toBeVisible();
  expect(screen.getByText('admin@example.com')).toBeVisible();
  expect(screen.getByText('usuario@example.com')).toBeVisible();
  expect(document.querySelector('time')).toHaveAttribute('datetime', '2026-12-04T12:00:00Z');
  expect(screen.queryByRole('button', { name: /editar|borrar|eliminar/i })).not.toBeInTheDocument();
  await user.click(screen.getByText('Ver estado anterior y posterior'));
  const before = screen.getByRole('heading', { name: 'Antes' }).parentElement;
  const after = screen.getByRole('heading', { name: 'Después' }).parentElement;
  expect(within(before).getByText('Sí')).toBeVisible(); expect(within(after).getByText('No')).toBeVisible();
  expect(fetch.mock.calls.every(([, options]) => options.method === 'GET')).toBe(true);
});
it.each(['USUARIO', 'CONSERJE'])('impide consultar los registros a %s incluso con URL directa', async rol => {
  const fetch = stub({ rol }); render(<AdminAuditoriaPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Solo los administradores'); expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('form')).not.toBeInTheDocument();
});
it('maneja una sesión ausente sin consultar auditoría', async () => {
  const fetch = stub({ profileResponse: fail(401) }); render(<AdminAuditoriaPage />);
  expect(await screen.findByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '#inicio-sesion');
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('aplica todos los filtros al buscar, los conserva al paginar y los limpia a petición', async () => {
  const fetch = stub({ listing: url => {
    const page = Number(new URL(url, 'http://localhost').searchParams.get('pagina'));
    return ok({ registros: [entry(String(page))], total: 21, pagina: page, limite: 20 });
  } }); const user = userEvent.setup(); render(<AdminAuditoriaPage />); await screen.findByText('21 registros encontrados');
  await user.type(screen.getByLabelText('Actor (correo o ID de cuenta)'), 'raul');
  await user.selectOptions(screen.getByLabelText('Operación'), 'DESACTIVACION');
  await user.selectOptions(screen.getByLabelText('Elemento'), 'CUENTA');
  await user.type(screen.getByLabelText('Desde'), '2026-12-01'); await user.type(screen.getByLabelText('Hasta'), '2026-12-04');
  expect(fetch).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole('button', { name: 'Buscar registros' })); await screen.findByText('21 registros encontrados');
  expect(Object.fromEntries(new URL(fetch.mock.calls.at(-1)[0], 'http://localhost').searchParams)).toMatchObject({ actor: 'raul', operacion: 'DESACTIVACION', elemento: 'CUENTA', desde: '2026-12-01', hasta: '2026-12-04', pagina: '1' });
  await user.click(screen.getByRole('button', { name: 'Siguiente' })); await screen.findByText('Página 2 de 2');
  expect(fetch.mock.calls.at(-1)[0]).toContain('actor=raul'); expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Anterior' })); await screen.findByText('Página 1 de 2');
  await user.click(screen.getByRole('button', { name: 'Limpiar filtros' })); await screen.findByText('21 registros encontrados');
  expect(fetch.mock.calls.at(-1)[0]).toBe('/api/admin/auditoria?pagina=1&limite=20'); expect(screen.getByLabelText('Desde')).toHaveValue('');
});
it('valida un rango invertido sin enviar la consulta', async () => {
  const { user, fetch } = await open();
  await user.type(screen.getByLabelText('Desde'), '2026-12-05'); await user.type(screen.getByLabelText('Hasta'), '2026-12-04');
  await user.click(screen.getByRole('button', { name: 'Buscar registros' }));
  expect(screen.getByRole('alert')).toHaveTextContent('La fecha inicial no puede ser posterior'); expect(fetch).toHaveBeenCalledTimes(2);
});
it('distingue un listado vacío de una API ausente', async () => {
  stub({ listing: () => ok({ registros: [], total: 0, pagina: 1, limite: 20 }) }); render(<AdminAuditoriaPage />);
  expect(await screen.findByText('No hay registros de auditoría que coincidan con los filtros.')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it.each([401, 403])('retira resultados y controles si la API revoca el acceso con %i', async status => {
  let forbidden = false; const changed = vi.fn();
  const { user } = await open({ listing: () => forbidden ? fail(status) : ok({ registros: [entry()], total: 1, pagina: 1, limite: 20 }) }, { onAccountChange: changed });
  forbidden = true; await user.click(screen.getByRole('button', { name: 'Actualizar listado' }));
  await screen.findByRole('alert'); expect(screen.queryByText('usuario@example.com')).not.toBeInTheDocument();
  expect(screen.queryByRole('form')).not.toBeInTheDocument(); expect(changed).toHaveBeenCalledWith(null);
});
it('muestra la indisponibilidad de la ruta pendiente y permite reintentar', async () => {
  let missing = true; stub({ listing: () => missing ? fail(404) : ok({ registros: [], total: 0, pagina: 1, limite: 20 }) });
  const user = userEvent.setup(); render(<AdminAuditoriaPage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('todavía no está disponible');
  expect(screen.queryByText('0 registros encontrados')).not.toBeInTheDocument();
  missing = false; await user.click(screen.getByRole('button', { name: 'Reintentar carga' })); await screen.findByText('0 registros encontrados');
});
it('descarta información privada y trata los textos como texto, sin ejecutar HTML', async () => {
  const item = entry(); item.anterior = { rol: '<img src=x onerror=alert(1)>', passwordHash: 'secreto-no-mostrar', solicitud: 'privado' };
  await open({ listing: () => ok({ registros: [item], total: 1, pagina: 1, limite: 20 }) });
  expect(document.querySelector('img')).toBeNull(); expect(screen.queryByText('secreto-no-mostrar')).not.toBeInTheDocument();
  expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
});
it('cancela consultas al salir y no aplica respuestas tardías', async () => {
  let finish; let signal;
  stub({ listing: (url, options) => { signal = options.signal; return new Promise(resolve => { finish = resolve; }); } });
  const { unmount } = render(<AdminAuditoriaPage />);
  await act(async () => {}); expect(screen.getByText('Cargando auditoría…')).toBeVisible();
  unmount(); expect(signal.aborted).toBe(true);
  await act(async () => finish(ok({ registros: [entry()], total: 1, pagina: 1, limite: 20 })));
  expect(screen.queryByText('usuario@example.com')).not.toBeInTheDocument();
});
it('expone el enlace solo al administrador real y abre la pantalla desde App', async () => {
  const props = { user: profile(), onLogout: vi.fn() };
  const { rerender, unmount } = render(<HomePage {...props} />);
  expect(screen.getByRole('link', { name: 'Consultar auditoría' })).toHaveAttribute('href', '#auditoria');
  for (const rol of ['USUARIO', 'CONSERJE']) {
    rerender(<HomePage {...props} user={profile(rol)} />); expect(screen.queryByText('Consultar auditoría')).not.toBeInTheDocument();
  }
  rerender(<HomePage {...props} demo />); expect(screen.queryByText('Consultar auditoría')).not.toBeInTheDocument(); unmount();
  vi.stubGlobal('scrollTo', vi.fn());
  stub(); window.location.hash = '#auditoria'; render(<App />); expect(await screen.findByText('1 registro encontrado')).toBeVisible();
});
