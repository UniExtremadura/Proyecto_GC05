import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { createUserRepository } from '../src/repositories/users.js';
import { createCatalogoRepository } from '../src/repositories/catalogos.js';
import { createCuentaRepository } from '../src/repositories/cuentas.js';
import { createConserjeRepository } from '../src/repositories/conserjes.js';
import { createAuditoriaRepository } from '../src/repositories/auditoria.js';
import { createSessionMiddleware } from '../src/security/sessions.js';
import { hashPassword } from '../src/security/passwords.js';
import { listAuditoria } from '../../client/src/api/auditoria.js';

// SCRUM-154 / US-026: auditoría administrativa con PostgreSQL real. Datos ficticios (R-03).
test('SCRUM-154: registro y consulta de la auditoría administrativa con PostgreSQL real', async t => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Configura TEST_DATABASE_URL.');
  assert.notEqual(url, process.env.DATABASE_URL);

  const schema = `auditoria_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString: url });
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });
  const fetchOriginal = globalThis.fetch;

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    const migracion = name => readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8');
    for (const name of ['001-usuarios.sql', '002-sesiones.sql', '003-perfil.sql', '007-hallazgos.sql',
      '009-avisos.sql', '016-auditoria-administrativa.sql']) {
      await pool.query(await migracion(name));
    }
    // Idempotente: aplicarla otra vez no falla ni duplica triggers.
    await pool.query(await migracion('016-auditoria-administrativa.sql'));

    const ids = { admin: randomUUID(), admin2: randomUUID(), persona: randomUUID(), conserje: randomUUID() };
    const password = await hashPassword('Prueba1234');
    for (const [id, email, rol] of [
      [ids.admin, 'admin@example.com', 'ADMINISTRADOR'],
      [ids.admin2, 'segunda.admin@example.com', 'ADMINISTRADOR'],
      [ids.persona, 'persona@example.com', 'USUARIO'],
      [ids.conserje, 'conserje@example.com', 'USUARIO'],
    ]) {
      await pool.query(
        `INSERT INTO usuarios (id, email, password_hash, nombre, apellidos, rol)
         VALUES ($1, $2, $3, 'Nombre', 'Ficticio', $4)`,
        [id, email, password, rol],
      );
    }

    const app = createApp({
      users: createUserRepository(pool),
      catalogoStorage: createCatalogoRepository(pool),
      cuentaStorage: createCuentaRepository(pool),
      conserjeStorage: createConserjeRepository(pool),
      auditoriaStorage: createAuditoriaRepository(pool),
      sessionMiddleware: createSessionMiddleware(pool, 'secreto-ficticio-auditoria-mas-de-32-caracteres'),
    });

    async function login(email) {
      const agent = request.agent(app);
      const response = await agent.post('/api/auth/login').send({ email, password: 'Prueba1234' });
      assert.equal(response.status, 200);
      return agent;
    }
    const ORIGIN = 'http://localhost:5173';
    const enviar = (agent, method, path, body) => {
      const req = agent[method](path).set('Origin', ORIGIN);
      return body === undefined ? req : req.send(body);
    };
    const auditoria = (agent, query = {}) => agent.get('/api/admin/auditoria').query(query);
    const filas = async () => (await pool.query('SELECT COUNT(*)::integer AS n FROM auditoria_administrativa')).rows[0].n;

    const administrador = await login('admin@example.com');
    const persona = await login('persona@example.com');

    // Los datos sembrados directamente, sin actor administrativo, no se auditan.
    await pool.query("INSERT INTO facultades (id, nombre) VALUES ($1, 'Facultad sembrada')", [randomUUID()]);
    await pool.query("UPDATE usuarios SET nombre = 'Cambio de perfil' WHERE id = $1", [ids.persona]);
    assert.equal(await filas(), 0);

    let facultadId, categoriaId, centroId, facultad2Id;

    await t.test('AC-01/AC-02: registra los cambios de catálogos con su estado anterior y posterior', async () => {
      const facultad = await enviar(administrador, 'post', '/api/admin/catalogos/facultades', { nombre: 'Facultad Ficticia' });
      assert.equal(facultad.status, 201);
      facultadId = facultad.body.id;
      facultad2Id = (await enviar(administrador, 'post', '/api/admin/catalogos/facultades', { nombre: 'Facultad Ficticia Dos' })).body.id;
      categoriaId = (await enviar(administrador, 'post', '/api/admin/catalogos/categorias', { nombre: 'Categoría Ficticia' })).body.id;
      const centro = await enviar(administrador, 'post', '/api/admin/catalogos/centros', { nombre: 'Centro Ficticio', facultadId });
      assert.equal(centro.status, 201);
      centroId = centro.body.id;

      assert.equal((await enviar(administrador, 'put', `/api/admin/catalogos/facultades/${facultadId}`, { nombre: 'Facultad Renombrada' })).status, 200);
      assert.equal((await enviar(administrador, 'put', `/api/admin/catalogos/centros/${centroId}`, { nombre: 'Centro Ficticio', facultadId: facultad2Id })).status, 200);
      assert.equal((await enviar(administrador, 'patch', `/api/admin/catalogos/categorias/${categoriaId}/estado`, { activo: false })).status, 200);
      assert.equal((await enviar(administrador, 'patch', `/api/admin/catalogos/categorias/${categoriaId}/estado`, { activo: true })).status, 200);
      assert.equal((await enviar(administrador, 'patch', `/api/admin/catalogos/centros/${centroId}/estado`, { activo: false })).status, 200);

      const { body } = await auditoria(administrador, { limite: '100' });
      const de = (tipo, id) => body.registros.filter(r => r.elemento.tipo === tipo && r.elemento.id === id);

      const [creacion] = de('FACULTAD', facultadId).filter(r => r.operacion === 'CREACION');
      assert.deepEqual(creacion.actor, { id: ids.admin, email: 'admin@example.com' });
      assert.equal(creacion.anterior, null);
      assert.deepEqual(creacion.posterior, { nombre: 'Facultad Ficticia', activo: true });
      assert.match(creacion.fecha, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);

      const [edicion] = de('FACULTAD', facultadId).filter(r => r.operacion === 'EDICION');
      assert.deepEqual(edicion.anterior, { nombre: 'Facultad Ficticia' });
      assert.deepEqual(edicion.posterior, { nombre: 'Facultad Renombrada' });
      assert.equal(edicion.elemento.nombre, 'Facultad Renombrada');

      const [traslado] = de('CENTRO', centroId).filter(r => r.operacion === 'EDICION');
      assert.deepEqual(traslado.anterior, { nombre: 'Centro Ficticio', facultadId, facultadNombre: 'Facultad Renombrada' });
      assert.deepEqual(traslado.posterior, { nombre: 'Centro Ficticio', facultadId: facultad2Id, facultadNombre: 'Facultad Ficticia Dos' });

      assert.deepEqual(de('CATEGORIA', categoriaId).map(r => r.operacion), ['ACTIVACION', 'DESACTIVACION', 'CREACION']);
      assert.ok(de('CENTRO', centroId).some(r => r.operacion === 'DESACTIVACION'));
    });

    await t.test('AC-01: registra roles, estados de cuentas y asignaciones de Conserjes', async () => {
      assert.equal((await enviar(administrador, 'patch', `/api/admin/cuentas/${ids.persona}/rol`, { rol: 'ADMINISTRADOR' })).status, 200);
      assert.equal((await enviar(administrador, 'patch', `/api/admin/cuentas/${ids.persona}/rol`, { rol: 'USUARIO' })).status, 200);
      assert.equal((await enviar(administrador, 'patch', `/api/admin/cuentas/${ids.persona}/estado`, { activo: false })).status, 200);
      assert.equal((await enviar(administrador, 'patch', `/api/admin/cuentas/${ids.persona}/estado`, { activo: true })).status, 200);

      assert.equal((await enviar(administrador, 'put', `/api/admin/cuentas/${ids.conserje}/asignacion`, { facultadId })).status, 200);
      assert.equal((await enviar(administrador, 'put', `/api/admin/cuentas/${ids.conserje}/asignacion`, { facultadId: facultad2Id })).status, 200);
      assert.equal((await enviar(administrador, 'delete', `/api/admin/cuentas/${ids.conserje}/asignacion`)).status, 200);

      const cuenta = (await auditoria(administrador, { elemento: 'CUENTA', limite: '100' })).body.registros;
      const persona = cuenta.filter(r => r.elemento.id === ids.persona).map(r => [r.operacion, r.anterior, r.posterior]);
      assert.deepEqual(persona, [
        ['ACTIVACION', { activo: false }, { activo: true }],
        ['DESACTIVACION', { activo: true }, { activo: false }],
        ['CAMBIO_ROL', { rol: 'ADMINISTRADOR' }, { rol: 'USUARIO' }],
        ['CAMBIO_ROL', { rol: 'USUARIO' }, { rol: 'ADMINISTRADOR' }],
      ]);
      assert.ok(cuenta.every(r => r.elemento.nombre.endsWith('@example.com')));
      // Al asignar y revocar, el rol del Conserje también cambia y queda registrado.
      assert.deepEqual(
        cuenta.filter(r => r.elemento.id === ids.conserje).map(r => r.posterior.rol),
        ['USUARIO', 'CONSERJE'],
      );

      const asignaciones = (await auditoria(administrador, { elemento: 'ASIGNACION_CONSERJE' })).body.registros;
      assert.deepEqual(asignaciones.map(r => r.operacion), ['REVOCACION', 'EDICION', 'ASIGNACION']);
      const [revocacion, cambio, alta] = asignaciones;
      assert.deepEqual(alta.posterior, { conserjeId: ids.conserje, facultadId, facultadNombre: 'Facultad Renombrada' });
      assert.equal(cambio.anterior.facultadId, facultadId);
      assert.equal(cambio.posterior.facultadId, facultad2Id);
      assert.equal(revocacion.posterior, null);
      assert.equal(revocacion.elemento.nombre, 'conserje@example.com');
    });

    await t.test('AC-02/AC-06: nunca devuelve secretos ni datos privados', async () => {
      const { body } = await auditoria(administrador, { limite: '100' });
      const texto = JSON.stringify(body);
      assert.ok(!texto.includes('password'));
      assert.ok(!texto.includes('$argon2'));
      assert.ok(!texto.includes('Cambio de perfil'));
      assert.ok(!texto.includes('telefono'));
    });

    await t.test('AC-03: filtra por actor, operación, elemento y paginación con total', async () => {
      const todos = (await auditoria(administrador, { limite: '100' })).body;
      assert.equal(todos.total, todos.registros.length);

      // Orden estable: fecha descendente y, en empate, identificador descendente.
      // Se compara con PostgreSQL porque la fecha interna tiene microsegundos y la API, milisegundos.
      const { rows: esperado } = await pool.query(
        'SELECT id::text AS id FROM auditoria_administrativa ORDER BY fecha DESC, id DESC');
      assert.deepEqual(todos.registros.map(r => r.id), esperado.map(r => r.id));
      assert.ok(todos.registros.every((r, i, lista) => i === 0 || lista[i - 1].fecha >= r.fecha));

      const pagina1 = (await auditoria(administrador, { limite: '5', pagina: '1' })).body;
      const pagina2 = (await auditoria(administrador, { limite: '5', pagina: '2' })).body;
      assert.equal(pagina1.registros.length, 5);
      assert.equal(pagina1.total, todos.total);
      assert.deepEqual([...pagina1.registros, ...pagina2.registros].map(r => r.id),
        todos.registros.slice(0, 10).map(r => r.id));

      const porCorreo = (await auditoria(administrador, { actor: 'ADMIN@EXAMPLE' })).body;
      assert.equal(porCorreo.total, todos.total);
      assert.equal((await auditoria(administrador, { actor: ids.admin2 })).body.total, 0);
      // Los comodines de LIKE se buscan como texto literal.
      assert.equal((await auditoria(administrador, { actor: '%' })).body.total, 0);

      const roles = (await auditoria(administrador, { operacion: 'CAMBIO_ROL', elemento: 'CUENTA' })).body;
      assert.equal(roles.total, 4);
      assert.ok(roles.registros.every(r => r.operacion === 'CAMBIO_ROL'));

      const lejos = (await auditoria(administrador, { desde: '2020-01-01', hasta: '2020-01-31' })).body;
      assert.deepEqual(lejos, { registros: [], total: 0, pagina: 1, limite: 20 });
    });

    await t.test('AC-03: el rango de fechas usa días completos en hora peninsular', async () => {
      // Insertar está permitido (lo hacen los triggers); solo se bloquea modificar o borrar.
      const insertar = (fecha, nombre) => pool.query(
        `INSERT INTO auditoria_administrativa (fecha, actor_id, operacion, elemento_tipo, elemento_id, elemento_nombre)
         VALUES ($1, $2, 'EDICION', 'CATEGORIA', $3, $4)`,
        [fecha, ids.admin, randomUUID(), nombre],
      );
      await insertar('2025-07-14T21:30:00Z', 'verano-dentro'); // 23:30 del 14/07 en Madrid (UTC+2)
      await insertar('2025-07-14T22:30:00Z', 'verano-fuera'); // 00:30 del 15/07
      await insertar('2025-01-14T22:30:00Z', 'invierno-dentro'); // 23:30 del 14/01 (UTC+1)
      await insertar('2025-01-14T23:30:00Z', 'invierno-fuera'); // 00:30 del 15/01
      await insertar('2025-07-13T21:59:00Z', 'verano-antes'); // 23:59 del 13/07

      const nombres = async (desde, hasta) => (await auditoria(administrador, { desde, hasta })).body
        .registros.map(r => r.elemento.nombre);
      assert.deepEqual(await nombres('2025-07-14', '2025-07-14'), ['verano-dentro']);
      assert.deepEqual(await nombres('2025-01-14', '2025-01-14'), ['invierno-dentro']);
      assert.deepEqual(await nombres('2025-07-15', '2025-07-15'), ['verano-fuera']);
    });

    await t.test('el módulo de la pantalla (SCRUM-153) acepta la respuesta real', async () => {
      globalThis.fetch = async (ruta, opciones) => {
        assert.equal(opciones.method, 'GET');
        const res = await administrador.get(ruta);
        return new Response(JSON.stringify(res.body), { status: res.status, headers: { 'Content-Type': 'application/json' } });
      };

      const resultado = await listAuditoria({ elemento: 'ASIGNACION_CONSERJE', pagina: 1, limite: 20 });
      assert.equal(resultado.total, 3);
      assert.deepEqual(resultado.registros.map(r => r.operacion), ['REVOCACION', 'EDICION', 'ASIGNACION']);

      const conFechas = await listAuditoria({ desde: '2025-07-14', hasta: '2025-07-14', pagina: 1, limite: 20 });
      assert.equal(conFechas.total, 1);
    });

    await t.test('AC-04: los registros no se pueden modificar ni borrar', async () => {
      const antes = await filas();
      await assert.rejects(pool.query("UPDATE auditoria_administrativa SET operacion = 'CREACION'"), /solo lectura/);
      await assert.rejects(pool.query('DELETE FROM auditoria_administrativa'), /solo lectura/);
      await assert.rejects(pool.query('TRUNCATE auditoria_administrativa'), /solo lectura/);
      assert.equal(await filas(), antes);
    });

    await t.test('una operación fallida no deja registro', async () => {
      const antes = await filas();
      // Nombre duplicado: el cambio se deshace y su auditoría también.
      const duplicada = await enviar(administrador, 'post', '/api/admin/catalogos/facultades', { nombre: 'Facultad Ficticia Dos' });
      assert.equal(duplicada.status, 409);
      assert.equal(await filas(), antes);
    });

    await t.test('AC-05: Usuarios y Conserjes no pueden consultar la auditoría', async () => {
      // Al desactivar la cuenta antes se cerraron sus sesiones: se inicia sesión de nuevo.
      const usuario = await login('persona@example.com');
      assert.equal((await auditoria(usuario)).status, 403);
      await enviar(administrador, 'put', `/api/admin/cuentas/${ids.conserje}/asignacion`, { facultadId: facultad2Id });
      const conserje = await login('conserje@example.com');
      const response = await auditoria(conserje);
      assert.equal(response.status, 403);
      assert.equal(response.body.registros, undefined);
      assert.equal((await auditoria(request(app))).status, 401);
    });

    await t.test('los registros siguen disponibles tras desactivar al actor y los elementos', async () => {
      const segunda = await login('segunda.admin@example.com');
      const antes = (await auditoria(segunda, { actor: 'admin@example.com' })).body.total;

      assert.equal((await enviar(segunda, 'patch', `/api/admin/cuentas/${ids.admin}/estado`, { activo: false })).status, 200);
      assert.equal((await enviar(segunda, 'patch', `/api/admin/catalogos/facultades/${facultadId}/estado`, { activo: false })).status, 200);

      const despues = await auditoria(segunda, { actor: ids.admin });
      assert.equal(despues.status, 200);
      assert.ok(despues.body.total > 0);
      const desactivacion = (await auditoria(segunda, { actor: 'segunda.admin', elemento: 'CUENTA' })).body.registros[0];
      assert.equal(desactivacion.operacion, 'DESACTIVACION');
      assert.equal(desactivacion.elemento.id, ids.admin);
      assert.ok((await auditoria(segunda, { actor: 'admin@example.com' })).body.total > antes);
    });
  } finally {
    globalThis.fetch = fetchOriginal;
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
