import { expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const userId = 'a2a3e26f-6fde-4252-b104-6c2aa140ff84';
const publicacionId = '3b622083-405a-4f90-b2d5-9695d90f2cd3';
const origin = 'http://localhost:5173';

function preparar(rol) {
  const reporteStorage = {
    create: vi.fn(async () => ({ estado: 'Pendiente' })),
    list: vi.fn(async () => ({ reportes: [], siguiente: false })),
    review: vi.fn(async () => ({ estado: 'Revisado' })),
  };
  const app = createApp({
    users: { findById: async () => ({ id: userId, rol, activo: true }) },
    sessionMiddleware(req, _res, next) {
      req.session = rol ? { userId } : {};
      next();
    },
    reporteStorage,
  });
  return { api: request(app), reporteStorage };
}

it('registra reportes con identidad de sesión y consulta solo los propios', async () => {
  const { api, reporteStorage } = preparar('USUARIO');
  const body = { tipo: 'aviso', publicacionId, motivo: 'Otro', comentario: ' Detalle ', reportanteId: 'ajeno' };
  const response = await api.post('/api/reportes').set('Origin', origin).send(body);
  expect(response.status).toBe(201);
  expect(reporteStorage.create).toHaveBeenCalledExactlyOnceWith(userId, {
    tipo: 'aviso', publicacionId, motivo: 'Otro', comentario: 'Detalle',
  });
  expect((await api.get('/api/reportes/mios?pagina=2')).status).toBe(200);
  expect(reporteStorage.list).toHaveBeenCalledExactlyOnceWith(userId, 2);
  expect((await api.get('/api/admin/reportes')).status).toBe(403);
  expect((await api.post('/api/reportes').set('Origin', origin).send({ ...body, comentario: '' })).status).toBe(400);
});

it('reserva la moderación a Administración y exige un origen permitido para revisar', async () => {
  const { api, reporteStorage } = preparar('ADMINISTRADOR');
  expect((await api.get('/api/admin/reportes')).status).toBe(200);
  expect(reporteStorage.list).toHaveBeenCalledExactlyOnceWith(null, 1);
  const ruta = `/api/admin/reportes/${publicacionId}/revision`;
  expect((await api.patch(ruta).set('Origin', 'https://example.com')).status).toBe(403);
  expect((await api.patch(ruta).set('Origin', origin)).status).toBe(200);
  expect(reporteStorage.review).toHaveBeenCalledExactlyOnceWith(publicacionId);
  expect((await preparar().api.get('/api/reportes/mios')).status).toBe(401);
});
