import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { createUserRepository } from '../src/repositories/users.js';
import { createSolicitudRepository, MOTIVO_HALLAZGO_ENTREGADO } from '../src/repositories/solicitudes.js';
import { createDecisionMail } from '../src/services/decisionMail.js';
import { createSessionMiddleware } from '../src/security/sessions.js';
import { hashPassword } from '../src/security/passwords.js';

// SCRUM-145 / US-011: revisión de solicitudes con PostgreSQL real. Datos ficticios (R-03).
test('SCRUM-145: revisión de solicitudes por Conserjería con PostgreSQL real', async t => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Configura TEST_DATABASE_URL.');
  assert.notEqual(url, process.env.DATABASE_URL);

  // Esquema independiente para no modificar datos reales.
  const schema = `revision_solicitudes_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({ connectionString: url });
  const pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` });

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    for (const name of [
      '001-usuarios.sql',
      '002-sesiones.sql',
      '003-perfil.sql',
      '007-hallazgos.sql',
      '008-historial-hallazgos.sql',
      '011-solicitudes-recuperacion.sql',
      '012-decisiones-solicitudes.sql',
      '013-revision-solicitudes.sql',
      '014-historial-recuperacion.sql',
    ]) {
      await pool.query(await readFile(new URL(`../db/migrations/${name}`, import.meta.url), 'utf8'));
    }
    // La migración es idempotente: aplicarla dos veces no falla.
    await pool.query(await readFile(new URL('../db/migrations/013-revision-solicitudes.sql', import.meta.url), 'utf8'));

    const id = () => randomUUID();
    const ids = {
      persona: id(), segunda: id(), conserjeA: id(), conserjeB: id(), sinFacultad: id(), admin: id(),
      facultadA: id(), facultadB: id(), categoria: id(),
      hallazgoA: id(), hallazgoA2: id(), hallazgoB: id(),
      s1: id(), s2: id(), s3: id(), s4: id(),
    };

    const password = await hashPassword('Prueba1234');
    for (const [userId, name, rol] of [
      [ids.persona, 'persona', 'USUARIO'],
      [ids.segunda, 'segunda', 'USUARIO'],
      [ids.conserjeA, 'conserje-a', 'CONSERJE'],
      [ids.conserjeB, 'conserje-b', 'CONSERJE'],
      [ids.sinFacultad, 'sin-facultad', 'CONSERJE'],
      [ids.admin, 'admin', 'ADMINISTRADOR'],
    ]) {
      await pool.query(
        `INSERT INTO usuarios (id, email, password_hash, nombre, apellidos, telefono, rol)
         VALUES ($1, $2, $3, $4, 'Prueba', '600000000', $5)`,
        [userId, `${name}@example.com`, password, `Nombre ${name}`, rol],
      );
    }

    await pool.query(
      'INSERT INTO facultades (id, nombre) VALUES ($1, $2), ($3, $4)',
      [ids.facultadA, 'Facultad Ficticia A', ids.facultadB, 'Facultad Ficticia B'],
    );
    await pool.query('INSERT INTO categorias (id, nombre) VALUES ($1, $2)', [ids.categoria, 'Categoría ficticia']);
    await pool.query(
      'INSERT INTO asignaciones_conserje (usuario_id, facultad_id) VALUES ($1, $2), ($3, $4)',
      [ids.conserjeA, ids.facultadA, ids.conserjeB, ids.facultadB],
    );

    for (const [hallazgoId, facultadId, descripcion] of [
      [ids.hallazgoA, ids.facultadA, 'Mochila azul ficticia'],
      [ids.hallazgoA2, ids.facultadA, 'Paraguas ficticio'],
      [ids.hallazgoB, ids.facultadB, 'Llaves ficticias'],
    ]) {
      await pool.query(
        `INSERT INTO hallazgos (id, autor_id, facultad_id, categoria_id, descripcion, fecha_hallazgo,
                                latitud, longitud, punto_entrega)
         VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 39.47, -6.34, 'Conserjería')`,
        [hallazgoId, ids.conserjeA, facultadId, ids.categoria, descripcion],
      );
      await pool.query(
        'INSERT INTO hallazgo_rasgos_privados (hallazgo_id, rasgos) VALUES ($1, $2)',
        [hallazgoId, `Rasgo privado de ${descripcion}`],
      );
    }

    for (const [solicitudId, solicitante, hallazgoId, minutos] of [
      [ids.s1, ids.persona, ids.hallazgoA, 30],
      [ids.s2, ids.segunda, ids.hallazgoA, 20],
      [ids.s3, ids.persona, ids.hallazgoB, 10],
      [ids.s4, ids.segunda, ids.hallazgoA2, 5],
    ]) {
      await pool.query(
        `INSERT INTO solicitudes_recuperacion (id, hallazgo_id, solicitante_id, justificacion, created_at)
         VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP - make_interval(mins => $5))`,
        [solicitudId, hallazgoId, solicitante, `Justificación privada ${solicitudId}`, minutos],
      );
    }

    const users = createUserRepository(pool);
    const correos = [];
    const erroresCorreo = [];
    const app = createApp({
      users,
      solicitudStorage: createSolicitudRepository(pool, {
        sendDecisionNotice: createDecisionMail({
          users,
          sendMail: async correo => correos.push(correo),
          logError: () => erroresCorreo.push('Error al enviar el aviso'),
        }),
      }),
      sessionMiddleware: createSessionMiddleware(pool, 'secreto-ficticio-revision-mas-de-32-caracteres'),
    });

    async function login(name) {
      const agent = request.agent(app);
      const response = await agent.post('/api/auth/login')
        .send({ email: `${name}@example.com`, password: 'Prueba1234' });
      assert.equal(response.status, 200);
      return agent;
    }

    const BASE = '/api/conserjeria/solicitudes';
    const post = (agent, path, body) => {
      const req = agent.post(`${BASE}${path}`).set('Origin', 'http://localhost:5173');
      return body === undefined ? req : req.send(body);
    };
    const solicitud = async solicitudId => (await pool.query(
      `SELECT estado, motivo_rechazo, instrucciones_recogida, decidida_en
         FROM solicitudes_recuperacion WHERE id = $1`, [solicitudId])).rows[0];
    const decisiones = async solicitudId => (await pool.query(
      `SELECT conserje_id, estado_anterior, estado_nuevo, motivo, created_at
         FROM solicitud_decisiones WHERE solicitud_id = $1`, [solicitudId])).rows;
    const notificaciones = async solicitudId => (await pool.query(
      `SELECT usuario_id, tipo, mensaje, detalle, leida
         FROM notificaciones WHERE solicitud_id = $1`, [solicitudId])).rows;

    const conserjeA = await login('conserje-a');
    const conserjeB = await login('conserje-b');
    const sinFacultad = await login('sin-facultad');
    const persona = await login('persona');
    const administrador = await login('admin');

    await t.test('AC-01/AC-02: el Conserje solo ve las Pendiente de su facultad', async () => {
      const response = await conserjeA.get(BASE);

      assert.equal(response.status, 200);
      assert.deepEqual(response.body.solicitudes.map(s => s.id), [ids.s1, ids.s2, ids.s4]);
      const [primera] = response.body.solicitudes;
      assert.equal(primera.estado, 'Pendiente');
      assert.equal(primera.justificacion, `Justificación privada ${ids.s1}`);
      assert.equal(primera.hallazgoDescripcion, 'Mochila azul ficticia');
      assert.equal(primera.facultad, 'Facultad Ficticia A');
      assert.equal(primera.solicitanteNombre, 'Nombre persona');
      // El listado no incluye datos de contacto ni los rasgos privados.
      assert.equal(primera.rasgosPrivados, undefined);
      assert.equal(primera.email, undefined);
      assert.equal(primera.telefono, undefined);

      const otra = await conserjeB.get(BASE);
      assert.deepEqual(otra.body.solicitudes.map(s => s.id), [ids.s3]);
    });

    await t.test('AC-02: el detalle incluye los rasgos privados para comparar', async () => {
      const response = await conserjeA.get(`${BASE}/${ids.s1}`);

      assert.equal(response.status, 200);
      assert.equal(response.body.solicitud.rasgosPrivados, 'Rasgo privado de Mochila azul ficticia');
      assert.equal(response.body.solicitud.justificacion, `Justificación privada ${ids.s1}`);
    });

    await t.test('AC-09: otra facultad o una solicitud inexistente devuelve 404', async () => {
      for (const solicitudId of [ids.s3, randomUUID()]) {
        assert.equal((await conserjeA.get(`${BASE}/${solicitudId}`)).status, 404);
      }
      const decision = await post(conserjeB, `/${ids.s1}/rechazo`, { motivo: 'No es de mi facultad' });
      assert.equal(decision.status, 404);
      assert.equal((await solicitud(ids.s1)).estado, 'Pendiente');
      assert.equal((await decisiones(ids.s1)).length, 0);
    });

    await t.test('AC-09: Usuarios, Administradores y Conserjes sin facultad no acceden', async () => {
      for (const [agent, status] of [[persona, 403], [administrador, 403], [sinFacultad, 403]]) {
        assert.equal((await agent.get(BASE)).status, status);
        assert.equal((await agent.get(`${BASE}/${ids.s1}`)).status, status);
        assert.equal((await post(agent, `/${ids.s1}/rechazo`, { motivo: 'Intento' })).status, status);
      }
      const sinAsignar = await sinFacultad.get(BASE);
      assert.equal(sinAsignar.body.message, 'No tienes ninguna facultad asignada.');
      assert.equal((await request(app).get(BASE)).status, 401);
      assert.equal((await solicitud(ids.s1)).estado, 'Pendiente');
    });

    await t.test('AC-10: datos inválidos no modifican nada', async () => {
      const response = await post(conserjeA, `/${ids.s1}/rechazo`, { motivo: '   ' });

      assert.equal(response.status, 400);
      assert.equal((await solicitud(ids.s1)).estado, 'Pendiente');
      assert.equal((await decisiones(ids.s1)).length, 0);
      assert.equal((await notificaciones(ids.s1)).length, 0);
    });

    await t.test('AC-03/AC-04/AC-07/AC-08: validar registra decisión, aviso y trazabilidad', async () => {
      const usuarioAntes = (await pool.query('SELECT * FROM usuarios WHERE id = $1', [ids.persona])).rows[0];
      const rasgosAntes = (await pool.query('SELECT rasgos FROM hallazgo_rasgos_privados WHERE hallazgo_id = $1', [ids.hallazgoA])).rows[0];

      const response = await post(conserjeA, `/${ids.s1}/validacion`, {
        instruccionesRecogida: 'Recoger en Conserjería de 9:00 a 14:00 con el DNI.',
      });

      assert.equal(response.status, 200);
      assert.equal(response.body.solicitud.estado, 'Validada');

      const guardada = await solicitud(ids.s1);
      assert.equal(guardada.estado, 'Validada');
      assert.equal(guardada.instrucciones_recogida, 'Recoger en Conserjería de 9:00 a 14:00 con el DNI.');
      assert.equal(guardada.motivo_rechazo, null);
      assert.ok(guardada.decidida_en);

      const [traza] = await decisiones(ids.s1);
      assert.equal(traza.conserje_id, ids.conserjeA);
      assert.equal(traza.estado_anterior, 'Pendiente');
      assert.equal(traza.estado_nuevo, 'Validada');
      assert.ok(traza.created_at);

      const [aviso] = await notificaciones(ids.s1);
      assert.equal(aviso.usuario_id, ids.persona);
      assert.equal(aviso.tipo, 'SOLICITUD_VALIDADA');
      assert.equal(aviso.detalle, 'Recoger en Conserjería de 9:00 a 14:00 con el DNI.');
      assert.equal(aviso.leida, false);
      assert.equal(correos.length, 1);
      assert.equal(correos[0].email, 'persona@example.com');
      assert.ok(correos[0].text.includes(ids.s1));
      assert.ok(correos[0].text.includes('Resultado: Validada'));
      assert.ok(correos[0].text.includes('Fecha de la decisión:'));
      assert.ok(correos[0].text.includes(guardada.instrucciones_recogida));
      assert.ok(!correos[0].text.includes('Justificación privada'));

      // AC-03: no cambian los datos del Usuario ni los rasgos privados; el hallazgo sigue Activo.
      const usuarioDespues = (await pool.query('SELECT * FROM usuarios WHERE id = $1', [ids.persona])).rows[0];
      assert.deepEqual(usuarioDespues, usuarioAntes);
      const rasgosDespues = (await pool.query('SELECT rasgos FROM hallazgo_rasgos_privados WHERE hallazgo_id = $1', [ids.hallazgoA])).rows[0];
      assert.deepEqual(rasgosDespues, rasgosAntes);
      const hallazgo = (await pool.query('SELECT estado FROM hallazgos WHERE id = $1', [ids.hallazgoA])).rows[0];
      assert.equal(hallazgo.estado, 'Activo');

      // US-019: el Usuario ve las instrucciones en su solicitud.
      const propia = await persona.get(`/api/solicitudes/${ids.s1}`);
      assert.equal(propia.body.solicitud.instruccionesRecogida, 'Recoger en Conserjería de 9:00 a 14:00 con el DNI.');
    });

    await t.test('AC-06: no se permite una segunda decisión', async () => {
      const rechazo = await post(conserjeA, `/${ids.s1}/rechazo`, { motivo: 'Cambio de opinión' });
      const validacion = await post(conserjeA, `/${ids.s1}/validacion`, { instruccionesRecogida: 'Otra vez' });

      assert.equal(rechazo.status, 409);
      assert.equal(validacion.status, 409);
      assert.equal((await solicitud(ids.s1)).estado, 'Validada');
      assert.equal((await decisiones(ids.s1)).length, 1);
      assert.equal((await notificaciones(ids.s1)).length, 1);
      assert.equal(correos.filter(correo => correo.text.includes(ids.s1)).length, 1);

      // Ni siquiera directamente en la base de datos se puede registrar otra decisión.
      await assert.rejects(pool.query(
        `INSERT INTO solicitud_decisiones (id, solicitud_id, conserje_id, estado_anterior, estado_nuevo)
         VALUES ($1, $2, $3, 'Validada', 'Pendiente')`,
        [randomUUID(), ids.s1, ids.conserjeA],
      ));
    });

    await t.test('no se valida una segunda solicitud del mismo hallazgo', async () => {
      const response = await post(conserjeA, `/${ids.s2}/validacion`, { instruccionesRecogida: 'Conserjería' });

      assert.equal(response.status, 409);
      assert.equal(response.body.message, 'Ya hay otra solicitud validada para este hallazgo.');
      assert.equal((await solicitud(ids.s2)).estado, 'Pendiente');
    });

    await t.test('lista las validadas pendientes de entrega', async () => {
      const response = await conserjeA.get(`${BASE}?estado=Validada`);

      assert.equal(response.status, 200);
      assert.deepEqual(response.body.solicitudes.map(s => s.id), [ids.s1]);
      assert.ok(response.body.solicitudes[0].decididaEn);
    });

    await t.test('AC-05/AC-07: rechazar guarda el motivo y avisa al Usuario', async () => {
      const response = await post(conserjeB, `/${ids.s3}/rechazo`, { motivo: 'Las llaves descritas no coinciden.' });

      assert.equal(response.status, 200);
      assert.equal(response.body.solicitud.estado, 'Rechazada');
      assert.equal((await solicitud(ids.s3)).motivo_rechazo, 'Las llaves descritas no coinciden.');

      const [traza] = await decisiones(ids.s3);
      assert.equal(traza.conserje_id, ids.conserjeB);
      assert.equal(traza.estado_nuevo, 'Rechazada');
      assert.equal(traza.motivo, 'Las llaves descritas no coinciden.');

      const [aviso] = await notificaciones(ids.s3);
      assert.equal(aviso.usuario_id, ids.persona);
      assert.equal(aviso.tipo, 'SOLICITUD_RECHAZADA');
      const [correoRechazo] = correos.filter(correo => correo.text.includes(ids.s3));
      assert.equal(correoRechazo.email, 'persona@example.com');
      assert.ok(correoRechazo.text.includes('Resultado: Rechazada'));
      assert.ok(correoRechazo.text.includes('Las llaves descritas no coinciden.'));
      assert.deepEqual(erroresCorreo, []);
      assert.equal(aviso.detalle, 'Las llaves descritas no coinciden.');

      const propia = await persona.get(`/api/solicitudes/${ids.s3}`);
      assert.equal(propia.body.solicitud.motivoRechazo, 'Las llaves descritas no coinciden.');
      assert.equal((await conserjeB.get(BASE)).body.solicitudes.length, 0);
    });

    await t.test('AC-04: la entrega solo se registra sobre una solicitud validada', async () => {
      assert.equal((await post(conserjeA, `/${ids.s2}/entrega`)).status, 409);
      assert.equal((await post(conserjeB, `/${ids.s1}/entrega`)).status, 404);
      assert.equal((await pool.query('SELECT estado FROM hallazgos WHERE id = $1', [ids.hallazgoA])).rows[0].estado, 'Activo');
    });

    await t.test('AC-04: al completar la entrega el hallazgo pasa a Devuelto', async () => {
      const response = await post(conserjeA, `/${ids.s1}/entrega`);

      assert.equal(response.status, 200);
      assert.deepEqual(response.body.entrega, {
        solicitudId: ids.s1,
        hallazgoId: ids.hallazgoA,
        hallazgoEstado: 'Devuelto',
        solicitudesRechazadas: 1,
      });

      assert.equal((await pool.query('SELECT estado FROM hallazgos WHERE id = $1', [ids.hallazgoA])).rows[0].estado, 'Devuelto');
      const { rows: historial } = await pool.query(
        'SELECT usuario_id, estado_anterior, estado_nuevo FROM hallazgo_historial_estados WHERE hallazgo_id = $1',
        [ids.hallazgoA],
      );
      assert.deepEqual(historial, [{ usuario_id: ids.conserjeA, estado_anterior: 'Activo', estado_nuevo: 'Devuelto' }]);

      // La otra solicitud Pendiente del mismo hallazgo se rechaza con motivo, traza y aviso.
      const otra = await solicitud(ids.s2);
      assert.equal(otra.estado, 'Rechazada');
      assert.equal(otra.motivo_rechazo, MOTIVO_HALLAZGO_ENTREGADO);
      assert.equal((await decisiones(ids.s2))[0].estado_nuevo, 'Rechazada');
      const [aviso] = await notificaciones(ids.s2);
      assert.equal(aviso.usuario_id, ids.segunda);
      assert.equal(aviso.tipo, 'SOLICITUD_RECHAZADA');
      const [correoAutomatico] = correos.filter(correo => correo.text.includes(ids.s2));
      assert.equal(correoAutomatico.email, 'segunda@example.com');
      assert.ok(correoAutomatico.text.includes(MOTIVO_HALLAZGO_ENTREGADO));

      assert.equal((await post(conserjeA, `/${ids.s1}/entrega`)).status, 409);
      assert.deepEqual((await conserjeA.get(`${BASE}?estado=Validada`)).body.solicitudes, []);
    });

    await t.test('AC-06: dos decisiones simultáneas solo registran una', async () => {
      const [validacion, rechazo] = await Promise.all([
        post(conserjeA, `/${ids.s4}/validacion`, { instruccionesRecogida: 'Conserjería' }),
        post(conserjeA, `/${ids.s4}/rechazo`, { motivo: 'No coincide' }),
      ]);

      assert.deepEqual([validacion.status, rechazo.status].sort(), [200, 409]);
      assert.equal((await decisiones(ids.s4)).length, 1);
      assert.equal((await notificaciones(ids.s4)).length, 1);
    });

    await t.test('AC-09: con la facultad desactivada el Conserje pierde el acceso', async () => {
      await pool.query('UPDATE facultades SET activo = FALSE WHERE id = $1', [ids.facultadA]);

      const response = await conserjeA.get(BASE);

      assert.equal(response.status, 403);
      assert.equal(response.body.message, 'No tienes ninguna facultad asignada.');
    });
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
