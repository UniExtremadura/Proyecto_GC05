// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ReportarPublicacion } from './ReportarPublicacion.jsx';
import * as api from './api/reportes.js';

vi.mock('./api/reportes.js', async importOriginal => ({
  ...(await importOriginal()),
  crearReporte: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// SCRUM-151 / US-022: botón y diálogo de reporte. Datos ficticios (R-03).
const ID = '11111111-1111-4111-8111-111111111111';

function abrir(tipo = 'hallazgo') {
  render(<ReportarPublicacion tipo={tipo} publicacionId={ID} descripcion="Mochila azul ficticia" />);
  fireEvent.click(screen.getByRole('button', { name: /Reportar el/ }));
}

const elegir = motivo => fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: motivo } });
const escribir = texto => fireEvent.change(screen.getByLabelText(/Comentario/), { target: { value: texto } });
const enviar = () => fireEvent.click(screen.getByRole('button', { name: 'Enviar reporte' }));
const errorHttp = (status, message) => Object.assign(new Error(message), { status });

it('AC-01: el botón identifica la publicación y abre el diálogo', () => {
  render(<ReportarPublicacion tipo="aviso" publicacionId={ID} descripcion="Cartera negra ficticia" />);

  fireEvent.click(screen.getByRole('button', { name: 'Reportar el aviso de pérdida: Cartera negra ficticia' }));

  expect(screen.getByRole('heading', { name: 'Reportar este aviso de pérdida' })).toHaveFocus();
  expect(screen.getByLabelText(/Comentario/)).toHaveAccessibleDescription(/Su autor no verá quién la ha reportado/);
});

it('AC-03: ofrece los motivos predefinidos', () => {
  abrir();

  const opciones = [...screen.getByLabelText('Motivo').options].map(opcion => opcion.value);
  expect(opciones).toEqual(['', 'Inapropiado', 'Falso', 'Datos personales', 'Otro']);
});

it('AC-03/AC-06: envía el reporte y confirma el estado Pendiente', async () => {
  api.crearReporte.mockResolvedValue({ reporte: { id: 'r-1', estado: 'Pendiente' } });
  abrir();

  elegir('Falso');
  escribir('  El objeto no corresponde a la foto  ');
  enviar();

  expect(await screen.findByRole('status')).toHaveTextContent('Reporte enviado. Estado: Pendiente.');
  expect(api.crearReporte).toHaveBeenCalledExactlyOnceWith({
    tipo: 'hallazgo', publicacionId: ID, motivo: 'Falso', comentario: 'El objeto no corresponde a la foto',
  });
  expect(screen.getByText(/La publicación sigue visible/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Ver mis reportes' })).toHaveAttribute('href', '#mis-reportes');
});

it('el comentario es opcional salvo con el motivo Otro', async () => {
  api.crearReporte.mockResolvedValue({ reporte: { estado: 'Pendiente' } });
  abrir('aviso');

  elegir('Inapropiado');
  enviar();

  await waitFor(() => expect(api.crearReporte).toHaveBeenCalledWith({
    tipo: 'aviso', publicacionId: ID, motivo: 'Inapropiado',
  }));
});

it.each([
  ['sin motivo', () => {}, 'Selecciona un motivo.', 'Motivo'],
  ['Otro sin comentario', () => { elegir('Otro'); escribir('   '); }, 'Explica el motivo del reporte.', /Comentario/],
  ['un comentario demasiado largo', () => { elegir('Falso'); escribir('a'.repeat(1001)); },
    'No puede superar los 1000 caracteres.', /Comentario/],
])('AC-03/AC-04: no envía %s', async (_, preparar, mensaje, campo) => {
  abrir();

  preparar();
  enviar();

  expect(await screen.findByText(mensaje)).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Revisa los datos del reporte.');
  expect(screen.getByLabelText(campo)).toHaveAttribute('aria-invalid', 'true');
  expect(api.crearReporte).not.toHaveBeenCalled();
});

it('acepta exactamente 1000 caracteres y muestra el contador', async () => {
  api.crearReporte.mockResolvedValue({ reporte: { estado: 'Pendiente' } });
  abrir();

  elegir('Otro');
  escribir('a'.repeat(1000));
  expect(screen.getByText('1000 / 1000 caracteres')).toBeInTheDocument();
  enviar();

  await waitFor(() => expect(api.crearReporte).toHaveBeenCalledTimes(1));
});

it.each([
  [403, 'No puedes reportar una publicación propia.'],
  [409, 'Ya tienes un reporte pendiente para esta publicación.'],
  [404, 'La publicación no está disponible.'],
])('AC-02/AC-05: muestra el motivo del rechazo %i y permite corregir', async (status, mensaje) => {
  api.crearReporte.mockRejectedValue(errorHttp(status, mensaje));
  abrir();

  elegir('Falso');
  enviar();

  expect(await screen.findByRole('alert')).toHaveTextContent(mensaje);
  expect(screen.getByLabelText('Motivo')).toHaveValue('Falso');
  expect(screen.queryByRole('link', { name: 'Iniciar sesión' })).toBeNull();
});

it('con la sesión caducada ofrece volver a iniciar sesión', async () => {
  api.crearReporte.mockRejectedValue(errorHttp(401, 'Debes iniciar sesión.'));
  abrir();

  elegir('Falso');
  enviar();

  expect(await screen.findByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute('href', '#inicio-sesion');
});

it('no envía dos veces mientras espera la respuesta', async () => {
  let resolver;
  api.crearReporte.mockImplementation(() => new Promise(done => { resolver = done; }));
  abrir();

  elegir('Falso');
  const form = screen.getByLabelText('Motivo').closest('form');
  fireEvent.submit(form);
  fireEvent.submit(form);

  expect(api.crearReporte).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Enviando…' })).toBeDisabled();
  resolver({ reporte: { estado: 'Pendiente' } });
  expect(await screen.findByRole('status')).toBeInTheDocument();
});

it('cancelar cierra el diálogo sin enviar y lo deja limpio', () => {
  abrir();

  elegir('Otro');
  escribir('Texto a descartar');
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

  expect(screen.queryByLabelText('Motivo')).toBeNull();
  expect(api.crearReporte).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Reportar el/ }));
  expect(screen.getByLabelText('Motivo')).toHaveValue('');
  expect(screen.getByLabelText(/Comentario/)).toHaveValue('');
});
