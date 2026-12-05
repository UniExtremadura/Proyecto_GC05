
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import request from 'supertest';

import { createApp } from '../src/app.js';
import { createUserRepository } from '../src/repositories/users.js';
import { createSolicitudRepository } from '../src/repositories/solicitudes.js';
import { createHistorialRepository } from '../src/repositories/historial.js';
import { createSessionMiddleware } from '../src/security/sessions.js';
import { hashPassword } from '../src/security/passwords.js';

// SCRUM-149 / US-021: historial de recuperacion
// con PostgreSQL real. Todos los datos son ficticios.

test('SCRUM-149: historial de recuperacion con PostgreSQL real', async t => {
  const url = process.env.TEST_DATABASE_URL;

  assert.ok(url, 'Configura TEST_DATABASE_URL.');
  assert.notEqual(url, process.env.DATABASE_URL);

  const schema =
    `historial_${randomUUID().replaceAll('-', '')}`;

  const admin = new pg.Pool({
    connectionString: url,
  });

  const pool = new pg.Pool({
    connectionString: url,
    options: `-c search_path=${schema}`,
  });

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
      await pool.query(await readFile(
        new URL(
          `../db/migrations/${name}`,
          import.meta.url,
        ),
        'utf8',
      ));
    }

    const ids = Object.fromEntries([
      'usuarioA',
      'usuarioB',
      'usuarioVacio',
      'conserjeA',
      'conserjeB',
      'conserjeSinFacultad',
      'administrador',
      'facultadA',
      'facultadB',
      'categoria',
      'hallazgoA',
      'hallazgoB',
      'hallazgoC',
    ].map(nombre => [nombre, randomUUID()]));

    const password = await hashPassword('Prueba1234');

    for (const [id, nombre, rol] of [
      [ids.usuarioA, 'usuarioa', 'USUARIO'],
      [ids.usuarioB, 'usuariob', 'USUARIO'],
      [ids.usuarioVacio, 'vacio', 'USUARIO'],
      [ids.conserjeA, 'conserjea', 'CONSERJE'],
      [ids.conserjeB, 'conserjeb', 'CONSERJE'],
      [
        ids.conserjeSinFacultad,
        'sin-facultad',
        'CONSERJE',
      ],
      [ids.administrador, 'admin', 'ADMINISTRADOR'],
    ]) {
      await pool.query(
        `INSERT INTO usuarios
           (id, email, password_hash,
            nombre, apellidos, rol)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          id,
          `${nombre}@example.com`,
          password,
          nombre,
          'Prueba',
          rol,
        ],
      );
    }

    for (const [id, nombre] of [
      [ids.facultadA, 'Facultad A'],
      [ids.facultadB, 'Facultad B'],
    ]) {
      await pool.query(
        'INSERT INTO facultades (id, nombre) VALUES ($1, $2)',
        [id, nombre],
      );
    }

    await pool.query(
      'INSERT INTO categorias (id, nombre) VALUES ($1, $2)',
      [ids.categoria, 'Categoria de prueba'],
    );

    for (const [usuario, facultad] of [
      [ids.conserjeA, ids.facultadA],
      [ids.conserjeB, ids.facultadB],
    ]) {
      await pool.query(
        `INSERT INTO asignaciones_conserje
           (usuario_id, facultad_id)
         VALUES ($1, $2)`,
        [usuario, facultad],
      );
    }

    for (const [id, autor, facultad, descripcion] of [
      [
        ids.hallazgoA,
        ids.conserjeA,
        ids.facultadA,
        'Mochila A',
      ],
      [
        ids.hallazgoB,
        ids.conserjeB,
        ids.facultadB,
        'Mochila B',
      ],
      [
        ids.hallazgoC,
        ids.conserjeA,
        ids.facultadA,
        'Cartera C',
      ],
    ]) {
      await pool.query(
        `INSERT INTO hallazgos
           (id, autor_id, facultad_id, categoria_id,
            descripcion, fecha_hallazgo,
            latitud, longitud)
         VALUES ($1, $2, $3, $4, $5,
                 CURRENT_DATE, 0, 0)`,
        [
          id,
          autor,
          facultad,
          ids.categoria,
          descripcion,
        ],
      );
    }

    const solicitudStorage =
      createSolicitudRepository(pool);

    const historialStorage =
      createHistorialRepository(pool);

    const app = createApp({
      users: createUserRepository(pool),
      solicitudStorage,
      historialStorage,
      sessionMiddleware: createSessionMiddleware(
        pool,
        'secreto-ficticio-historial-mas-de-32',
      ),
    });

    async function login(nombre) {
      const agent = request.agent(app);

      const response = await agent
        .post('/api/auth/login')
        .send({
          email: `${nombre}@example.com`,
          password: 'Prueba1234',
        });

      assert.equal(response.status, 200);

      return agent;
    }

    const usuarioA = await login('usuarioa');
    const usuarioB = await login('usuariob');
    const usuarioVacio = await login('vacio');
    const conserjeA = await login('conserjea');
    const conserjeB = await login('conserjeb');
    const sinFacultad = await login('sin-facultad');
    const administrador = await login('admin');

    const LISTA = '/api/solicitudes/historial';

    const rutaUsuario = id =>
      `/api/solicitudes/${id}/historial`;

    const rutaConserje = id =>
      `/api/conserjeria/solicitudes/${id}/historial`;

    const rutaAdmin = id =>
      `/api/admin/solicitudes/${id}/historial`;

    function post(agent, ruta, body) {
      const req = agent.post(ruta)
        .set('Origin', 'http://127.0.0.1')
        .set('Host', '127.0.0.1');

      return body === undefined ? req : req.send(body);
    }

    async function crear(agent, hallazgoId) {
      const response = await post(
        agent,
        `/api/hallazgos/${hallazgoId}/solicitudes`,
        {
          justificacion:
            'Justificacion privada de prueba.',
        },
      );

      assert.equal(response.status, 201);

      return response.body.solicitud.id;
    }

    async function contarConsultas() {
      const { rows } = await pool.query(
        'SELECT count(*)::int AS total FROM solicitud_consultas',
      );

      return rows[0].total;
    }

    async function eventos(agent, ruta) {
      const response = await agent.get(ruta);

      assert.equal(
        response.status,
        200,
        JSON.stringify(response.body),
      );

      return response.body.historial;
    }

    const solicitudA = await crear(
      usuarioA, ids.hallazgoA,
    );

    const solicitudB = await crear(
      usuarioB, ids.hallazgoB,
    );

    const solicitudC = await crear(
      usuarioA, ids.hallazgoC,
    );

    const solicitudCompetidora = await crear(
      usuarioB, ids.hallazgoA,
    );

    await t.test(
      'AC-01: recupera la creacion original',
      async () => {
        const historial = await eventos(
          usuarioA,
          rutaUsuario(solicitudA),
        );

        const creacion = historial.find(
          e => e.accion === 'CREACION',
        );

        assert.ok(creacion);
        assert.equal(creacion.estadoAnterior, null);
        assert.equal(creacion.estadoNuevo, 'Pendiente');
        assert.equal(creacion.actor.rol, 'USUARIO');
        assert.equal(
          creacion.actor.correo,
          'usuarioa@example.com',
        );
        assert.equal(creacion.entidad, 'SOLICITUD');
        assert.ok(creacion.fecha);
      },
    );

    await t.test(
      'AC-01: registra la consulta del propio historial',
      async () => {
        const antes = await contarConsultas();

        const historial = await eventos(
          usuarioA,
          rutaUsuario(solicitudA),
        );

        assert.equal(
          await contarConsultas(),
          antes + 1,
        );

        const consultas = historial.filter(
          e => e.accion === 'CONSULTA',
        );

        assert.ok(consultas.length > 0);

        assert.equal(
          consultas.at(-1).estadoAnterior,
          'Pendiente',
        );

        assert.equal(
          consultas.at(-1).estadoNuevo,
          'Pendiente',
        );
      },
    );

    await t.test(
      'AC-01: registra consultas de US-019',
      async () => {
        const antes = await contarConsultas();

        const detalle = await usuarioA.get(
          `/api/solicitudes/${solicitudA}`,
        );

        assert.equal(detalle.status, 200);

        const lista = await usuarioA.get(
          '/api/solicitudes/mias',
        );

        assert.equal(lista.status, 200);
        assert.equal(lista.body.solicitudes.length, 2);

        assert.equal(
          await contarConsultas(),
          antes + 3,
        );
      },
    );

    await t.test(
      'AC-01: registra consultas de Conserjeria',
      async () => {
        const antes = await contarConsultas();

        const detalle = await conserjeA.get(
          `/api/conserjeria/solicitudes/${solicitudA}`,
        );

        assert.equal(detalle.status, 200);

        const lista = await conserjeA.get(
          '/api/conserjeria/solicitudes',
        );

        assert.equal(lista.status, 200);
        assert.equal(lista.body.solicitudes.length, 3);

        assert.equal(
          await contarConsultas(),
          antes + 4,
        );
      },
    );

    await t.test(
      'AC-02: el Usuario solo lista solicitudes propias',
      async () => {
        const response = await usuarioA.get(LISTA);

        assert.equal(response.status, 200);

        assert.deepEqual(
          new Set(response.body.solicitudes.map(s => s.id)),
          new Set([solicitudA, solicitudC]),
        );
      },
    );

    await t.test(
      'AC-02: una solicitud ajena devuelve 404 sin registrar acceso',
      async () => {
        const antes = await contarConsultas();

        assert.equal(
          (await usuarioA.get(
            rutaUsuario(solicitudB),
          )).status,
          404,
        );

        assert.equal(await contarConsultas(), antes);
      },
    );

    await t.test(
      'AC-03: el Conserje solo lista su facultad',
      async () => {
        const response = await conserjeA.get(LISTA);

        assert.equal(response.status, 200);

        assert.deepEqual(
          new Set(response.body.solicitudes.map(s => s.id)),
          new Set([
            solicitudA,
            solicitudC,
            solicitudCompetidora,
          ]),
        );
      },
    );

    await t.test(
      'AC-03: otra facultad devuelve 404',
      async () => {
        const antes = await contarConsultas();

        assert.equal(
          (await conserjeA.get(
            rutaConserje(solicitudB),
          )).status,
          404,
        );

        assert.equal(
          (await conserjeB.get(
            rutaConserje(solicitudA),
          )).status,
          404,
        );

        assert.equal(await contarConsultas(), antes);
      },
    );

    await t.test(
      'AC-04: el Administrador consulta todas las facultades',
      async () => {
        const response = await administrador.get(LISTA);

        assert.equal(response.status, 200);
        assert.equal(
          response.body.solicitudes.length,
          4,
        );

        await eventos(
          administrador,
          rutaAdmin(solicitudA),
        );

        await eventos(
          administrador,
          rutaAdmin(solicitudB),
        );
      },
    );

    await t.test(
      'AC-07: el Conserje sin facultad no accede',
      async () => {
        const antes = await contarConsultas();

        assert.equal(
          (await sinFacultad.get(LISTA)).status,
          403,
        );

        assert.equal(
          (await sinFacultad.get(
            rutaConserje(solicitudA),
          )).status,
          403,
        );

        assert.equal(await contarConsultas(), antes);
      },
    );

    await t.test(
      'AC-07: sin sesion no registra consultas',
      async () => {
        const antes = await contarConsultas();

        assert.equal(
          (await request(app).get(LISTA)).status,
          401,
        );

        assert.equal(
          (await request(app).get(
            rutaUsuario(solicitudA),
          )).status,
          401,
        );

        assert.equal(await contarConsultas(), antes);
      },
    );

    await t.test(
      'una cuenta sin solicitudes no genera eventos',
      async () => {
        const antes = await contarConsultas();

        const response = await usuarioVacio.get(LISTA);

        assert.equal(response.status, 200);

        assert.deepEqual(response.body, {
          solicitudes: [],
        });

        assert.equal(await contarConsultas(), antes);
      },
    );

    await t.test(
      'la paginacion mantiene el ambito autorizado',
      async () => {
        const primera = await usuarioA.get(
          `${LISTA}?limit=1&offset=0`,
        );

        const segunda = await usuarioA.get(
          `${LISTA}?limit=1&offset=1`,
        );

        const tercera = await usuarioA.get(
          `${LISTA}?limit=1&offset=2`,
        );

        assert.equal(primera.status, 200);
        assert.equal(segunda.status, 200);
        assert.equal(tercera.status, 200);

        assert.equal(primera.body.solicitudes.length, 1);
        assert.equal(segunda.body.solicitudes.length, 1);

        assert.deepEqual(
          new Set([
            primera.body.solicitudes[0].id,
            segunda.body.solicitudes[0].id,
          ]),
          new Set([solicitudA, solicitudC]),
        );

        assert.deepEqual(
          tercera.body.solicitudes,
          [],
        );
      },
    );

    await t.test(
      'AC-05: conserva la decision de validacion',
      async () => {
        const response = await post(
          conserjeA,
          `/api/conserjeria/solicitudes/${solicitudA}/validacion`,
          {
            instruccionesRecogida:
              'Recoger en Conserjeria.',
          },
        );

        assert.equal(response.status, 200);

        const historial = await eventos(
          usuarioA,
          rutaUsuario(solicitudA),
        );

        const decisiones = historial.filter(
          e => e.accion === 'DECISION',
        );

        assert.equal(decisiones.length, 1);
        assert.equal(decisiones[0].estadoAnterior, 'Pendiente');
        assert.equal(decisiones[0].estadoNuevo, 'Validada');
        assert.equal(decisiones[0].actor.rol, 'CONSERJE');
        assert.equal(decisiones[0].motivo, null);
      },
    );

    await t.test(
      'AC-05: conserva el motivo del rechazo',
      async () => {
        const response = await post(
          conserjeA,
          `/api/conserjeria/solicitudes/${solicitudC}/rechazo`,
          {
            motivo: 'Los datos no coinciden.',
          },
        );

        assert.equal(response.status, 200);

        const historial = await eventos(
          usuarioA,
          rutaUsuario(solicitudC),
        );

        const decision = historial.find(
          e => e.accion === 'DECISION',
        );

        assert.ok(decision);

        assert.equal(decision.estadoAnterior, 'Pendiente');
        assert.equal(decision.estadoNuevo, 'Rechazada');
        assert.equal(decision.motivo, 'Los datos no coinciden.');
      },
    );

    await t.test(
      'registra la entrega vinculada a su solicitud',
      async () => {
        const response = await post(
          conserjeA,
          `/api/conserjeria/solicitudes/${solicitudA}/entrega`,
        );

        assert.equal(response.status, 200);

        const historial = await eventos(
          usuarioA,
          rutaUsuario(solicitudA),
        );

        const entregas = historial.filter(
          e => e.accion === 'ENTREGA',
        );

        assert.equal(entregas.length, 1);
        assert.equal(entregas[0].entidad, 'HALLAZGO');
        assert.equal(entregas[0].estadoAnterior, 'Activo');
        assert.equal(entregas[0].estadoNuevo, 'Devuelto');
        assert.equal(entregas[0].actor.rol, 'CONSERJE');

        const { rows } = await pool.query(
          `SELECT estado
             FROM solicitudes_recuperacion
            WHERE id = $1`,
          [solicitudA],
        );

        assert.equal(rows[0].estado, 'Validada');
      },
    );

    await t.test(
      'la solicitud competidora conserva su rechazo pero no la entrega',
      async () => {
        const historial = await eventos(
          usuarioB,
          rutaUsuario(solicitudCompetidora),
        );

        const decision = historial.find(
          e => e.accion === 'DECISION',
        );

        assert.ok(decision);
        assert.equal(decision.estadoNuevo, 'Rechazada');
        assert.ok(decision.motivo);

        assert.equal(
          historial.some(e => e.accion === 'ENTREGA'),
          false,
        );
      },
    );

    await t.test(
      'una entrega repetida no duplica el historial',
      async () => {
        const response = await post(
          conserjeA,
          `/api/conserjeria/solicitudes/${solicitudA}/entrega`,
        );

        assert.equal(response.status, 409);

        const { rows } = await pool.query(
          `SELECT count(*)::int AS total
             FROM solicitud_entregas
            WHERE solicitud_id = $1`,
          [solicitudA],
        );

        assert.equal(rows[0].total, 1);
      },
    );

    await t.test(
      'AC-05: los eventos se ordenan cronologicamente',
      async () => {
        const historial = await eventos(
          usuarioA,
          rutaUsuario(solicitudA),
        );

        const fechas = historial.map(
          e => new Date(e.fecha).getTime(),
        );

        assert.ok(fechas.every(Number.isFinite));

        assert.deepEqual(
          fechas,
          [...fechas].sort((a, b) => a - b),
        );

        const acciones = historial.map(e => e.accion);

        assert.equal(acciones[0], 'CREACION');

        assert.ok(
          acciones.indexOf('DECISION') <
          acciones.indexOf('ENTREGA'),
        );
      },
    );

    await t.test(
      'protege los correos y la informacion privada',
      async () => {
        for (const [agent, ruta, correo] of [
          [
            usuarioA,
            rutaUsuario(solicitudA),
            'usuarioa@example.com',
          ],
          [
            conserjeA,
            rutaConserje(solicitudA),
            'conserjea@example.com',
          ],
        ]) {
          const historial = await eventos(agent, ruta);

          for (const evento of historial) {
            assert.ok(
              evento.actor.correo === null ||
              evento.actor.correo === correo,
            );

            assert.equal(evento.justificacion, undefined);
            assert.equal(evento.rasgosPrivados, undefined);
            assert.equal(evento.actorId, undefined);
          }
        }

        const historialAdmin = await eventos(
          administrador,
          rutaAdmin(solicitudA),
        );

        const decision = historialAdmin.find(
          e => e.accion === 'DECISION',
        );

        assert.equal(
          decision.actor.correo,
          'conserjea@example.com',
        );

        assert.equal(
          JSON.stringify(historialAdmin).includes(
            'Justificacion privada de prueba.',
          ),
          false,
        );
      },
    );

    await t.test(
      'AC-06: no permite modificar ni eliminar el historial',
      async () => {
        const antes = await contarConsultas();

        for (const metodo of [
          'post', 'put', 'patch', 'delete',
        ]) {
          const response = await administrador[metodo](
            rutaAdmin(solicitudA),
          ).send({
            estadoNuevo: 'Pendiente',
          });

          assert.equal(response.status, 404);
        }

        assert.equal(await contarConsultas(), antes);

        const historial = await eventos(
          administrador,
          rutaAdmin(solicitudA),
        );

        assert.equal(
          historial.filter(
            e => e.accion === 'DECISION',
          ).length,
          1,
        );

        assert.equal(
          historial.filter(
            e => e.accion === 'ENTREGA',
          ).length,
          1,
        );
      },
    );



    await t.test(
      'las consultas simultaneas conservan todos los eventos',
      async () => {
        const antes = await contarConsultas();

        const respuestas = await Promise.all(
          Array.from({ length: 5 }, () =>
            usuarioA.get(rutaUsuario(solicitudA)),
          ),
        );

        for (const response of respuestas) {
          assert.equal(response.status, 200);
        }

        assert.equal(
          await contarConsultas(),
          antes + 5,
        );
      },
    );

    await t.test(
      'un fallo de persistencia impide devolver una consulta satisfactoria',
      async () => {
        const antes = await contarConsultas();

        await pool.query(`
          ALTER TABLE solicitud_consultas
          ADD CONSTRAINT fallo_consulta_prueba
          CHECK (FALSE) NOT VALID
        `);

        try {
          const response = await usuarioA.get(
            rutaUsuario(solicitudA),
          );

          assert.equal(response.status, 500);

          assert.equal(
            await contarConsultas(),
            antes,
          );
        } finally {
          await pool.query(`
            ALTER TABLE solicitud_consultas
            DROP CONSTRAINT fallo_consulta_prueba
          `);
        }

        await eventos(
          usuarioA,
          rutaUsuario(solicitudA),
        );
      },
    );

    await t.test(
      'un fallo al registrar la entrega revierte todos los cambios',
      async () => {
        const validacion = await post(
          conserjeB,
          `/api/conserjeria/solicitudes/${solicitudB}/validacion`,
          {
            instruccionesRecogida:
              'Recoger en Conserjeria B.',
          },
        );

        assert.equal(validacion.status, 200);

        await pool.query(`
          ALTER TABLE solicitud_entregas
          ADD CONSTRAINT fallo_entrega_prueba
          CHECK (FALSE) NOT VALID
        `);

        try {
          const response = await post(
            conserjeB,
            `/api/conserjeria/solicitudes/${solicitudB}/entrega`,
          );

          assert.equal(response.status, 500);

          const { rows: [hallazgo] } = await pool.query(
            'SELECT estado FROM hallazgos WHERE id = $1',
            [ids.hallazgoB],
          );

          assert.equal(hallazgo.estado, 'Activo');

          const { rows: [entregas] } = await pool.query(
            `SELECT count(*)::int AS total
               FROM solicitud_entregas
              WHERE solicitud_id = $1`,
            [solicitudB],
          );

          assert.equal(entregas.total, 0);

          const { rows: [historial] } = await pool.query(
            `SELECT count(*)::int AS total
               FROM hallazgo_historial_estados
              WHERE hallazgo_id = $1`,
            [ids.hallazgoB],
          );

          assert.equal(historial.total, 0);

          const { rows: [solicitud] } = await pool.query(
            `SELECT estado
               FROM solicitudes_recuperacion
              WHERE id = $1`,
            [solicitudB],
          );

          assert.equal(solicitud.estado, 'Validada');
        } finally {
          await pool.query(`
            ALTER TABLE solicitud_entregas
            DROP CONSTRAINT fallo_entrega_prueba
          `);
        }
      },
    );

    await t.test(
      'dos entregas simultaneas solo registran una entrega',
      async () => {
        const ruta =
          `/api/conserjeria/solicitudes/${solicitudB}/entrega`;

        const respuestas = await Promise.all([
          post(conserjeB, ruta),
          post(conserjeB, ruta),
        ]);

        assert.deepEqual(
          respuestas.map(r => r.status)
            .sort((a, b) => a - b),
          [200, 409],
        );

        const { rows: [entregas] } = await pool.query(
          `SELECT count(*)::int AS total
             FROM solicitud_entregas
            WHERE solicitud_id = $1`,
          [solicitudB],
        );

        assert.equal(entregas.total, 1);

        const historial = await eventos(
          usuarioB,
          rutaUsuario(solicitudB),
        );

        assert.equal(
          historial.filter(
            e => e.accion === 'ENTREGA',
          ).length,
          1,
        );
      },
    );

    await t.test(
      'AC-07: cambiar de facultad modifica el acceso inmediatamente',
      async () => {
        await pool.query(
          `UPDATE asignaciones_conserje
              SET facultad_id = $2
            WHERE usuario_id = $1`,
          [ids.conserjeA, ids.facultadB],
        );

        const antes = await contarConsultas();

        assert.equal(
          (await conserjeA.get(
            rutaConserje(solicitudA),
          )).status,
          404,
        );

        assert.equal(await contarConsultas(), antes);

        await eventos(
          conserjeA,
          rutaConserje(solicitudB),
        );
      },
    );

    await t.test(
      'los cambios de rol conservan el rol historico del actor',
      async () => {
        await pool.query(
          'DELETE FROM asignaciones_conserje WHERE usuario_id = $1',
          [ids.conserjeA],
        );

        await pool.query(
          `UPDATE usuarios SET rol = 'USUARIO'
            WHERE id = $1`,
          [ids.conserjeA],
        );

        assert.equal(
          (await conserjeA.get(
            rutaConserje(solicitudB),
          )).status,
          403,
        );

        const historial = await eventos(
          administrador,
          rutaAdmin(solicitudA),
        );

        const decision = historial.find(
          e => e.accion === 'DECISION',
        );

        assert.equal(decision.actor.rol, 'CONSERJE');

        assert.equal(
          decision.actor.correo,
          'conserjea@example.com',
        );

        const consultas = historial.filter(
          e => e.accion === 'CONSULTA' &&
               e.actor.correo === 'conserjea@example.com',
        );

        assert.ok(consultas.length > 0);

        assert.ok(
          consultas.every(
            e => e.actor.rol === 'CONSERJE',
          ),
        );
      },
    );

    await t.test(
      'desactivar una cuenta impide nuevas consultas',
      async () => {
        await pool.query(
          'UPDATE usuarios SET activo = FALSE WHERE id = $1',
          [ids.usuarioA],
        );

        const antes = await contarConsultas();

        assert.equal(
          (await usuarioA.get(LISTA)).status,
          401,
        );

        assert.equal(await contarConsultas(), antes);

        const historial = await eventos(
          administrador,
          rutaAdmin(solicitudA),
        );

        assert.ok(
          historial.some(e => e.accion === 'CREACION'),
        );
      },
    );
  } finally {
    await pool.end();

    await admin.query(
      `DROP SCHEMA IF EXISTS "${schema}" CASCADE`,
    );

    await admin.end();
  }
});
