import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { createReporteRepository } from '../src/repositories/reportes.js';
import { validarReporte } from '../src/services/reportes.js';

test('SCRUM-80: registro, moderación, privacidad y duplicados concurrentes', async () => {
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'Configura TEST_DATABASE_URL.');
  assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = 'reportes_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString });
  const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` });
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await pool.query(`
      CREATE TABLE usuarios (id uuid PRIMARY KEY);
      CREATE TABLE hallazgos (id uuid PRIMARY KEY, autor_id uuid, descripcion text, estado text);
      CREATE TABLE avisos (id uuid PRIMARY KEY, autor_id uuid, descripcion text, estado text)`);
    const migration = await readFile(new URL('../db/migrations/015-reportes.sql', import.meta.url), 'utf8');
    await pool.query(migration);
    await pool.query(migration);
    const autor = randomUUID();
    const usuario = randomUUID();
    const id = randomUUID();
    await pool.query('INSERT INTO usuarios VALUES ($1), ($2)', [autor, usuario]);
    await pool.query("INSERT INTO hallazgos VALUES ($1, $2, 'Mochila', 'Activo')", [id, autor]);
    await pool.query("INSERT INTO avisos VALUES ($1, $2, 'Llaves', 'Activo')", [id, autor]);
    const storage = createReporteRepository(pool);
    const hallazgo = validarReporte({ tipo: 'hallazgo', publicacionId: id, motivo: 'Falso' });
    const aviso = validarReporte({ ...hallazgo, tipo: 'aviso', motivo: 'Otro', comentario: ' Revisar descripción ' });
    assert.throws(() => validarReporte({ ...aviso, comentario: ' ' }), { status: 400 });
    assert.throws(() => validarReporte({ ...aviso, comentario: 'x'.repeat(1001) }), { status: 400 });
    await assert.rejects(storage.create(autor, hallazgo), { status: 403 });
    await assert.rejects(storage.create(usuario, { ...aviso, publicacionId: randomUUID() }), { status: 404 });
    const intentos = await Promise.allSettled([storage.create(usuario, hallazgo), storage.create(usuario, hallazgo)]);
    assert.equal(intentos.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(intentos.find(item => item.status === 'rejected').reason.status, 409);
    const reporte = await storage.create(usuario, aviso);
    assert.equal(reporte.comentario, 'Revisar descripción');
    assert.equal((await storage.list(autor)).reportes.length, 0);
    const propios = (await storage.list(usuario)).reportes;
    assert.equal(propios.length, 2);
    assert.ok(propios.every(item => !('reportante_id' in item)));
    assert.equal((await storage.list(null)).reportes.length, 2);
    assert.equal((await storage.review(reporte.id)).estado, 'Revisado');
    assert.equal((await storage.create(usuario, aviso)).estado, 'Pendiente');
    assert.equal((await pool.query('SELECT estado FROM avisos')).rows[0].estado, 'Activo');
  } finally {
    await pool.end();
    try { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
    finally { await admin.end(); }
  }
});
