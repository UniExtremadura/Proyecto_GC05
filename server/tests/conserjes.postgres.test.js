import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { createUserRepository } from '../src/repositories/users.js';
import { createSessionMiddleware } from '../src/security/sessions.js';
import { hashPassword } from '../src/security/passwords.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

import { createConserjeRepository } from '../src/repositories/conserjes.js';
import { createHallazgoRepository } from '../src/repositories/hallazgos.js';
import { getAmbitoCuenta, puedeRevisarFacultad, puedeRevisarSolicitud } from '../src/security/facultades.js';

test('SCRUM-143: asignaciones y permisos territoriales en PostgreSQL real', async t => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url, 'Configura TEST_DATABASE_URL.');
  assert.notEqual(url, process.env.DATABASE_URL);

  const schema = 'conserjes_test_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString: url });
  let pool;
  let schemaCreado = false;

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    schemaCreado = true;

    pool = new pg.Pool({
      connectionString: url,
      options: `-c search_path=${schema}`,
    });

    for (const name of [
      '001-usuarios.sql',
      '002-sesiones.sql',
      '003-perfil.sql',
      '007-hallazgos.sql',
      '008-historial-hallazgos.sql',
      '011-solicitudes-recuperacion.sql',
      '012-decisiones-solicitudes.sql',
    ]) {
      await pool.query(await readFile(
        new URL(`../db/migrations/${name}`, import.meta.url),
        'utf8',
      ));
    }

    const repository = createConserjeRepository(pool);
    const hallazgos = createHallazgoRepository(pool);

    const [
      administrador, usuario, inactivo, solicitante,
      facultadA, facultadB, facultadInactiva, categoria,
    ] = Array.from({ length: 8 }, () => randomUUID());

    for (const [id, email, rol, activo] of [
      [administrador, 'admin@example.com', 'ADMINISTRADOR', true],
      [usuario, 'usuario@example.com', 'USUARIO', true],
      [inactivo, 'inactivo@example.com', 'USUARIO', false],
      [solicitante, 'solicitante@example.com', 'USUARIO', true],
    ]) {
      await pool.query(
        'INSERT INTO usuarios (id, email, password_hash, rol, activo) VALUES ($1, $2, $3, $4, $5)',
        [id, email, 'hash-ficticio', rol, activo],
      );
    }

    for (const [id, nombre, activo] of [
      [facultadA, 'Facultad A', true],
      [facultadB, 'Facultad B', true],
      [facultadInactiva, 'Facultad inactiva', false],
    ]) {
      await pool.query(
        'INSERT INTO facultades (id, nombre, activo) VALUES ($1, $2, $3)',
        [id, nombre, activo],
      );
    }

    await pool.query(
      'INSERT INTO categorias (id, nombre) VALUES ($1, $2)',
      [categoria, 'Categoria de prueba'],
    );

    async function estadoCuenta(id = usuario) {
      const { rows } = await pool.query(
        'SELECT u.rol, u.activo, a.facultad_id FROM usuarios u ' +
        'LEFT JOIN asignaciones_conserje a ON a.usuario_id = u.id ' +
        'WHERE u.id = $1',
        [id],
      );
      return rows[0];
    }

    await t.test('AC-01: concede el rol y persiste la facultad', async () => {
      const result = await repository.assign(
        administrador, usuario, facultadA,
      );

      assert.equal(result.id, usuario);
      assert.equal(result.rol, 'CONSERJE');
      assert.equal(result.facultad.id, facultadA);
      assert.equal(Object.hasOwn(result, 'password_hash'), false);

      assert.deepEqual(await estadoCuenta(), {
        rol: 'CONSERJE', activo: true, facultad_id: facultadA,
      });
    });

    await t.test('AC-03: consulta la asignacion persistida', async () => {
      const lista = await repository.list();
      const cuenta = lista.find(c => c.id === usuario);

      assert.ok(cuenta);
      assert.equal(cuenta.rol, 'CONSERJE');
      assert.equal(cuenta.facultad.id, facultadA);
      assert.equal(Object.hasOwn(cuenta, 'password_hash'), false);
    });

    await t.test('AC-03: modifica la facultad sin duplicar asignaciones', async () => {
      await repository.assign(administrador, usuario, facultadB);
      await repository.assign(administrador, usuario, facultadB);

      assert.equal((await estadoCuenta()).facultad_id, facultadB);

      const { rows } = await pool.query(
        'SELECT COUNT(*)::int AS total FROM asignaciones_conserje WHERE usuario_id = $1',
        [usuario],
      );

      assert.equal(rows[0].total, 1);
    });

    await t.test('AC-09: rechaza cuentas y facultades no validas', async () => {
      for (const [cuenta, facultad, code] of [
        [randomUUID(), facultadA, 'CUENTA_NO_EXISTE'],
        [usuario, randomUUID(), 'FACULTAD_NO_EXISTE'],
        [inactivo, facultadA, 'CUENTA_INACTIVA'],
        [usuario, facultadInactiva, 'FACULTAD_INACTIVA'],
        [administrador, facultadA, 'ROL_NO_PERMITIDO'],
      ]) {
        await assert.rejects(
          repository.assign(administrador, cuenta, facultad),
          error => error.code === code,
        );
      }

      assert.equal((await estadoCuenta()).facultad_id, facultadB);
      assert.equal((await estadoCuenta(inactivo)).rol, 'USUARIO');
      assert.equal((await estadoCuenta(inactivo)).facultad_id, null);
      assert.equal((await estadoCuenta(administrador)).rol, 'ADMINISTRADOR');
    });

    await t.test('AC-08: revalida los permisos del administrador', async () => {
      for (const actor of [usuario, solicitante, inactivo, randomUUID()]) {
        await assert.rejects(
          repository.assign(actor, usuario, facultadA),
          error => error.code === 'SIN_PERMISOS',
        );

        await assert.rejects(
          repository.revoke(actor, usuario),
          error => error.code === 'SIN_PERMISOS',
        );
      }

      assert.equal((await estadoCuenta()).facultad_id, facultadB);
    });

    await t.test('AC-02: las asignaciones concurrentes no se duplican', async () => {
      await Promise.all([
        repository.assign(administrador, usuario, facultadA),
        repository.assign(administrador, usuario, facultadB),
      ]);

      const estado = await estadoCuenta();
      assert.equal(estado.rol, 'CONSERJE');
      assert.ok([facultadA, facultadB].includes(estado.facultad_id));

      const { rows } = await pool.query(
        'SELECT COUNT(*)::int AS total FROM asignaciones_conserje WHERE usuario_id = $1',
        [usuario],
      );

      assert.equal(rows[0].total, 1);
    });

    await t.test('AC-04: revoca el rol y elimina la asignacion', async () => {
      const result = await repository.revoke(administrador, usuario);

      assert.equal(result.rol, 'USUARIO');
      assert.equal(result.facultad, null);

      assert.deepEqual(await estadoCuenta(), {
        rol: 'USUARIO', activo: true, facultad_id: null,
      });

      const lista = await repository.list();
      assert.equal(lista.some(c => c.id === usuario), false);
    });


    // Preparar hallazgos y solicitudes de dos facultades distintas.
    const hallazgoA = randomUUID();
    const hallazgoB = randomUUID();
    const solicitudA = randomUUID();
    const solicitudB = randomUUID();

    for (const [id, facultad] of [
      [hallazgoA, facultadA],
      [hallazgoB, facultadB],
    ]) {
      await pool.query(
        'INSERT INTO hallazgos ' +
        '(id, autor_id, facultad_id, categoria_id, descripcion, ' +
        'fecha_hallazgo, latitud, longitud) ' +
        'VALUES ($1, $2, $3, $4, $5, CURRENT_DATE, 0, 0)',
        [id, usuario, facultad, categoria, 'Mochila de prueba'],
      );
    }

    for (const [id, hallazgo] of [
      [solicitudA, hallazgoA],
      [solicitudB, hallazgoB],
    ]) {
      await pool.query(
        'INSERT INTO solicitudes_recuperacion ' +
        '(id, hallazgo_id, solicitante_id, justificacion) ' +
        'VALUES ($1, $2, $3, $4)',
        [id, hallazgo, solicitante, 'Justificacion ficticia'],
      );
    }

    await repository.assign(administrador, usuario, facultadA);

    await t.test('AC-05: solo ofrece la facultad asignada', async () => {
      const contexto = await hallazgos.getPublicationContext(usuario);

      assert.ok(contexto);
      assert.deepEqual(
        contexto.facultades.map(f => f.id),
        [facultadA],
      );
    });

    await t.test('AC-05: permite editar un hallazgo de su facultad', async () => {
      await hallazgos.updateOwnHallazgo(
        usuario,
        hallazgoA,
        { descripcion: 'Descripcion actualizada' },
      );

      const { rows } = await pool.query(
        'SELECT descripcion FROM hallazgos WHERE id = $1',
        [hallazgoA],
      );

      assert.equal(rows[0].descripcion, 'Descripcion actualizada');
    });

    await t.test('AC-05: impide editar hallazgos de otra facultad', async () => {
      await assert.rejects(
        hallazgos.updateOwnHallazgo(
          usuario,
          hallazgoB,
          { descripcion: 'Cambio no autorizado' },
        ),
        /facultad asignada/i,
      );

      const { rows } = await pool.query(
        'SELECT descripcion FROM hallazgos WHERE id = $1',
        [hallazgoB],
      );

      assert.equal(rows[0].descripcion, 'Mochila de prueba');
    });

    await t.test('AC-05: impide trasladar hallazgos a otra facultad', async () => {
      await assert.rejects(
        hallazgos.updateOwnHallazgo(
          usuario,
          hallazgoA,
          { facultadId: facultadB },
        ),
        /facultad asignada/i,
      );

      const { rows } = await pool.query(
        'SELECT facultad_id FROM hallazgos WHERE id = $1',
        [hallazgoA],
      );

      assert.equal(rows[0].facultad_id, facultadA);
    });

    await t.test('AC-05: impide retirar o devolver hallazgos ajenos al ambito', async () => {
      for (const estado of ['Retirado', 'Devuelto']) {
        await assert.rejects(
          hallazgos.changeOwnHallazgoState(
            usuario,
            hallazgoB,
            estado,
            'Motivo de prueba',
          ),
          /facultad asignada/i,
        );
      }

      const { rows } = await pool.query(
        'SELECT estado FROM hallazgos WHERE id = $1',
        [hallazgoB],
      );

      assert.equal(rows[0].estado, 'Activo');
    });

    await t.test('AC-06: restringe la revision de solicitudes por facultad', async () => {
      const ambito = await getAmbitoCuenta(pool, usuario);

      assert.equal(ambito.rol, 'CONSERJE');
      assert.equal(ambito.facultadId, facultadA);

      assert.equal(puedeRevisarFacultad(ambito, facultadA), true);
      assert.equal(puedeRevisarFacultad(ambito, facultadB), false);

      assert.equal(
        await puedeRevisarSolicitud(pool, usuario, solicitudA),
        true,
      );

      assert.equal(
        await puedeRevisarSolicitud(pool, usuario, solicitudB),
        false,
      );

      for (const actor of [administrador, solicitante, inactivo]) {
        assert.equal(
          await puedeRevisarSolicitud(pool, actor, solicitudA),
          false,
        );
      }

      assert.equal(
        await puedeRevisarSolicitud(pool, usuario, randomUUID()),
        false,
      );
    });

    await t.test('AC-06: comprueba permisos dentro de una transaccion', async () => {
      const client = await pool.connect();

      try {
        await client.query('BEGIN');

        assert.equal(
          await puedeRevisarSolicitud(
            client, usuario, solicitudA, { lock: true },
          ),
          true,
        );

        assert.equal(
          await puedeRevisarSolicitud(
            client, usuario, solicitudB, { lock: true },
          ),
          false,
        );
      } finally {
        try {
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }
      }
    });


    const datosPublicacion = {
      autorId: usuario,
      facultadId: facultadA,
      categoriaId: categoria,
      descripcion: 'Hallazgo territorial de prueba',
      fechaHallazgo: '2026-01-01',
      latitud: 39.4789,
      longitud: -6.3424,
      puntoEntrega: 'Conserjeria de prueba',
      rasgosPrivados: 'Rasgos ficticios',
      estado: 'Activo',
      imagenes: [],
    };

    let publicadoA;
    let publicadoB;

    await t.test('AC-05: permite publicar en la facultad asignada', async () => {
      const result = await hallazgos.publish(datosPublicacion);
      publicadoA = result.id;

      const segundo = await hallazgos.publish({
        ...datosPublicacion,
        descripcion: 'Segundo hallazgo territorial',
      });

      publicadoB = segundo.id;

      const { rows } = await pool.query(
        'SELECT autor_id, facultad_id, estado FROM hallazgos WHERE id = $1',
        [publicadoA],
      );

      assert.equal(rows.length, 1);
      assert.equal(rows[0].autor_id, usuario);
      assert.equal(rows[0].facultad_id, facultadA);
      assert.equal(rows[0].estado, 'Activo');
    });

    await t.test('AC-05: impide publicar fuera de la facultad asignada', async () => {
      const anterior = await snapshotHistorico();

      await assert.rejects(
        hallazgos.publish({
          ...datosPublicacion,
          facultadId: facultadB,
        }),
        /facultad asignada/i,
      );

      assert.deepEqual(await snapshotHistorico(), anterior);
    });

    await t.test('AC-05: permite retirar y devolver hallazgos de su facultad', async () => {
      assert.ok(publicadoA);
      assert.ok(publicadoB);

      for (const [id, estado] of [
        [publicadoA, 'Retirado'],
        [publicadoB, 'Devuelto'],
      ]) {
        const result = await hallazgos.changeOwnHallazgoState(
          usuario,
          id,
          estado,
          'Motivo territorial de prueba',
        );

        assert.equal(result.id, id);
        assert.equal(result.estado, estado);

        const { rows } = await pool.query(
          'SELECT estado FROM hallazgos WHERE id = $1',
          [id],
        );

        assert.equal(rows[0].estado, estado);

        const { rows: historial } = await pool.query(
          'SELECT usuario_id, estado_anterior, estado_nuevo, motivo ' +
          'FROM hallazgo_historial_estados WHERE hallazgo_id = $1',
          [id],
        );

        assert.deepEqual(historial, [{
          usuario_id: usuario,
          estado_anterior: 'Activo',
          estado_nuevo: estado,
          motivo: 'Motivo territorial de prueba',
        }]);
      }
    });

    await t.test('AC-05: un Conserje desactivado no puede gestionar hallazgos', async () => {
      const anterior = await snapshotHistorico();

      await pool.query(
        'UPDATE usuarios SET activo = FALSE WHERE id = $1',
        [usuario],
      );

      try {
        assert.equal(await getAmbitoCuenta(pool, usuario), null);
        assert.equal(await hallazgos.getPublicationContext(usuario), null);

        await assert.rejects(
          hallazgos.publish(datosPublicacion),
          /cuenta no puede publicar/i,
        );

        await assert.rejects(
          hallazgos.updateOwnHallazgo(
            usuario,
            hallazgoA,
            { descripcion: 'Cambio no autorizado' },
          ),
          /cuenta no puede gestionar/i,
        );

        await assert.rejects(
          hallazgos.changeOwnHallazgoState(
            usuario,
            hallazgoA,
            'Retirado',
            'Motivo no autorizado',
          ),
          /cuenta no puede gestionar/i,
        );

        assert.equal(
          await puedeRevisarSolicitud(pool, usuario, solicitudA),
          false,
        );

        assert.deepEqual(await snapshotHistorico(), anterior);
      } finally {
        await pool.query(
          'UPDATE usuarios SET activo = TRUE WHERE id = $1',
          [usuario],
        );
      }
    });


    // SCRUM-143: comprobar la autorizacion desde la API HTTP.
    const passwordHTTP = await hashPassword('Prueba1234');

    await pool.query(
      'UPDATE usuarios SET password_hash = $1 WHERE id = $2',
      [passwordHTTP, usuario],
    );

    const app = createApp({
      users: createUserRepository(pool),
      sessionMiddleware: createSessionMiddleware(
        pool,
        'secreto-ficticio-conserjes-postgres-mas-de-32',
      ),
      hallazgoStorage: hallazgos,
      conserjeStorage: repository,
    });

    const agent = request.agent(app);

    const login = await agent
      .post('/api/auth/login')
      .send({
        email: 'usuario@example.com',
        password: 'Prueba1234',
      });

    assert.equal(login.status, 200);

    const imagenHTTP = await sharp({
      create: {
        width: 4,
        height: 4,
        channels: 3,
        background: 'blue',
      },
    }).jpeg().toBuffer();

    function publicarHTTP(facultadId) {
      return agent
        .post('/api/hallazgos')
        .set('Origin', 'http://localhost:5173')
        .field('datos', JSON.stringify({
          facultadId,
          categoriaId: categoria,
          descripcion: 'Hallazgo HTTP de prueba',
          fechaHallazgo: '2026-01-01',
          latitud: 39.4789,
          longitud: -6.3424,
          puntoEntrega: 'Conserjeria de prueba',
          rasgosPrivados: 'Rasgos ficticios HTTP',
        }))
        .attach('imagenes', imagenHTTP, {
          filename: 'prueba.jpg',
          contentType: 'image/jpeg',
        });
    }

    await t.test('AC-05: HTTP solo ofrece la facultad asignada', async () => {
      const response = await agent.get('/api/hallazgos/opciones');

      assert.equal(response.status, 200);

      assert.deepEqual(response.body.facultades, [
        { id: facultadA, nombre: 'Facultad A' },
      ]);

      assert.deepEqual(
        Object.keys(response.body).sort(),
        ['categorias', 'facultades'],
      );
    });

    await t.test('AC-05: HTTP permite publicar en su facultad', async () => {
      const response = await publicarHTTP(facultadA);

      assert.equal(response.status, 201);

      const { rows } = await pool.query(
        'SELECT autor_id, facultad_id FROM hallazgos WHERE id = $1',
        [response.body.hallazgo.id],
      );

      assert.equal(rows.length, 1);
      assert.equal(rows[0].autor_id, usuario);
      assert.equal(rows[0].facultad_id, facultadA);
    });

    await t.test('AC-05/AC-09: HTTP devuelve 403 fuera de su facultad', async () => {
      const anterior = await snapshotHistorico();

      const response = await publicarHTTP(facultadB);

      assert.equal(response.status, 403);
      assert.match(response.body.message, /facultad asignada/i);

      assert.deepEqual(await snapshotHistorico(), anterior);
    });

    await t.test('AC-03/AC-05: HTTP revalida la facultad sin iniciar otra sesion', async () => {
      await repository.assign(administrador, usuario, facultadB);

      try {
        const opciones = await agent.get('/api/hallazgos/opciones');

        assert.equal(opciones.status, 200);
        assert.deepEqual(opciones.body.facultades, [
          { id: facultadB, nombre: 'Facultad B' },
        ]);

        const denegada = await publicarHTTP(facultadA);
        assert.equal(denegada.status, 403);

        const permitida = await publicarHTTP(facultadB);
        assert.equal(permitida.status, 201);
      } finally {
        await repository.assign(administrador, usuario, facultadA);
      }
    });

    async function snapshotHistorico() {
      const result = {};

      for (const table of [
        'hallazgos',
        'solicitudes_recuperacion',
        'hallazgo_historial_estados',
      ]) {
        const { rows } = await pool.query(
          'SELECT * FROM ' + table + ' ORDER BY id',
        );

        result[table] = rows;
      }

      return result;
    }

    await t.test('AC-03/AC-07: reasignar cambia permisos sin alterar registros anteriores', async () => {
      const anterior = await snapshotHistorico();

      await repository.assign(administrador, usuario, facultadB);

      assert.equal(
        await puedeRevisarSolicitud(pool, usuario, solicitudA),
        false,
      );

      assert.equal(
        await puedeRevisarSolicitud(pool, usuario, solicitudB),
        true,
      );

      const contexto = await hallazgos.getPublicationContext(usuario);

      assert.deepEqual(
        contexto.facultades.map(f => f.id),
        [facultadB],
      );

      await assert.rejects(
        hallazgos.updateOwnHallazgo(
          usuario,
          hallazgoA,
          { descripcion: 'Cambio no autorizado' },
        ),
        /facultad asignada/i,
      );

      assert.deepEqual(await snapshotHistorico(), anterior);
    });

    await t.test('AC-04/AC-07: revocar conserva registros y elimina permisos de revision', async () => {
      const anterior = await snapshotHistorico();

      await repository.revoke(administrador, usuario);

      assert.equal(
        await puedeRevisarSolicitud(pool, usuario, solicitudA),
        false,
      );

      assert.equal(
        await puedeRevisarSolicitud(pool, usuario, solicitudB),
        false,
      );

      assert.deepEqual(await snapshotHistorico(), anterior);

      const contexto = await hallazgos.getPublicationContext(usuario);

      assert.deepEqual(
        contexto.facultades.map(f => f.id).sort(),
        [facultadA, facultadB].sort(),
      );
    });

    await t.test('AC-02: un Conserje sin asignacion carece de permisos territoriales', async () => {
      // Simular una inconsistencia introducida directamente en la BD.
      await pool.query(
        "UPDATE usuarios SET rol = 'CONSERJE' WHERE id = $1",
        [usuario],
      );

      try {
        const ambito = await getAmbitoCuenta(pool, usuario);

        assert.equal(ambito.facultadId, null);

        const contexto = await hallazgos.getPublicationContext(usuario);
        assert.deepEqual(contexto.facultades, []);

        assert.equal(
          await puedeRevisarSolicitud(pool, usuario, solicitudA),
          false,
        );

        await assert.rejects(
          hallazgos.updateOwnHallazgo(
            usuario,
            hallazgoA,
            { descripcion: 'Cambio no autorizado' },
          ),
          /facultad asignada/i,
        );
      } finally {
        await repository.revoke(administrador, usuario);
      }
    });

  } finally {
    try {
      if (pool) await pool.end();
      if (schemaCreado) {
        await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      }
    } finally {
      await admin.end();
    }
  }
});
