import pg from 'pg';
import { createApp } from './app.js';
import { createUserRepository } from './repositories/users.js';
import { createSessionMiddleware } from './security/sessions.js';
import { createRecoveryTokenRepository } from './repositories/recoveryTokens.js';
import { createRecoveryTokens } from './services/recoveryTokens.js';
import { createRecoveryService } from './services/recovery.js';
import { createRecoveryMailer } from './services/recoveryMail.js';
import { createMailer } from './services/mail.js';
import { createDecisionMail } from './services/decisionMail.js';
import { createHallazgoRepository } from './repositories/hallazgos.js';
import { createAvisoRepository } from './repositories/avisos.js';
import { createCatalogoRepository } from './repositories/catalogos.js';
import { createCuentaRepository } from './repositories/cuentas.js';
import { createConserjeRepository } from './repositories/conserjes.js';
import { createAuditoriaRepository } from './repositories/auditoria.js';
import { createSolicitudRepository } from './repositories/solicitudes.js';
import { createHistorialRepository } from './repositories/historial.js';
import { createReporteRepository } from './repositories/reportes.js';

if (!process.env.DATABASE_URL) {
  throw new Error('Configura DATABASE_URL en .env');
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
});

pool.on('error', () => {
  console.error('Conexión de base de datos interrumpida.');
});

const sessionMiddleware = createSessionMiddleware(
  pool,
  process.env.SESSION_SECRET,
);

const users = createUserRepository(pool);
const app = createApp({
  users,
  sessionMiddleware,
  // SCRUM-105: hallazgos, rasgos privados y fotos en PostgreSQL.
  hallazgoStorage: createHallazgoRepository(pool),
  avisoStorage: createAvisoRepository(pool),
  catalogoStorage: createCatalogoRepository(pool),
  cuentaStorage: createCuentaRepository(pool),
  conserjeStorage: createConserjeRepository(pool),
  historialStorage: createHistorialRepository(pool),
  reporteStorage: createReporteRepository(pool),
  auditoriaStorage: createAuditoriaRepository(pool),
  solicitudStorage: createSolicitudRepository(pool, {
    sendDecisionNotice: createDecisionMail({
      users,
      sendMail: createMailer({ port: process.env.SMTP_TEST_PORT ?? 1025 }),
      logError: () => console.error('No se pudo enviar el correo de decisión de recuperación.'),
    }),
  }),
  recovery: createRecoveryService({
    tokens: createRecoveryTokens(createRecoveryTokenRepository(pool)),
    sendRecovery: createRecoveryMailer({
      port: process.env.SMTP_TEST_PORT ?? 1025,
      appOrigin: process.env.RECOVERY_APP_ORIGIN ?? 'http://localhost:5173',
    }),
    logError: () => console.error('No se pudo entregar el correo de recuperación de pruebas.'),
  }),
});

const port = Number(process.env.PORT ?? 3000);

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('PORT debe ser un puerto válido.');
}

const server = app.listen(port, () => {
  console.log(
    'Aplicación lista en http://localhost:' + server.address().port,
  );
});

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
