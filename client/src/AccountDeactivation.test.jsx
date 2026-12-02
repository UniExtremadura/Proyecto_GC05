// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { App } from './App.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.location.hash = ''; });
function setup() {
  const streams = [];
  class MockEventSource extends EventTarget {
    constructor(url) { super(); this.url = url; this.close = vi.fn(); streams.push(this); }
  }
  vi.stubGlobal('EventSource', MockEventSource);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ user: {
    id: 'cuenta-ficticia', email: 'persona@example.com', rol: 'USUARIO',
  } }) })));
  return streams;
}

it('la cuenta conectada vuelve a la portada con un aviso, sin necesitar otro clic', async () => {
  const streams = setup();
  window.location.hash = '#inicio-sesion';
  render(<App />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Correo electrónico'), 'persona@example.com');
  await user.type(screen.getByLabelText('Contraseña'), 'Prueba1234');
  await user.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
  await screen.findByText('persona@example.com');
  expect(streams).toHaveLength(1);
  expect(streams[0].url).toBe('/api/auth/notifications');
  await act(async () => streams[0].dispatchEvent(new Event('account-deactivated')));
  expect(window.location.hash).toBe('#portada');
  expect(screen.getByRole('alert')).toHaveTextContent('Tu cuenta se ha desactivado.');
  expect(screen.queryByRole('button', { name: 'Cerrar sesión' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Crear cuenta' })).toBeInTheDocument();
  expect(streams[0].close).toHaveBeenCalled();
  await user.click(screen.getByRole('link', { name: 'Iniciar sesión' }));
  expect(await screen.findByRole('heading', { name: 'Inicia sesión' })).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Tu cuenta se ha desactivado.');
});

it('una URL privada recargada también escucha la desactivación y no la recupera con Atrás', async () => {
  const streams = setup();
  window.location.hash = '#app';
  render(<App />);
  expect(streams).toHaveLength(1);
  await act(async () => streams[0].dispatchEvent(new Event('account-deactivated')));
  await act(async () => { window.location.hash = '#perfil'; window.dispatchEvent(new Event('hashchange')); });
  expect(screen.getByRole('alert')).toHaveTextContent('Tu cuenta se ha desactivado.');
  expect(screen.queryByRole('heading', { name: 'Mi perfil' })).not.toBeInTheDocument();
});

it('la portada pública y la demostración no abren un canal de sesión real', async () => {
  const streams = setup();
  render(<App />);
  expect(streams).toHaveLength(0);
  await userEvent.click(screen.getByRole('button', { name: 'Ver demostración sin API' }));
  expect(streams).toHaveLength(0);
});

it('cerrar una pantalla con canal abierto libera la conexión', () => {
  const streams = setup();
  window.location.hash = '#app';
  const view = render(<App />);
  view.unmount();
  expect(streams[0].close).toHaveBeenCalled();
});
