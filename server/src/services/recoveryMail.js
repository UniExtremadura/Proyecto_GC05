import { createMailer } from './mail.js';

/** Solo SMTP local de pruebas: no envía mensajes a proveedores ni destinatarios reales. */
export function createRecoveryMailer({
  port = 1025,
  appOrigin = 'http://localhost:5173',
} = {}) {
  const origin = new URL(appOrigin);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) ||
      !['http:', 'https:'].includes(origin.protocol) || origin.username || origin.password) {
    throw new Error('RECOVERY_APP_ORIGIN debe ser una dirección local de pruebas.');
  }
  const sendMail = createMailer({ port });

  return async ({ email, token }) => {
    const link = new URL(origin.origin);
    // El fragmento no se envía al servidor al abrir el enlace. SCRUM-94 lo leerá.
    link.hash = `restablecer-contrasena?token=${encodeURIComponent(token)}`;
    await sendMail({
      email,
      subject: 'Restablecer contraseña · Lost&Found UEx',
      text: `Has solicitado restablecer tu contraseña.\n\n${link.href}\n\nEl enlace caduca en 30 minutos y solo puede utilizarse una vez. Una nueva solicitud admitida invalida el enlace anterior. Si no lo solicitaste, ignora este mensaje.`,
    });
  };
}
