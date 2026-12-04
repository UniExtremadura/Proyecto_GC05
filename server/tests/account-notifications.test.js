import { EventEmitter, once } from 'node:events';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import request from 'supertest';
import session from 'express-session';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/security/passwords.js';
import { createAccountNotifications } from '../src/security/accountNotifications.js';
import { createCuentaService } from '../src/services/cuentas.js';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const PERSON = '22222222-2222-4222-8222-222222222222';
let hash;
beforeAll(async () => { hash = await hashPassword('Prueba1234'); });
afterEach(() => vi.useRealTimers());

function response() {
  const res = new EventEmitter();
  res.status = vi.fn(() => res);
  res.set = vi.fn(() => res);
  res.flushHeaders = vi.fn();
  res.write = vi.fn();
  res.end = vi.fn();
  return res;
}
const content = res => res.write.mock.calls.map(([value]) => value).join('');

it('notifica inmediatamente a todas las pestañas de la cuenta afectada, sin avisar a otras cuentas', () => {
  const hub = createAccountNotifications({ findById: async () => ({ activo: true }) });
  const first = response(), second = response(), other = response();
  hub.watch({ user: { id: PERSON } }, first);
  hub.watch({ user: { id: PERSON.toUpperCase() } }, second);
  hub.watch({ user: { id: ADMIN } }, other);
  hub.deactivate(PERSON);
  expect(content(first)).toContain('event: account-deactivated');
  expect(content(second)).toContain('event: account-deactivated');
  expect(content(other)).not.toContain('event: account-deactivated');
  expect(first.end).toHaveBeenCalledOnce();
  expect(first.set).toHaveBeenCalledWith(expect.objectContaining({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }));
  other.emit('close');
});

it('una pestaña desconectada deja de recibir eventos', () => {
  const hub = createAccountNotifications({ findById: async () => ({ activo: true }) });
  const res = response();
  hub.watch({ user: { id: PERSON } }, res);
  res.emit('close');
  hub.deactivate(PERSON);
  expect(content(res)).not.toContain('event: account-deactivated');
});

it('revalida al suscribirse para cubrir la carrera con una desactivación', async () => {
  const hub = createAccountNotifications({ findById: async () => ({ activo: false }) });
  const res = response();
  hub.watch({ user: { id: PERSON } }, res);
  await Promise.resolve();
  expect(content(res)).toContain('event: account-deactivated');
  expect(res.end).toHaveBeenCalledOnce();
});

it('el latido detecta una desactivación externa y termina la suscripción', async () => {
  vi.useFakeTimers();
  const user = { activo: true };
  const hub = createAccountNotifications({ findById: async () => user });
  const res = response();
  hub.watch({ user: { id: PERSON } }, res);
  await Promise.resolve();
  user.activo = false;
  await vi.advanceTimersByTimeAsync(15000);
  expect(content(res)).toContain('event: account-deactivated');
  expect(vi.getTimerCount()).toBe(0);
});

it('un fallo temporal de base de datos no se anuncia como cuenta desactivada', async () => {
  const hub = createAccountNotifications({ findById: async () => { throw new Error('SQL privado'); } });
  const res = response();
  hub.watch({ user: { id: PERSON } }, res);
  await Promise.resolve();
  expect(content(res)).not.toContain('account-deactivated');
  expect(content(res)).not.toContain('SQL privado');
  expect(res.end).toHaveBeenCalledOnce();
});

it('no emite un aviso si la desactivación fue rechazada por el repositorio', async () => {
  const notify = vi.fn();
  const service = createCuentaService({ setActivo: async () => { throw Object.assign(new Error(), { code: 'ULTIMO_ADMINISTRADOR' }); } },
    { onDeactivated: notify });
  await expect(service.setActivo(ADMIN, PERSON, false)).rejects.toMatchObject({ status: 409 });
  expect(notify).not.toHaveBeenCalled();
});

it('reactivar una cuenta no emite avisos de desactivación', async () => {
  const notify = vi.fn();
  const service = createCuentaService({ setActivo: async () => ({ id: PERSON, activo: true }) }, { onDeactivated: notify });
  await service.setActivo(ADMIN, PERSON, true);
  expect(notify).not.toHaveBeenCalled();
});

async function fixture() {
  const people = [
    { id: ADMIN, email: 'admin@example.com', rol: 'ADMINISTRADOR', activo: true, password_hash: hash },
    { id: PERSON, email: 'persona@example.com', rol: 'USUARIO', activo: true, password_hash: hash },
  ];
  const users = {
    findByEmail: async email => people.find(person => person.email === email),
    findById: async id => people.find(person => person.id === id),
  };
  const storage = { setActivo: vi.fn(async (id, activo) => {
    const person = people.find(user => user.id === id);
    if (!person) return null;
    person.activo = activo;
    return { id: person.id, email: person.email, rol: person.rol, activo };
  }) };
  const app = createApp({ users, cuentaStorage: storage,
    sessionMiddleware: session({ secret: 'secreto-ficticio-notificaciones-mas-de-32', resave: false, saveUninitialized: false }) });
  return { app, storage };
}

it('el canal HTTP exige sesión y no acepta un id de otra cuenta desde el cliente', async () => {
  const { app } = await fixture();
  const result = await request(app).get(`/api/auth/notifications?userId=${PERSON}`);
  expect(result.status).toBe(401);
});

it('desactivar desde la API administrativa envía el aviso por una conexión HTTP ya abierta', async () => {
  const { app } = await fixture();
  const login = await request(app).post('/api/auth/login').send({ email: 'persona@example.com', password: 'Prueba1234' });
  const admin = request.agent(app);
  await admin.post('/api/auth/login').send({ email: 'admin@example.com', password: 'Prueba1234' });
  const cookie = login.headers['set-cookie'].map(value => value.split(';')[0]).join('; ');
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const stream = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/notifications`, {
      headers: { Cookie: cookie }, signal: controller.signal,
    });
    expect(stream.status).toBe(200);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    let text = decoder.decode((await reader.read()).value);
    const result = await admin.patch(`/api/admin/cuentas/${PERSON}/estado`)
      .set('Origin', 'http://localhost:5173').send({ activo: false });
    expect(result.status).toBe(200);
    while (!text.includes('event: account-deactivated')) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    expect(text).toContain('event: account-deactivated');
    expect(text).not.toContain('persona@example.com');
    expect((await request(app).post('/api/auth/login').send({ email: 'persona@example.com', password: 'Prueba1234' })).body.code)
      .toBe('ACCOUNT_DEACTIVATED');
  } finally {
    clearTimeout(timeout);
    controller.abort();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
