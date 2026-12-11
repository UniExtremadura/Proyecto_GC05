import { beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import session from 'express-session';
import { hashPassword } from '../src/security/passwords.js';
import { createApp } from '../src/app.js';

const USER_ID = 'abcdef12-3333-4333-8333-333333333333';

let passwordHash;

beforeAll(async () => {
  passwordHash = await hashPassword('Prueba1234');
});

async function fixture({ rol = 'ADMINISTRADOR', login = true } = {}) {
  const user = {
    id: USER_ID,
    email: 'admin@example.com',
    password_hash: passwordHash,
    rol,
    activo: true,
  };

  const cuentaStorage = {
    setActivo: vi.fn(),
    setRol: vi.fn(),
    list: vi.fn(async () => ({
      cuentas: [
        {
          id: USER_ID,
          email: user.email,
          rol: user.rol,
          activo: true,
          createdAt: '2026-11-01T10:00:00.000Z',
        },
      ],
      total: 1,
    })),
  };

  const app = createApp({
    users: {
      findByEmail: async () => user,
      findById: async () => user,
    },
    cuentaStorage,
    sessionMiddleware: session({
      secret: 'secreto-ficticio-cuentas-largo-mas-de-32',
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

  return { agent, cuentaStorage, user };
}

describe('SCRUM-140 / US-024: consulta administrativa de cuentas', () => {
  it('permite al administrador consultar las cuentas', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent.get('/api/admin/cuentas');

    expect(response.status).toBe(200);
    expect(response.body.total).toBe(1);
    expect(response.body.cuentas).toHaveLength(1);
    expect(response.body.cuentas[0]).not.toHaveProperty('password_hash');
    expect(cuentaStorage.list).toHaveBeenCalledOnce();
  });

  it.each(['USUARIO', 'CONSERJE'])(
    'impide consultar cuentas al rol %s',
    async rol => {
      const { agent, cuentaStorage } = await fixture({ rol });

      const response = await agent.get('/api/admin/cuentas');

      expect(response.status).toBe(403);
      expect(cuentaStorage.list).not.toHaveBeenCalled();
    },
  );

  it('rechaza el acceso sin iniciar sesión', async () => {
    const { agent, cuentaStorage } = await fixture({ login: false });

    const response = await agent.get('/api/admin/cuentas');

    expect(response.status).toBe(401);
    expect(cuentaStorage.list).not.toHaveBeenCalled();
  });

  it('aplica paginación y filtros', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent.get(
      '/api/admin/cuentas?pagina=2&limite=10&email=ejemplo&rol=USUARIO&activo=false',
    );

    expect(response.status).toBe(200);
    expect(response.body.pagina).toBe(2);
    expect(response.body.limite).toBe(10);
    expect(cuentaStorage.list).toHaveBeenCalledWith({
      email: 'ejemplo',
      rol: 'USUARIO',
      activo: false,
      limit: 10,
      offset: 10,
    });
  });

  it('rechaza filtros inválidos', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent.get('/api/admin/cuentas?rol=SUPERADMIN');

    expect(response.status).toBe(400);
    expect(cuentaStorage.list).not.toHaveBeenCalled();
  });
});

describe('SCRUM-140 / US-024: desactivación de cuentas', () => {
  it('no permite a un administrador desactivar su propia cuenta', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch('/api/admin/cuentas/' + USER_ID + '/estado')
      .set('Origin', 'http://localhost:5173')
      .send({ activo: false });

    expect(response.status).toBe(403);
    expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
  });

  it('protege al último administrador activo', async () => {
    const { agent, cuentaStorage } = await fixture();
    const otroId = '44444444-4444-4444-8444-444444444444';

    cuentaStorage.setActivo.mockRejectedValue(
      Object.assign(new Error('último administrador'), {
        code: 'ULTIMO_ADMINISTRADOR',
      }),
    );

    const response = await agent
      .patch('/api/admin/cuentas/' + otroId + '/estado')
      .set('Origin', 'http://localhost:5173')
      .send({ activo: false });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/administrador activo/i);
    expect(cuentaStorage.setActivo).toHaveBeenCalledWith(otroId, false, USER_ID);
  });

});

describe('SCRUM-140: validacion estricta de filtros y paginacion', () => {
  it.each([
    'pagina=0',
    'pagina=-1',
    'pagina=abc',
    'pagina=1.5',
    'pagina=1e2',
    'pagina=0x10',
    'pagina=',
    'pagina=1&pagina=2',
    'pagina=9007199254740992',
    'pagina=9007199254740991&limite=100',
    'limite=0',
    'limite=101',
    'limite=1.5',
    'limite=1e1',
    'limite=0x10',
    'limite=',
    'limite=10&limite=20',
    'email=uno&email=dos',
    'rol=USUARIO&rol=ADMINISTRADOR',
    'activo=incorrecto',
    'activo=true&activo=false',
  ])('rechaza parametros invalidos: %s', async query => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent.get('/api/admin/cuentas?' + query);

    expect(response.status).toBe(400);
    expect(cuentaStorage.list).not.toHaveBeenCalled();
  });
});

describe('SCRUM-140: validacion y permisos del cambio de estado', () => {
  const cuentaId = '44444444-4444-4444-8444-444444444444';
  const url = '/api/admin/cuentas/' + cuentaId + '/estado';
  const origin = 'http://localhost:5173';

  it.each([true, false])(
    'permite cambiar el estado a %s',
    async activo => {
      const { agent, cuentaStorage } = await fixture();

      cuentaStorage.setActivo.mockResolvedValue({
        id: cuentaId,
        email: 'usuario@example.com',
        rol: 'USUARIO',
        activo,
      });

      const response = await agent
        .patch(url)
        .set('Origin', origin)
        .send({ activo });

      expect(response.status).toBe(200);
      expect(response.body.activo).toBe(activo);
      expect(cuentaStorage.setActivo)
        .toHaveBeenCalledWith(cuentaId, activo, USER_ID);
    },
  );

  it.each(['USUARIO', 'CONSERJE'])(
    'rechaza el cambio de estado al rol %s',
    async rol => {
      const { agent, cuentaStorage } = await fixture({ rol });

      const response = await agent
        .patch(url)
        .set('Origin', origin)
        .send({ activo: false });

      expect(response.status).toBe(403);
      expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
    },
  );

  it('rechaza el cambio de estado sin sesion', async () => {
    const { agent, cuentaStorage } = await fixture({ login: false });

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send({ activo: false });

    expect(response.status).toBe(401);
    expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
  });

  it('rechaza peticiones de otro origen', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch(url)
      .set('Origin', 'https://ajeno.example')
      .send({ activo: false });

    expect(response.status).toBe(403);
    expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
  });

  it('rechaza identificadores invalidos', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch('/api/admin/cuentas/no-es-uuid/estado')
      .set('Origin', origin)
      .send({ activo: false });

    expect(response.status).toBe(400);
    expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
  });

  it.each([
    {},
    [],
    { activo: 'false' },
    { activo: null },
    { activo: 0 },
    { activo: 1 },
    { activo: false, rol: 'ADMINISTRADOR' },
    { activo: true, email: 'otro@example.com' },
  ])('rechaza cuerpos invalidos: %j', async body => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send(body);

    expect(response.status).toBe(400);
    expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
  });

  it('devuelve 404 para cuentas inexistentes', async () => {
    const { agent, cuentaStorage } = await fixture();

    cuentaStorage.setActivo.mockResolvedValue(null);

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send({ activo: false });

    expect(response.status).toBe(404);
  });

  it('rechaza formatos distintos de JSON', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .type('text')
      .send('activo=false');

    expect(response.status).toBe(415);
    expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
  });
});


describe('SCRUM-140: gestion de roles administrativos', () => {
  const cuentaId = '44444444-4444-4444-8444-444444444444';
  const url = '/api/admin/cuentas/' + cuentaId + '/rol';
  const origin = 'http://localhost:5173';

  it.each(['ADMINISTRADOR', 'USUARIO'])(
    'permite cambiar el rol a %s',
    async rol => {
      const { agent, cuentaStorage } = await fixture();

      cuentaStorage.setRol.mockResolvedValue({
        id: cuentaId,
        email: 'usuario@example.com',
        rol,
        activo: true,
      });

      const response = await agent
        .patch(url)
        .set('Origin', origin)
        .send({ rol });

      expect(response.status).toBe(200);
      expect(response.body.rol).toBe(rol);
      expect(response.body).not.toHaveProperty('password_hash');
      expect(cuentaStorage.setRol)
        .toHaveBeenCalledWith(cuentaId, rol, USER_ID);
    },
  );

  it('rechaza conceder el rol Conserje desde US-024', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send({ rol: 'CONSERJE' });

    expect(response.status).toBe(400);
    expect(response.body.message).toMatch(/asignaciones/i);
    expect(cuentaStorage.setRol).not.toHaveBeenCalled();
  });

  it.each(['INVALIDO', 'administrador', '', 'SUPERADMIN'])(
    'rechaza el rol invalido %s',
    async rol => {
      const { agent, cuentaStorage } = await fixture();

      const response = await agent
        .patch(url)
        .set('Origin', origin)
        .send({ rol });

      expect(response.status).toBe(400);
      expect(cuentaStorage.setRol).not.toHaveBeenCalled();
    },
  );

  it.each(['USUARIO', 'CONSERJE'])(
    'rechaza modificar roles al actor %s',
    async rol => {
      const { agent, cuentaStorage } = await fixture({ rol });

      const response = await agent
        .patch(url)
        .set('Origin', origin)
        .send({ rol: 'ADMINISTRADOR' });

      expect(response.status).toBe(403);
      expect(cuentaStorage.setRol).not.toHaveBeenCalled();
    },
  );

  it('rechaza cambios de rol sin sesion', async () => {
    const { agent, cuentaStorage } = await fixture({ login: false });

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send({ rol: 'ADMINISTRADOR' });

    expect(response.status).toBe(401);
    expect(cuentaStorage.setRol).not.toHaveBeenCalled();
  });

  it('rechaza cambios de rol desde otro origen', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch(url)
      .set('Origin', 'https://ajeno.example')
      .send({ rol: 'ADMINISTRADOR' });

    expect(response.status).toBe(403);
    expect(cuentaStorage.setRol).not.toHaveBeenCalled();
  });

  it('rechaza identificadores invalidos', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch('/api/admin/cuentas/no-es-uuid/rol')
      .set('Origin', origin)
      .send({ rol: 'ADMINISTRADOR' });

    expect(response.status).toBe(400);
    expect(cuentaStorage.setRol).not.toHaveBeenCalled();
  });

  it.each([
    {},
    [],
    { rol: null },
    { rol: 123 },
    { rol: true },
    { rol: ['ADMINISTRADOR'] },
    { rol: 'ADMINISTRADOR', activo: true },
    { rol: 'USUARIO', facultadId: cuentaId },
  ])('rechaza cuerpos invalidos: %j', async body => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send(body);

    expect(response.status).toBe(400);
    expect(cuentaStorage.setRol).not.toHaveBeenCalled();
  });

  it('devuelve 404 para cuentas inexistentes', async () => {
    const { agent, cuentaStorage } = await fixture();

    cuentaStorage.setRol.mockResolvedValue(null);

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send({ rol: 'ADMINISTRADOR' });

    expect(response.status).toBe(404);
  });

  it('protege al ultimo administrador activo', async () => {
    const { agent, cuentaStorage } = await fixture();

    cuentaStorage.setRol.mockRejectedValue(
      Object.assign(new Error('Ultimo administrador'), {
        code: 'ULTIMO_ADMINISTRADOR',
      }),
    );

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .send({ rol: 'USUARIO' });

    expect(response.status).toBe(409);
    expect(response.body.message).toMatch(/administrador activo/i);
    expect(cuentaStorage.setRol)
      .toHaveBeenCalledWith(cuentaId, 'USUARIO', USER_ID);
  });

  it.each(['ADMINISTRADOR', 'USUARIO'])(
    'impide cambiar un Conserje a %s desde US-024',
    async rol => {
      const { agent, cuentaStorage } = await fixture();

      cuentaStorage.setRol.mockRejectedValue(
        Object.assign(new Error('Rol Conserje restringido'), {
          code: 'ROL_CONSERJE_RESTRINGIDO',
        }),
      );

      const response = await agent
        .patch(url)
        .set('Origin', origin)
        .send({ rol });

      expect(response.status).toBe(409);
      expect(response.body.message).toMatch(/Conserje/i);
    },
  );

  it('rechaza formatos distintos de JSON', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch(url)
      .set('Origin', origin)
      .type('text')
      .send('rol=ADMINISTRADOR');

    expect(response.status).toBe(415);
    expect(cuentaStorage.setRol).not.toHaveBeenCalled();
  });

  it('impide la autodesactivacion con UUID en mayusculas', async () => {
    const { agent, cuentaStorage } = await fixture();

    const response = await agent
      .patch('/api/admin/cuentas/' + USER_ID.toUpperCase() + '/estado')
      .set('Origin', origin)
      .send({ activo: false });

    expect(response.status).toBe(403);
    expect(cuentaStorage.setActivo).not.toHaveBeenCalled();
  });
});


describe('SCRUM-140: actualizacion inmediata de permisos', () => {
  it('aplica la concesion del rol Administrador sin iniciar otra sesion', async () => {
    const { agent, user } = await fixture({ rol: 'USUARIO' });

    const antes = await agent.get('/api/admin/cuentas');
    expect(antes.status).toBe(403);

    // Simular el cambio persistido en la base de datos.
    user.rol = 'ADMINISTRADOR';

    const despues = await agent.get('/api/admin/cuentas');
    expect(despues.status).toBe(200);
  });

  it('aplica la revocacion del rol Administrador inmediatamente', async () => {
    const { agent, user, cuentaStorage } = await fixture();

    const antes = await agent.get('/api/admin/cuentas');
    expect(antes.status).toBe(200);

    user.rol = 'USUARIO';

    const despues = await agent.get('/api/admin/cuentas');
    expect(despues.status).toBe(403);

    const cambio = await agent
      .patch('/api/admin/cuentas/44444444-4444-4444-8444-444444444444/rol')
      .set('Origin', 'http://localhost:5173')
      .send({ rol: 'ADMINISTRADOR' });

    expect(cambio.status).toBe(403);
    expect(cuentaStorage.setRol).not.toHaveBeenCalled();
  });

  it('rechaza la siguiente peticion de una cuenta desactivada', async () => {
    const { agent, user } = await fixture();

    const antes = await agent.get('/api/admin/cuentas');
    expect(antes.status).toBe(200);

    user.activo = false;

    const despues = await agent.get('/api/admin/cuentas');
    expect(despues.status).toBe(401);

    // Reactivar la cuenta no debe recuperar la sesion destruida.
    user.activo = true;

    const reactivada = await agent.get('/api/admin/cuentas');
    expect(reactivada.status).toBe(401);
  });

  it('impide iniciar sesion con una cuenta desactivada', async () => {
    const { agent, user } = await fixture({ login: false });

    user.activo = false;

    const response = await agent
      .post('/api/auth/login')
      .send({
        email: user.email,
        password: 'Prueba1234',
      });

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ACCOUNT_DEACTIVATED');

    const acceso = await agent.get('/api/admin/cuentas');
    expect(acceso.status).toBe(401);
  });
});
