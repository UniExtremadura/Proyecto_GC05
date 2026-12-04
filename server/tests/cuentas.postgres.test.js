import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

import { createCuentaRepository } from '../src/repositories/cuentas.js';

test('SCRUM-140: gestión real de cuentas y roles en PostgreSQL', async () => {
  assert.ok(process.env.TEST_DATABASE_URL, 'Configura TEST_DATABASE_URL.');
  assert.notEqual(process.env.TEST_DATABASE_URL, process.env.DATABASE_URL);

  const schema = `cuentas_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
  });

  let pool;
  let schemaCreado = false;

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    schemaCreado = true;

    pool = new pg.Pool({
      connectionString: process.env.TEST_DATABASE_URL,
      options: `-c search_path=${schema}`,
    });

    for (const filename of ['001-usuarios.sql', '002-sesiones.sql']) {
      const sql = await readFile(
        new URL(`../db/migrations/${filename}`, import.meta.url),
        'utf8',
      );
      await pool.query(sql);
    }

    const repository = createCuentaRepository(pool);
    const admin1 = randomUUID();
    const admin2 = randomUUID();
    const usuario = randomUUID();

    for (const [id, email, rol] of [
      [admin1, 'admin1@example.com', 'ADMINISTRADOR'],
      [admin2, 'admin2@example.com', 'ADMINISTRADOR'],
      [usuario, 'usuario@example.com', 'USUARIO'],
    ]) {
      await pool.query(
        `INSERT INTO usuarios (id, email, password_hash, rol)
         VALUES ($1, $2, $3, $4)`,
        [id, email, 'hash-de-prueba', rol],
      );
    }

    for (const [sid, id] of [
      ['sesion-admin1', admin1],
      ['sesion-admin2', admin2],
      ['sesion-usuario', usuario],
    ]) {
      await pool.query(
        `INSERT INTO sesiones (sid, sess, expire)
         VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 day')`,
        [sid, JSON.stringify({ userId: id })],
      );
    }

    // Desactivar un administrador cuando existe otro activo.
    const desactivado = await repository.setActivo(admin2.toUpperCase(), false);
    assert.equal(desactivado.activo, false);

    // Solo debe desaparecer la sesión del administrador desactivado.
    const { rows: sesiones } = await pool.query(
      'SELECT sid FROM sesiones ORDER BY sid',
    );
    assert.deepEqual(
      sesiones.map(s => s.sid),
      ['sesion-admin1', 'sesion-usuario'],
    );

    // No se debe poder desactivar al último administrador activo.
    await assert.rejects(
      repository.setActivo(admin1, false),
      error => error.code === 'ULTIMO_ADMINISTRADOR',
    );

    const { rows: administradores } = await pool.query(
      'SELECT id, activo FROM usuarios WHERE rol = $1 ORDER BY id',
      ['ADMINISTRADOR'],
    );

    assert.equal(
      administradores.find(a => a.id === admin1).activo,
      true,
    );
    assert.equal(
      administradores.find(a => a.id === admin2).activo,
      false,
    );

    // La cuenta desactivada conserva su registro.
    const { rows: conservadas } = await pool.query(
      'SELECT id FROM usuarios WHERE id = $1',
      [admin2],
    );
    assert.equal(conservadas.length, 1);

    // La cuenta puede reactivarse sin recuperar sesiones anteriores.
    const reactivado = await repository.setActivo(admin2, true);
    assert.equal(reactivado.activo, true);

    const { rows: sesionesReactivadas } = await pool.query(
      "SELECT sid FROM sesiones WHERE sess->>'userId' = $1",
      [admin2],
    );
    assert.equal(sesionesReactivadas.length, 0);

    // SCRUM-140: proteger al ultimo administrador ante operaciones concurrentes.
    const operaciones = await Promise.allSettled([
      repository.setActivo(admin1, false),
      repository.setActivo(admin2, false),
    ]);

    const exitos = operaciones.filter(r => r.status === 'fulfilled');
    const fallos = operaciones.filter(r => r.status === 'rejected');

    assert.equal(exitos.length, 1);
    assert.equal(fallos.length, 1);
    assert.equal(fallos[0].reason.code, 'ULTIMO_ADMINISTRADOR');

    const { rows: adminsActivos } = await pool.query(
      "SELECT COUNT(*)::integer AS total FROM usuarios WHERE rol = 'ADMINISTRADOR' AND activo = TRUE",
    );

    assert.equal(adminsActivos[0].total, 1);

    // Restablecer los dos administradores activos.
    await repository.setActivo(admin1, true);
    await repository.setActivo(admin2, true);

    // Conceder el rol Administrador.
    const promovido = await repository.setRol(
      usuario,
      'ADMINISTRADOR',
    );

    assert.equal(promovido.id, usuario);
    assert.equal(promovido.rol, 'ADMINISTRADOR');
    assert.equal(promovido.activo, true);
    assert.equal(promovido.email, 'usuario@example.com');
    assert.equal(Object.hasOwn(promovido, 'password_hash'), false);

    const { rows: rolesPersistidos } = await pool.query(
      'SELECT rol FROM usuarios WHERE id = $1',
      [usuario],
    );

    assert.equal(rolesPersistidos[0].rol, 'ADMINISTRADOR');

    // Revocar el rol Administrador.
    const revocado = await repository.setRol(usuario, 'USUARIO');
    assert.equal(revocado.rol, 'USUARIO');
    assert.equal(revocado.activo, true);

    const { rows: usuarioConservado } = await pool.query(
      'SELECT id, email, rol, password_hash FROM usuarios WHERE id = $1',
      [usuario],
    );

    assert.equal(usuarioConservado[0].id, usuario);
    assert.equal(usuarioConservado[0].email, 'usuario@example.com');
    assert.equal(usuarioConservado[0].rol, 'USUARIO');
    assert.equal(usuarioConservado[0].password_hash, 'hash-de-prueba');

    // Los cambios de rol conservan la sesion existente.
    const { rows: sesionesUsuario } = await pool.query(
      "SELECT sid FROM sesiones WHERE sess->>'userId' = $1",
      [usuario],
    );

    assert.deepEqual(
      sesionesUsuario.map(s => s.sid),
      ['sesion-usuario'],
    );

    // Rechazar la concesion del rol Conserje desde US-024.
    await assert.rejects(
      repository.setRol(usuario, 'CONSERJE'),
      error => error.code === 'ROL_NO_PERMITIDO',
    );

    // Rechazar roles desconocidos.
    await assert.rejects(
      repository.setRol(usuario, 'SUPERADMIN'),
      error => error.code === 'ROL_NO_PERMITIDO',
    );

    // Rechazar cambios sobre cuentas inexistentes.
    assert.equal(
      await repository.setRol(randomUUID(), 'ADMINISTRADOR'),
      null,
    );

    // Preparar una cuenta Conserje para comprobar su proteccion.
    const conserje = randomUUID();

    await pool.query(
      'INSERT INTO usuarios (id, email, password_hash, rol) VALUES ($1, $2, $3, $4)',
      [conserje, 'conserje@example.com', 'hash-de-prueba', 'CONSERJE'],
    );

    for (const rol of ['USUARIO', 'ADMINISTRADOR']) {
      await assert.rejects(
        repository.setRol(conserje, rol),
        error => error.code === 'ROL_CONSERJE_RESTRINGIDO',
      );
    }

    const { rows: conserjeConservado } = await pool.query(
      'SELECT rol FROM usuarios WHERE id = $1',
      [conserje],
    );

    assert.equal(conserjeConservado[0].rol, 'CONSERJE');

    // Proteger al ultimo administrador frente a la revocacion.
    await repository.setRol(admin2, 'USUARIO');

    await assert.rejects(
      repository.setRol(admin1, 'USUARIO'),
      error => error.code === 'ULTIMO_ADMINISTRADOR',
    );

    const { rows: adminProtegido } = await pool.query(
      'SELECT rol, activo FROM usuarios WHERE id = $1',
      [admin1],
    );

    assert.equal(adminProtegido[0].rol, 'ADMINISTRADOR');
    assert.equal(adminProtegido[0].activo, true);

    // Restablecer el segundo administrador.
    await repository.setRol(admin2, 'ADMINISTRADOR');

    // Concurrencia entre desactivacion y revocacion de rol.
    const operacionesMixtas = await Promise.allSettled([
      repository.setActivo(admin1, false),
      repository.setRol(admin2, 'USUARIO'),
    ]);

    const exitosMixtos = operacionesMixtas.filter(
      r => r.status === 'fulfilled',
    );

    const fallosMixtos = operacionesMixtas.filter(
      r => r.status === 'rejected',
    );

    assert.equal(exitosMixtos.length, 1);
    assert.equal(fallosMixtos.length, 1);
    assert.equal(
      fallosMixtos[0].reason.code,
      'ULTIMO_ADMINISTRADOR',
    );

    const { rows: adminsFinales } = await pool.query(
      "SELECT COUNT(*)::integer AS total FROM usuarios WHERE rol = 'ADMINISTRADOR' AND activo = TRUE",
    );

    assert.equal(adminsFinales[0].total, 1);
  } finally {
    if (pool) await pool.end();
    if (schemaCreado) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    }
    await admin.end();
  }
});
