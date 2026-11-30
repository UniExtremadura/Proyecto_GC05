import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import session from 'express-session';
import { hashPassword } from '../src/security/passwords.js';
import { createApp } from '../src/app.js';

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const CUENTA_ID = '22222222-2222-4222-8222-222222222222';
const FACULTAD_ID = '33333333-3333-4333-8333-333333333333';
const OTRA_FACULTAD = '44444444-4444-4444-8444-444444444444';

const URL = '/api/admin/cuentas/' + CUENTA_ID + '/asignacion';
const LIST_URL = '/api/admin/conserjes';
const ORIGIN = 'http://localhost:5173';

let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword('Prueba1234');
});

async function fixture({
  rol = 'ADMINISTRADOR',
  login = true,
  disponible = true,
} = {}) {
  const user = {
    id: ACTOR_ID,
    email: 'admin@example.com',
    password_hash: passwordHash,
    rol,
    activo: true,
  };

  const asignado = {
    id: CUENTA_ID,
    email: 'conserje@example.com',
    rol: 'CONSERJE',
    activo: true,
    facultad: {
      id: FACULTAD_ID,
      nombre: 'Facultad A',
    },
  };

  const conserjeStorage = {
    list: vi.fn(async () => [asignado]),
    assign: vi.fn(async (_actor, _cuenta, facultadId) => ({
      ...asignado,
      facultad: {
        id: facultadId,
        nombre: 'Facultad asignada',
      },
    })),
    revoke: vi.fn(async () => ({
      ...asignado,
      rol: 'USUARIO',
      facultad: null,
    })),
  };

  const app = createApp({
    users: {
      findByEmail: async () => user,
      findById: async () => user,
    },
    conserjeStorage: disponible ? conserjeStorage : undefined,
    sessionMiddleware: session({
      secret: 'secreto-ficticio-conserjes-largo-mas-de-32',
      resave: false,
      saveUninitialized: false,
    }),
  });

  const agent = request.agent(app);

  if (login) {
    const response = await agent
      .post('/api/auth/login')
      .send({
        email: user.email,
        password: 'Prueba1234',
      });

    expect(response.status).toBe(200);
  }

  return { agent, conserjeStorage, user };
}

describe('SCRUM-143 / US-025: API administrativa de Conserjes', () => {
  it('AC-03: consulta Conserjes y sus facultades', async () => {
    const { agent, conserjeStorage } = await fixture();

    const response = await agent.get(LIST_URL);

    expect(response.status).toBe(200);
    expect(response.body.conserjes).toHaveLength(1);
    expect(response.body.conserjes[0].facultad.id).toBe(FACULTAD_ID);
    expect(response.body.conserjes[0]).not.toHaveProperty('password_hash');
    expect(conserjeStorage.list).toHaveBeenCalledOnce();
  });

  it('AC-01: concede el rol Conserje con una facultad', async () => {
    const { agent, conserjeStorage } = await fixture();

    const response = await agent
      .put(URL)
      .set('Origin', ORIGIN)
      .send({ facultadId: FACULTAD_ID });

    expect(response.status).toBe(200);
    expect(response.body.rol).toBe('CONSERJE');
    expect(response.body.facultad.id).toBe(FACULTAD_ID);
    expect(conserjeStorage.assign).toHaveBeenCalledWith(
      ACTOR_ID, CUENTA_ID, FACULTAD_ID,
    );
  });

  it('AC-03: permite modificar la facultad asignada', async () => {
    const { agent, conserjeStorage } = await fixture();

    const response = await agent
      .put(URL)
      .set('Origin', ORIGIN)
      .send({ facultadId: OTRA_FACULTAD });

    expect(response.status).toBe(200);
    expect(response.body.facultad.id).toBe(OTRA_FACULTAD);
    expect(conserjeStorage.assign).toHaveBeenCalledWith(
      ACTOR_ID, CUENTA_ID, OTRA_FACULTAD,
    );
  });

  it('AC-04: revoca el rol Conserje', async () => {
    const { agent, conserjeStorage } = await fixture();

    const response = await agent
      .delete(URL)
      .set('Origin', ORIGIN);

    expect(response.status).toBe(200);
    expect(response.body.rol).toBe('USUARIO');
    expect(response.body.facultad).toBeNull();
    expect(conserjeStorage.revoke).toHaveBeenCalledWith(
      ACTOR_ID, CUENTA_ID,
    );
  });

  it.each(['USUARIO', 'CONSERJE'])(
    'AC-08: el rol %s no puede consultar ni gestionar asignaciones',
    async rol => {
      const { agent, conserjeStorage } = await fixture({ rol });

      expect((await agent.get(LIST_URL)).status).toBe(403);

      expect((await agent.put(URL)
        .set('Origin', ORIGIN)
        .send({ facultadId: FACULTAD_ID })).status).toBe(403);

      expect((await agent.delete(URL)
        .set('Origin', ORIGIN)).status).toBe(403);

      expect(conserjeStorage.list).not.toHaveBeenCalled();
      expect(conserjeStorage.assign).not.toHaveBeenCalled();
      expect(conserjeStorage.revoke).not.toHaveBeenCalled();
    },
  );

  it('rechaza todas las operaciones sin sesion', async () => {
    const { agent, conserjeStorage } = await fixture({ login: false });

    expect((await agent.get(LIST_URL)).status).toBe(401);

    expect((await agent.put(URL)
      .set('Origin', ORIGIN)
      .send({ facultadId: FACULTAD_ID })).status).toBe(401);

    expect((await agent.delete(URL)
      .set('Origin', ORIGIN)).status).toBe(401);

    expect(conserjeStorage.list).not.toHaveBeenCalled();
    expect(conserjeStorage.assign).not.toHaveBeenCalled();
    expect(conserjeStorage.revoke).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { facultadId: null },
    { facultadId: '' },
    { facultadId: 'incorrecto' },
    { facultadId: 123 },
    { facultadId: true },
    { facultadId: [] },
    { facultadId: FACULTAD_ID, rol: 'ADMINISTRADOR' },
    { rol: 'CONSERJE' },
  ])('AC-02/AC-09: rechaza datos invalidos %j', async body => {
    const { agent, conserjeStorage } = await fixture();

    const response = await agent
      .put(URL)
      .set('Origin', ORIGIN)
      .send(body);

    expect(response.status).toBe(400);
    expect(conserjeStorage.assign).not.toHaveBeenCalled();
  });

  it('rechaza identificadores de cuenta invalidos', async () => {
    const { agent, conserjeStorage } = await fixture();
    const invalidUrl = '/api/admin/cuentas/invalido/asignacion';

    expect((await agent.put(invalidUrl)
      .set('Origin', ORIGIN)
      .send({ facultadId: FACULTAD_ID })).status).toBe(400);

    expect((await agent.delete(invalidUrl)
      .set('Origin', ORIGIN)).status).toBe(400);

    expect(conserjeStorage.assign).not.toHaveBeenCalled();
    expect(conserjeStorage.revoke).not.toHaveBeenCalled();
  });

  it.each([
    ['CUENTA_NO_EXISTE', 404],
    ['FACULTAD_NO_EXISTE', 404],
    ['CUENTA_INACTIVA', 409],
    ['FACULTAD_INACTIVA', 409],
    ['ROL_NO_PERMITIDO', 409],
    ['SIN_PERMISOS', 403],
  ])('AC-09: traduce el error %s a HTTP %i', async (code, status) => {
    const { agent, conserjeStorage } = await fixture();

    conserjeStorage.assign.mockRejectedValue(
      Object.assign(new Error('Operacion no permitida'), { code }),
    );

    const response = await agent
      .put(URL)
      .set('Origin', ORIGIN)
      .send({ facultadId: FACULTAD_ID });

    expect(response.status).toBe(status);
    expect(response.body.message).toBe('Operacion no permitida');
  });

  it.each([
    ['CUENTA_NO_EXISTE', 404],
    ['ROL_NO_PERMITIDO', 409],
    ['SIN_PERMISOS', 403],
  ])('traduce errores de revocacion: %s', async (code, status) => {
    const { agent, conserjeStorage } = await fixture();

    conserjeStorage.revoke.mockRejectedValue(
      Object.assign(new Error('Revocacion no permitida'), { code }),
    );

    const response = await agent
      .delete(URL)
      .set('Origin', ORIGIN);

    expect(response.status).toBe(status);
  });

  it('protege las escrituras frente a origenes no autorizados', async () => {
    const { agent, conserjeStorage } = await fixture();

    expect((await agent.put(URL)
      .set('Origin', 'https://example.org')
      .send({ facultadId: FACULTAD_ID })).status).toBe(403);

    expect((await agent.delete(URL)
      .set('Origin', 'https://example.org')).status).toBe(403);

    expect(conserjeStorage.assign).not.toHaveBeenCalled();
    expect(conserjeStorage.revoke).not.toHaveBeenCalled();
  });

  it('rechaza una asignacion sin formato JSON', async () => {
    const { agent, conserjeStorage } = await fixture();

    const response = await agent
      .put(URL)
      .set('Origin', ORIGIN)
      .type('text')
      .send('datos incorrectos');

    expect(response.status).toBe(415);
    expect(conserjeStorage.assign).not.toHaveBeenCalled();
  });

  it('revalida el rol aunque exista una sesion anterior', async () => {
    const { agent, conserjeStorage, user } = await fixture();

    user.rol = 'USUARIO';

    expect((await agent.get(LIST_URL)).status).toBe(403);

    expect((await agent.put(URL)
      .set('Origin', ORIGIN)
      .send({ facultadId: FACULTAD_ID })).status).toBe(403);

    expect(conserjeStorage.list).not.toHaveBeenCalled();
    expect(conserjeStorage.assign).not.toHaveBeenCalled();
  });

  it('rechaza una cuenta desactivada con sesion anterior', async () => {
    const { agent, conserjeStorage, user } = await fixture();

    user.activo = false;

    const response = await agent.get(LIST_URL);

    expect(response.status).toBe(401);
    expect(conserjeStorage.list).not.toHaveBeenCalled();
  });

  it('devuelve 503 cuando el almacenamiento no esta disponible', async () => {
    const { agent } = await fixture({ disponible: false });

    expect((await agent.get(LIST_URL)).status).toBe(503);

    expect((await agent.put(URL)
      .set('Origin', ORIGIN)
      .send({ facultadId: FACULTAD_ID })).status).toBe(503);

    expect((await agent.delete(URL)
      .set('Origin', ORIGIN)).status).toBe(503);
  });
});
