import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import session from 'express-session';
import { hashPassword } from '../src/security/passwords.js';
import { createApp } from '../src/app.js';

// SCRUM-154 / US-026: API de consulta de la auditoría administrativa. Datos ficticios (R-03).
const ADMIN_ID = '66666666-6666-4666-8666-666666666666';
const BASE = '/api/admin/auditoria';

let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword('Prueba1234');
});

const registro = {
  id: '77777777-7777-4777-8777-777777777777',
  fecha: '2026-12-08T10:00:00.000Z',
  operacion: 'CAMBIO_ROL',
  actor: { id: ADMIN_ID, email: 'admin@example.com' },
  elemento: { tipo: 'CUENTA', id: '88888888-8888-4888-8888-888888888888', nombre: 'persona@example.com' },
  anterior: { rol: 'USUARIO' },
  posterior: { rol: 'ADMINISTRADOR' },
};

async function fixture({ rol = 'ADMINISTRADOR', login = true, storage = {}, auditoriaLimit } = {}) {
  const user = { id: ADMIN_ID, email: 'admin@example.com', password_hash: passwordHash, rol, activo: true };
  const auditoriaStorage = {
    list: vi.fn(async () => ({ registros: [registro], total: 1 })),
    ...storage,
  };
  const app = createApp({
    users: { findByEmail: async () => user, findById: async () => user },
    auditoriaStorage,
    ...(auditoriaLimit ? { auditoriaLimit } : {}),
    sessionMiddleware: session({
      secret: 'secreto-ficticio-auditoria-mas-de-32',
      resave: false,
      saveUninitialized: false,
    }),
  });
  const agent = request.agent(app);
  if (login) {
    const response = await agent.post('/api/auth/login').send({ email: user.email, password: 'Prueba1234' });
    expect(response.status).toBe(200);
  }
  return { agent, auditoriaStorage };
}

describe('SCRUM-154: consulta de la auditoría', () => {
  it('AC-03: devuelve los registros con la paginación por defecto', async () => {
    const { agent, auditoriaStorage } = await fixture();

    const response = await agent.get(BASE);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ registros: [registro], total: 1, pagina: 1, limite: 20 });
    expect(auditoriaStorage.list).toHaveBeenCalledExactlyOnceWith({
      actorId: null, actorEmail: null, operacion: null, elemento: null,
      desde: null, hasta: null, limite: 20, offset: 0,
    });
  });

  it('AC-03: aplica filtros combinados y calcula el desplazamiento', async () => {
    const { agent, auditoriaStorage } = await fixture();

    const response = await agent.get(BASE).query({
      pagina: '3', limite: '10', actor: ' Admin@Example ', operacion: 'EDICION',
      elemento: 'CENTRO', desde: '2026-12-01', hasta: '2026-12-08',
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ pagina: 3, limite: 10 });
    expect(auditoriaStorage.list).toHaveBeenCalledWith({
      actorId: null, actorEmail: 'admin@example', operacion: 'EDICION', elemento: 'CENTRO',
      desde: '2026-12-01', hasta: '2026-12-08', limite: 10, offset: 20,
    });
  });

  it('AC-03: un actor con forma de UUID se busca por identificador exacto', async () => {
    const { agent, auditoriaStorage } = await fixture();

    await agent.get(BASE).query({ actor: ADMIN_ID.toUpperCase() });

    expect(auditoriaStorage.list).toHaveBeenCalledWith(expect.objectContaining({
      actorId: ADMIN_ID, actorEmail: null,
    }));
  });

  it('AC-07: sin resultados devuelve una lista vacía', async () => {
    const { agent } = await fixture({ storage: { list: vi.fn(async () => ({ registros: [], total: 0 })) } });

    const response = await agent.get(BASE).query({ operacion: 'REVOCACION' });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ registros: [], total: 0, pagina: 1, limite: 20 });
  });

  it.each([
    ['pagina cero', { pagina: '0' }, 'pagina'],
    ['pagina no numérica', { pagina: 'dos' }, 'pagina'],
    ['pagina decimal', { pagina: '1.5' }, 'pagina'],
    ['límite excesivo', { limite: '101' }, 'limite'],
    ['límite cero', { limite: '0' }, 'limite'],
    ['operación desconocida', { operacion: 'BORRADO' }, 'operacion'],
    ['elemento desconocido', { elemento: 'SOLICITUD' }, 'elemento'],
    ['fecha con otro formato', { desde: '08/12/2026' }, 'desde'],
    ['fecha inexistente', { hasta: '2026-02-30' }, 'hasta'],
    ['rango invertido', { desde: '2026-12-09', hasta: '2026-12-01' }, 'hasta'],
    ['actor demasiado largo', { actor: 'a'.repeat(255) }, 'actor'],
    ['parámetro no admitido', { orden: 'asc' }, 'orden'],
  ])('rechaza %s con 400 sin consultar', async (_, query, campo) => {
    const { agent, auditoriaStorage } = await fixture();

    const response = await agent.get(BASE).query(query);

    expect(response.status).toBe(400);
    expect(response.body.errors).toHaveProperty(campo);
    expect(auditoriaStorage.list).not.toHaveBeenCalled();
  });

  it('rechaza un filtro repetido', async () => {
    const { agent, auditoriaStorage } = await fixture();

    const response = await agent.get(`${BASE}?operacion=EDICION&operacion=CREACION`);

    expect(response.status).toBe(400);
    expect(auditoriaStorage.list).not.toHaveBeenCalled();
  });

  it('limita el número de consultas', async () => {
    const { agent } = await fixture({ auditoriaLimit: 2 });

    await agent.get(BASE);
    await agent.get(BASE);
    const response = await agent.get(BASE);

    expect(response.status).toBe(429);
  });

  it('un fallo interno no muestra detalles', async () => {
    const { agent } = await fixture({
      storage: { list: vi.fn(async () => { throw new Error('detalle interno de PostgreSQL'); }) },
    });

    const response = await agent.get(BASE);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain('PostgreSQL');
  });
});

describe('SCRUM-154: AC-04 y AC-05, solo lectura y solo Administradores', () => {
  it('sin sesión devuelve 401', async () => {
    const { agent, auditoriaStorage } = await fixture({ login: false });

    expect((await agent.get(BASE)).status).toBe(401);
    expect(auditoriaStorage.list).not.toHaveBeenCalled();
  });

  it.each(['USUARIO', 'CONSERJE'])('el rol %s recibe 403', async rol => {
    const { agent, auditoriaStorage } = await fixture({ rol });

    const response = await agent.get(BASE);

    expect(response.status).toBe(403);
    expect(response.body.registros).toBeUndefined();
    expect(auditoriaStorage.list).not.toHaveBeenCalled();
  });

  it.each(['post', 'put', 'patch', 'delete'])('no existe ninguna ruta %s para alterar la auditoría', async method => {
    const { agent, auditoriaStorage } = await fixture();

    const response = await agent[method](`${BASE}/${registro.id}`)
      .set('Origin', 'http://localhost:5173')
      .send({ operacion: 'CREACION' });
    const general = await agent[method](BASE).set('Origin', 'http://localhost:5173').send({});

    expect(response.status).toBe(404);
    expect(general.status).toBe(404);
    expect(Object.keys(auditoriaStorage)).toEqual(['list']);
  });
});
