import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import session from 'express-session';
import { hashPassword } from '../src/security/passwords.js';
import { createApp } from '../src/app.js';
import { SolicitudError } from '../src/services/solicitudes.js';

// SCRUM-145 / US-011: API de revisión de solicitudes por Conserjería. Datos ficticios (R-03).
const CONSERJE_ID = '44444444-4444-4444-8444-444444444444';
const SOLICITUD_ID = '55555555-5555-4555-8555-555555555555';
const BASE = '/api/conserjeria/solicitudes';
const ORIGIN = 'http://127.0.0.1';

let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword('Prueba1234');
});

async function fixture({ rol = 'CONSERJE', login = true, storage = {} } = {}) {
  const user = {
    id: CONSERJE_ID,
    email: 'conserje@example.com',
    password_hash: passwordHash,
    rol,
    activo: true,
  };

  const solicitudStorage = {
    listForReview: vi.fn(async () => [{ id: SOLICITUD_ID, estado: 'Pendiente' }]),
    getForReview: vi.fn(async () => ({ id: SOLICITUD_ID, estado: 'Pendiente', justificacion: 'Es mía' })),
    decide: vi.fn(async (_userId, id, { estado }) => ({ id, estado })),
    deliver: vi.fn(async (_userId, id) => ({ solicitudId: id, hallazgoEstado: 'Devuelto', solicitudesRechazadas: 0 })),
    ...storage,
  };

  const app = createApp({
    users: { findByEmail: async () => user, findById: async () => user },
    solicitudStorage,
    sessionMiddleware: session({
      secret: 'secreto-ficticio-conserjeria-mas-de-32',
      resave: false,
      saveUninitialized: false,
    }),
  });

  const agent = request.agent(app);
  if (login) {
    const response = await agent.post('/api/auth/login')
      .send({ email: user.email, password: 'Prueba1234' });
    expect(response.status).toBe(200);
  }

  const post = (path, body) => {
    const req = agent.post(path).set('Origin', ORIGIN).set('Host', '127.0.0.1');
    return body === undefined ? req : req.send(body);
  };

  return { agent, post, solicitudStorage };
}

describe('SCRUM-145: consulta de solicitudes de la facultad', () => {
  it('AC-01: lista las solicitudes Pendiente del Conserje', async () => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.get(BASE);

    expect(response.status).toBe(200);
    expect(response.body.solicitudes).toHaveLength(1);
    expect(solicitudStorage.listForReview).toHaveBeenCalledExactlyOnceWith(CONSERJE_ID, 'Pendiente');
  });

  it('permite listar las validadas pendientes de entrega', async () => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.get(`${BASE}?estado=Validada`);

    expect(response.status).toBe(200);
    expect(solicitudStorage.listForReview).toHaveBeenCalledWith(CONSERJE_ID, 'Validada');
  });

  it.each(['Rechazada', 'cualquiera'])('rechaza el filtro de estado %s', async estado => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.get(`${BASE}?estado=${estado}`);

    expect(response.status).toBe(400);
    expect(solicitudStorage.listForReview).not.toHaveBeenCalled();
  });

  it('rechaza un filtro de estado repetido', async () => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.get(`${BASE}?estado=Pendiente&estado=Validada`);

    expect(response.status).toBe(400);
    expect(solicitudStorage.listForReview).not.toHaveBeenCalled();
  });

  it('sin solicitudes devuelve una lista vacía', async () => {
    const { agent } = await fixture({ storage: { listForReview: vi.fn(async () => []) } });

    const response = await agent.get(BASE);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ solicitudes: [] });
  });

  it('AC-02: devuelve el detalle de una solicitud', async () => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.get(`${BASE}/${SOLICITUD_ID}`);

    expect(response.status).toBe(200);
    expect(response.body.solicitud.justificacion).toBe('Es mía');
    expect(solicitudStorage.getForReview).toHaveBeenCalledExactlyOnceWith(CONSERJE_ID, SOLICITUD_ID);
  });

  it('AC-09/AC-10: otra facultad o inexistente devuelve 404', async () => {
    const { agent } = await fixture({ storage: { getForReview: vi.fn(async () => null) } });

    const response = await agent.get(`${BASE}/${SOLICITUD_ID}`);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Solicitud no encontrada.');
  });

  it('un identificador inválido devuelve 404 sin consultar', async () => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.get(`${BASE}/no-es-un-uuid`);

    expect(response.status).toBe(404);
    expect(solicitudStorage.getForReview).not.toHaveBeenCalled();
  });

  it('un Conserje sin facultad asignada recibe 403', async () => {
    const { agent } = await fixture({
      storage: {
        listForReview: vi.fn(async () => {
          throw new SolicitudError(403, 'No tienes ninguna facultad asignada.');
        }),
      },
    });

    const response = await agent.get(BASE);

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('No tienes ninguna facultad asignada.');
  });
});

describe('SCRUM-145: AC-09, accesos sin permiso', () => {
  it('sin sesión devuelve 401', async () => {
    const { agent, post, solicitudStorage } = await fixture({ login: false });

    expect((await agent.get(BASE)).status).toBe(401);
    expect((await agent.get(`${BASE}/${SOLICITUD_ID}`)).status).toBe(401);
    expect((await post(`${BASE}/${SOLICITUD_ID}/validacion`, { instruccionesRecogida: 'x' })).status).toBe(401);
    expect((await post(`${BASE}/${SOLICITUD_ID}/rechazo`, { motivo: 'x' })).status).toBe(401);
    expect((await post(`${BASE}/${SOLICITUD_ID}/entrega`)).status).toBe(401);
    expect(solicitudStorage.decide).not.toHaveBeenCalled();
  });

  it.each(['USUARIO', 'ADMINISTRADOR'])('el rol %s no puede consultar ni decidir', async rol => {
    const { agent, post, solicitudStorage } = await fixture({ rol });

    expect((await agent.get(BASE)).status).toBe(403);
    expect((await agent.get(`${BASE}/${SOLICITUD_ID}`)).status).toBe(403);
    expect((await post(`${BASE}/${SOLICITUD_ID}/validacion`, { instruccionesRecogida: 'x' })).status).toBe(403);
    expect((await post(`${BASE}/${SOLICITUD_ID}/rechazo`, { motivo: 'x' })).status).toBe(403);
    expect((await post(`${BASE}/${SOLICITUD_ID}/entrega`)).status).toBe(403);

    for (const method of ['listForReview', 'getForReview', 'decide', 'deliver']) {
      expect(solicitudStorage[method]).not.toHaveBeenCalled();
    }
  });

  it('rechaza decisiones desde otro origen', async () => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.post(`${BASE}/${SOLICITUD_ID}/rechazo`)
      .set('Origin', 'https://otro-sitio.example')
      .send({ motivo: 'No coincide' });

    expect(response.status).toBe(403);
    expect(solicitudStorage.decide).not.toHaveBeenCalled();
  });
});

describe('SCRUM-145: decisiones', () => {
  it('AC-04: valida con instrucciones de recogida', async () => {
    const { post, solicitudStorage } = await fixture();

    const response = await post(`${BASE}/${SOLICITUD_ID}/validacion`, {
      instruccionesRecogida: '  Recoger en Conserjería con el DNI.  ',
    });

    expect(response.status).toBe(200);
    expect(response.body.solicitud).toEqual({ id: SOLICITUD_ID, estado: 'Validada' });
    expect(solicitudStorage.decide).toHaveBeenCalledExactlyOnceWith(CONSERJE_ID, SOLICITUD_ID, {
      estado: 'Validada',
      texto: 'Recoger en Conserjería con el DNI.',
    });
  });

  it('AC-05: rechaza con motivo', async () => {
    const { post, solicitudStorage } = await fixture();

    const response = await post(`${BASE}/${SOLICITUD_ID}/rechazo`, { motivo: 'Los rasgos no coinciden.' });

    expect(response.status).toBe(200);
    expect(solicitudStorage.decide).toHaveBeenCalledExactlyOnceWith(CONSERJE_ID, SOLICITUD_ID, {
      estado: 'Rechazada',
      texto: 'Los rasgos no coinciden.',
    });
  });

  it.each([
    ['sin motivo', {}],
    ['con motivo vacío', { motivo: '   ' }],
    ['con motivo no textual', { motivo: 42 }],
    ['con motivo demasiado largo', { motivo: 'a'.repeat(2001) }],
    ['con carácter nulo', { motivo: 'a\0b' }],
    ['con campos extra', { motivo: 'No coincide', estado: 'Pendiente' }],
    ['con una lista', ['No coincide']],
  ])('AC-05/AC-10: no rechaza %s', async (_, body) => {
    const { post, solicitudStorage } = await fixture();

    const response = await post(`${BASE}/${SOLICITUD_ID}/rechazo`, body);

    expect(response.status).toBe(400);
    expect(response.body.errors).toHaveProperty('motivo');
    expect(solicitudStorage.decide).not.toHaveBeenCalled();
  });

  it('acepta un motivo de exactamente 2000 caracteres', async () => {
    const { post } = await fixture();

    const response = await post(`${BASE}/${SOLICITUD_ID}/rechazo`, { motivo: 'á'.repeat(2000) });

    expect(response.status).toBe(200);
  });

  it('AC-10: no valida sin instrucciones de recogida', async () => {
    const { post, solicitudStorage } = await fixture();

    const response = await post(`${BASE}/${SOLICITUD_ID}/validacion`, { instruccionesRecogida: '' });

    expect(response.status).toBe(400);
    expect(response.body.errors).toHaveProperty('instruccionesRecogida');
    expect(solicitudStorage.decide).not.toHaveBeenCalled();
  });

  it('exige JSON en las decisiones', async () => {
    const { agent, solicitudStorage } = await fixture();

    const response = await agent.post(`${BASE}/${SOLICITUD_ID}/rechazo`)
      .set('Origin', ORIGIN).set('Host', '127.0.0.1')
      .type('form').send('motivo=No');

    expect(response.status).toBe(415);
    expect(solicitudStorage.decide).not.toHaveBeenCalled();
  });

  it('AC-06: una segunda decisión devuelve 409', async () => {
    const { post } = await fixture({
      storage: {
        decide: vi.fn(async () => {
          throw new SolicitudError(409, 'La solicitud ya tiene una decisión y no puede cambiarse.');
        }),
      },
    });

    const response = await post(`${BASE}/${SOLICITUD_ID}/validacion`, { instruccionesRecogida: 'Conserjería' });

    expect(response.status).toBe(409);
    expect(response.body.message).toBe('La solicitud ya tiene una decisión y no puede cambiarse.');
  });

  it('decidir sobre un identificador inválido devuelve 404', async () => {
    const { post, solicitudStorage } = await fixture();

    const response = await post(`${BASE}/invalido/rechazo`, { motivo: 'No' });

    expect(response.status).toBe(404);
    expect(solicitudStorage.decide).not.toHaveBeenCalled();
  });

  it('AC-04: registra la entrega de una solicitud validada', async () => {
    const { post, solicitudStorage } = await fixture();

    const response = await post(`${BASE}/${SOLICITUD_ID}/entrega`);

    expect(response.status).toBe(200);
    expect(response.body.entrega.hallazgoEstado).toBe('Devuelto');
    expect(solicitudStorage.deliver).toHaveBeenCalledExactlyOnceWith(CONSERJE_ID, SOLICITUD_ID);
  });

  it('un fallo interno no muestra detalles', async () => {
    const { post } = await fixture({
      storage: { decide: vi.fn(async () => { throw new Error('detalle interno de la base de datos'); }) },
    });

    const response = await post(`${BASE}/${SOLICITUD_ID}/rechazo`, { motivo: 'No coincide' });

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('detalle interno');
  });
});
