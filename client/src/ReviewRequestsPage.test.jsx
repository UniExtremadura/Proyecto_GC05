// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ReviewRequestsPage } from './ReviewRequestsPage.jsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const solicitud = {
  id: 'solicitud-1',
  estado: 'Pendiente',
  hallazgoDescripcion: 'Mochila azul',
  solicitanteNombre: 'Ana',
  facultad: 'Facultad de prueba',
  justificacion: 'Llavero interior',
  rasgosPrivados: 'Etiqueta roja',
};

const respuesta = (body, status = 200) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });

it.each([
  ['Validar', 'Instrucciones de recogida', 'Confirmar validación', 'validacion', 'instruccionesRecogida', 'Solicitud validada.'],
  ['Rechazar', 'Motivo del rechazo', 'Confirmar rechazo', 'rechazo', 'motivo', 'Solicitud rechazada.'],
])('permite %s mediante la API de Conserjería', async (boton, etiqueta, confirmar, accion, campo, mensaje) => {
  const fetch = vi.fn()
    .mockImplementationOnce(() => respuesta({ solicitudes: [solicitud] }))
    .mockImplementationOnce(() => respuesta({ solicitud }))
    .mockImplementationOnce(() => respuesta({ solicitud }))
    .mockImplementationOnce(() => respuesta({ solicitudes: [] }));
  vi.stubGlobal('fetch', fetch);
  render(<ReviewRequestsPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }));
  expect(await screen.findByText('Etiqueta roja')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: boton }));
  expect(screen.getByRole('button', { name: confirmar })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(etiqueta), { target: { value: ' Texto de prueba ' } });
  fireEvent.click(screen.getByRole('button', { name: confirmar }));

  expect(await screen.findByText(mensaje)).toBeVisible();
  expect(await screen.findByText('No hay solicitudes pendientes.')).toBeVisible();
  expect(fetch).toHaveBeenNthCalledWith(3, `/api/conserjeria/solicitudes/solicitud-1/${accion}`, expect.objectContaining({
    credentials: 'same-origin',
    method: 'POST',
    body: JSON.stringify({ [campo]: 'Texto de prueba' }),
  }));
});

it('retira los datos privados si el servidor revoca el acceso', async () => {
  vi.stubGlobal('fetch', vi.fn()
    .mockImplementationOnce(() => respuesta({ solicitudes: [solicitud] }))
    .mockImplementationOnce(() => respuesta({ message: 'Prohibido' }, 403)));
  render(<ReviewRequestsPage />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ver detalle' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('facultad activa');
  expect(screen.queryByText('Mochila azul')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Validar' })).not.toBeInTheDocument();
});
