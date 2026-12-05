
import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import session from 'express-session';

import { createApp } from '../src/app.js';
import { hashPassword } from '../src/security/passwords.js';
import { SolicitudError } from '../src/services/solicitudes.js';

// SCRUM-149 / US-021: pruebas HTTP del historial de recuperacion.
// Todos los datos utilizados son ficticios.

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const SOLICITUD_ID = '22222222-2222-4222-8222-222222222222';
const HALLAZGO_ID = '33333333-3333-4333-8333-333333333333';
const EVENTO_ID = '44444444-4444-4444-8444-444444444444';

const LIST_URL = '/api/solicitudes/historial';

const RUTAS = {
  USUARIO: `/api/solicitudes/${SOLICITUD_ID}/historial`,
  CONSERJE: `/api/conserjeria/solicitudes/${SOLICITUD_ID}/historial`,
  ADMINISTRADOR: `/api/admin/solicitudes/${SOLICITUD_ID}/historial`,
};

const ROLES = Object.keys(RUTAS);

const SOLICITUD = {
  id: SOLICITUD_ID,
  hallazgoId: HALLAZGO_ID,
  hallazgoDescripcion: 'Mochila de prueba',
  facultad: 'Facultad A',
  estado: 'Validada',
  hallazgoEstado: 'Devuelto',
  creadaEn: '2026-12-05T10:00:00.000Z',
  decididaEn: '2026-12-05T11:00:00.000Z',
};

const EVENTO = {
  id: EVENTO_ID,
  fecha: '2026-12-05T11:30:00.000Z',
  accion: 'ENTREGA',
  actor: {
    rol: 'CONSERJE',
    correo: null,
  },
  entidad: 'HALLAZGO',
  estadoAnterior: 'Activo',
  estadoNuevo: 'Devuelto',
  motivo: 'Entrega de prueba.',
};

const HISTORIAL = {
  solicitudId: SOLICITUD_ID,
  historial: [EVENTO],
};

let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword('Prueba1234');
});

async function fixture({
  rol = 'USUARIO',
  login = true,
  disponible = true,
} = {}) {
  const user = {
    id: ACTOR_ID,
    email: 'actor@example.com',
    password_hash: passwordHash,
    rol,
    activo: true,
  };

  const historialStorage = {
    list: vi.fn(async () => [SOLICITUD]),
    get: vi.fn(async () => HISTORIAL),
  };

  const logError = vi.fn();

  const app = createApp({
    users: {
      findByEmail: async () => user,
      findById: async () => user,
    },
    historialStorage:
      disponible ? historialStorage : undefined,
    sessionMiddleware: session({
      secret: 'secreto-ficticio-historial-mas-de-32',
      resave: false,
      saveUninitialized: false,
    }),
    logError,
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

  return {
    agent,
    user,
    historialStorage,
    logError,
  };
}

describe('SCRUM-149: listado del historial', () => {
  it.each(ROLES)(
    'permite consultar el listado al rol %s',
    async rol => {
      const { agent, historialStorage } =
        await fixture({ rol });

      const response = await agent.get(LIST_URL);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        solicitudes: [SOLICITUD],
      });
      expect(response.headers['cache-control'])
        .toBe('no-store');

      expect(historialStorage.list)
        .toHaveBeenCalledExactlyOnceWith(
          ACTOR_ID,
          { limit: 200, offset: 0 },
        );
    },
  );

  it('devuelve una lista vacia sin solicitudes', async () => {
    const { agent, historialStorage } = await fixture();

    historialStorage.list.mockResolvedValue([]);

    const response = await agent.get(LIST_URL);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ solicitudes: [] });
  });

  it('admite parametros de paginacion', async () => {
    const { agent, historialStorage } = await fixture();

    const response = await agent.get(
      `${LIST_URL}?limit=20&offset=40`,
    );

    expect(response.status).toBe(200);

    expect(historialStorage.list)
      .toHaveBeenCalledExactlyOnceWith(
        ACTOR_ID,
        { limit: 20, offset: 40 },
      );
  });

  it('admite el limite minimo de una solicitud', async () => {
    const { agent, historialStorage } = await fixture();

    expect(
      (await agent.get(`${LIST_URL}?limit=1`)).status,
    ).toBe(200);

    expect(historialStorage.list)
      .toHaveBeenCalledWith(
        ACTOR_ID,
        { limit: 1, offset: 0 },
      );
  });

  it.each([
    'limit=0',
    'limit=201',
    'limit=-1',
    'limit=abc',
    'limit=1.5',
    'limit=',
    'limit=10&limit=20',
    'offset=-1',
    'offset=abc',
    'offset=1.5',
    'offset=',
    'offset=10&offset=20',
    'offset=9007199254740992',
  ])(
    'rechaza la paginacion invalida: %s',
    async query => {
      const { agent, historialStorage } = await fixture();

      const response = await agent.get(
        `${LIST_URL}?${query}`,
      );

      expect(response.status).toBe(400);
      expect(response.body.message).toBe(
        'Los parámetros de paginación no son válidos.',
      );

      expect(historialStorage.list)
        .not.toHaveBeenCalled();
    },
  );
});

describe('SCRUM-149: detalle del historial por rol', () => {
  it.each(ROLES)(
    'permite consultar el detalle al rol %s',
    async rol => {
      const { agent, historialStorage } =
        await fixture({ rol });

      const response = await agent.get(RUTAS[rol]);

      expect(response.status).toBe(200);
      expect(response.body).toEqual(HISTORIAL);
      expect(response.headers['cache-control'])
        .toBe('no-store');

      expect(historialStorage.get)
        .toHaveBeenCalledExactlyOnceWith(
          ACTOR_ID,
          SOLICITUD_ID,
          rol,
        );
    },
  );

  it.each(ROLES)(
    'AC-07: el rol %s no puede utilizar rutas de otros roles',
    async rol => {
      const { agent, historialStorage } =
        await fixture({ rol });

      for (const otroRol of ROLES) {
        if (otroRol === rol) continue;

        const response = await agent.get(RUTAS[otroRol]);

        expect(response.status).toBe(403);
      }

      expect(historialStorage.get)
        .not.toHaveBeenCalled();
    },
  );

  it.each(ROLES)(
    'rechaza identificadores invalidos para %s',
    async rol => {
      const { agent, historialStorage } =
        await fixture({ rol });

      const response = await agent.get(
        RUTAS[rol].replace(SOLICITUD_ID, 'invalido'),
      );

      expect(response.status).toBe(404);

      expect(historialStorage.get)
        .not.toHaveBeenCalled();
    },
  );

  it.each(ROLES)(
    'devuelve 404 para una solicitud inexistente o ajena: %s',
    async rol => {
      const { agent, historialStorage } =
        await fixture({ rol });

      historialStorage.get.mockRejectedValue(
        new SolicitudError(
          404,
          'Solicitud no encontrada.',
        ),
      );

      const response = await agent.get(RUTAS[rol]);

      expect(response.status).toBe(404);
      expect(response.body.message)
        .toBe('Solicitud no encontrada.');
      expect(response.body.historial).toBeUndefined();
    },
  );

  it('conserva el contrato JSON comunicado al frontend', async () => {
    const { agent } = await fixture();

    const response = await agent.get(RUTAS.USUARIO);

    expect(response.status).toBe(200);

    expect(response.body.historial[0]).toEqual({
      id: EVENTO_ID,
      fecha: EVENTO.fecha,
      accion: 'ENTREGA',
      actor: {
        rol: 'CONSERJE',
        correo: null,
      },
      entidad: 'HALLAZGO',
      estadoAnterior: 'Activo',
      estadoNuevo: 'Devuelto',
      motivo: 'Entrega de prueba.',
    });

    expect(response.body.historial[0])
      .not.toHaveProperty('justificacion');

    expect(response.body.historial[0])
      .not.toHaveProperty('rasgosPrivados');
  });
});

describe('SCRUM-149: seguridad y errores', () => {
  it('rechaza todas las consultas sin sesion', async () => {
    const { agent, historialStorage } =
      await fixture({ login: false });

    for (const ruta of [
      LIST_URL,
      ...Object.values(RUTAS),
    ]) {
      expect((await agent.get(ruta)).status).toBe(401);
    }

    expect(historialStorage.list).not.toHaveBeenCalled();
    expect(historialStorage.get).not.toHaveBeenCalled();
  });

  it('rechaza una cuenta desactivada con sesion anterior', async () => {
    const { agent, user, historialStorage } =
      await fixture();

    user.activo = false;

    expect((await agent.get(LIST_URL)).status).toBe(401);
    expect((await agent.get(RUTAS.USUARIO)).status)
      .toBe(401);

    expect(historialStorage.list).not.toHaveBeenCalled();
    expect(historialStorage.get).not.toHaveBeenCalled();
  });

  it('revalida el rol aunque exista una sesion anterior', async () => {
    const { agent, user, historialStorage } =
      await fixture({ rol: 'ADMINISTRADOR' });

    user.rol = 'USUARIO';

    expect(
      (await agent.get(RUTAS.ADMINISTRADOR)).status,
    ).toBe(403);

    expect(historialStorage.get)
      .not.toHaveBeenCalled();
  });

  it('rechaza al Conserje sin facultad asignada', async () => {
    const { agent, historialStorage } =
      await fixture({ rol: 'CONSERJE' });

    const error = new SolicitudError(
      403,
      'No tienes ninguna facultad asignada.',
    );

    historialStorage.list.mockRejectedValue(error);
    historialStorage.get.mockRejectedValue(error);

    expect((await agent.get(LIST_URL)).status)
      .toBe(403);

    expect((await agent.get(RUTAS.CONSERJE)).status)
      .toBe(403);
  });

  it.each(ROLES)(
    'AC-06: no permite modificar el historial como %s',
    async rol => {
      const { agent, historialStorage } =
        await fixture({ rol });

      for (const ruta of [LIST_URL, RUTAS[rol]]) {
        for (const metodo of [
          'post', 'put', 'patch', 'delete',
        ]) {
          const response = await agent[metodo](ruta)
            .send({ estadoNuevo: 'Pendiente' });

          expect(response.status).toBe(404);
        }
      }

      expect(historialStorage.list)
        .not.toHaveBeenCalled();

      expect(historialStorage.get)
        .not.toHaveBeenCalled();
    },
  );

  it('devuelve 503 sin almacenamiento configurado', async () => {
    const { agent } =
      await fixture({ disponible: false });

    expect((await agent.get(LIST_URL)).status)
      .toBe(503);

    expect((await agent.get(RUTAS.USUARIO)).status)
      .toBe(503);
  });

  it('no expone detalles internos de PostgreSQL', async () => {
    const { agent, historialStorage } =
      await fixture();

    historialStorage.get.mockRejectedValue(
      new Error('Detalle interno confidencial de PostgreSQL'),
    );

    const response = await agent.get(RUTAS.USUARIO);

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body))
      .not.toContain('Detalle interno confidencial');
  });
});
