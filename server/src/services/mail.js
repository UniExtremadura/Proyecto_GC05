import nodemailer from 'nodemailer';

/** SCRUM-137 / US-020: servicio SMTP local reutilizable. */
export function createMailer({ port = 1025 } = {}) {
  const smtpPort = Number(port);

  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) {
    throw new Error('SMTP_TEST_PORT debe ser un puerto válido.');
  }

  const transport = nodemailer.createTransport({
    host: '127.0.0.1',
    port: smtpPort,
    secure: false,
    // Exclusivamente para SMTP local de pruebas.
    ignoreTLS: true,
    logger: false,
    debug: false,
    connectionTimeout: 3000,
    greetingTimeout: 3000,
    socketTimeout: 5000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  return async ({ email, subject, text }) => {
    await transport.sendMail({
      from: 'Lost&Found UEx <no-reply@example.com>',
      to: { address: email },
      subject,
      text,
    });
  };
}
