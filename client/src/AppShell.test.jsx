// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AppShell, recordarRol, rolRecordado } from './AppShell.jsx';
import { App } from './App.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.sessionStorage.clear(); window.location.hash = ''; });

const menu = () => screen.getByRole('navigation', { name: 'Navegación principal' });

it('muestra los menús comunes a cualquier cuenta y oculta los de otros roles', () => {
  render(<AppShell hash="#app" rol="USUARIO" onLogout={() => {}}><main>Contenido</main></AppShell>);
  const nav = menu();
  expect(within(nav).getByText('Hallazgos')).toBeInTheDocument();
  expect(within(nav).getByText('Avisos')).toBeInTheDocument();
  expect(within(nav).getByRole('link', { name: 'Historial de mis solicitudes' })).toHaveAttribute('href', '#historial-recuperacion');
  expect(within(nav).queryByText('Administración')).not.toBeInTheDocument();
  expect(within(nav).queryByText('Conserjería')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument();
});

it('añade Conserjería o Administración según el rol', () => {
  const { unmount } = render(<AppShell hash="#app" rol="CONSERJE" onLogout={() => {}} />);
  expect(within(menu()).getByRole('link', { name: 'Revisar solicitudes' })).toHaveAttribute('href', '#revisar-solicitudes');
  unmount();
  render(<AppShell hash="#auditoria" rol="ADMINISTRADOR" onLogout={() => {}} />);
  const auditoria = within(menu()).getByRole('link', { name: 'Auditoría' });
  expect(auditoria).toHaveAttribute('aria-current', 'page');
  expect(within(menu()).getByRole('link', { name: 'Cuentas y roles' })).not.toHaveAttribute('aria-current');
});

it('sin rol conocido solo ofrece los menús comunes', () => {
  render(<AppShell hash="#perfil" rol={null} onLogout={() => {}} />);
  expect(within(menu()).queryByText('Administración')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Mi perfil' })).toHaveAttribute('aria-current', 'page');
});

it('recuerda el rol en la pestaña y lo olvida al cerrar la sesión', () => {
  recordarRol('ADMINISTRADOR');
  expect(rolRecordado()).toBe('ADMINISTRADOR');
  recordarRol(null);
  expect(rolRecordado()).toBeNull();
});

it('las pantallas privadas se muestran dentro del marco común', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('EventSource', class extends EventTarget { close() {} });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })));
  recordarRol('ADMINISTRADOR');
  window.location.hash = '#perfil';
  render(<App />);
  expect(within(menu()).getByText('Administración')).toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'Mi perfil' })).toBeInTheDocument();
});
