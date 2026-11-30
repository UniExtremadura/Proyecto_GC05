import { describe, it, expect } from 'vitest';
import { createMailer } from '../src/services/mail.js';
import { testMailbox } from './helpers/smtp.js';

describe('SCRUM-137 / US-020: servicio SMTP reutilizable', () => {
  it.each([0, -1, 65536, 1.5, 'incorrecto', ''])(
    'rechaza el puerto SMTP invalido %s',
    port => {
      expect(() => createMailer({ port })).toThrow();
    },
  );

  it('permite utilizar el puerto predeterminado', () => {
    expect(typeof createMailer()).toBe('function');
  });

  it('permite configurar el puerto como texto', () => {
    expect(typeof createMailer({ port: '1025' })).toBe('function');
  });

  it('envia un correo con destinatario, asunto y contenido', async () => {
    const mailbox = await testMailbox();

    try {
      const sendMail = createMailer({ port: mailbox.port });

      await sendMail({
        email: 'usuario@example.com',
        subject: 'Resultado de solicitud',
        text: 'Tu solicitud ha sido validada.',
      });

      expect(mailbox.messages).toHaveLength(1);
      expect(mailbox.messages[0]).toContain('no-reply@example.com');
      expect(mailbox.messages[0]).toContain('usuario@example.com');
      expect(mailbox.messages[0]).toContain('Resultado de solicitud');
      expect(mailbox.messages[0]).toContain('Tu solicitud ha sido validada.');
    } finally {
      await mailbox.close();
    }
  });

  it('permite reutilizar el servicio para diferentes mensajes', async () => {
    const mailbox = await testMailbox();

    try {
      const sendMail = createMailer({ port: mailbox.port });

      await sendMail({
        email: 'usuario1@example.com',
        subject: 'Solicitud validada',
        text: 'Recoge tu objeto en conserjeria.',
      });

      await sendMail({
        email: 'usuario2@example.com',
        subject: 'Solicitud rechazada',
        text: 'La informacion aportada es insuficiente.',
      });

      expect(mailbox.messages).toHaveLength(2);
      expect(mailbox.messages[0]).toContain('usuario1@example.com');
      expect(mailbox.messages[0]).toContain('Solicitud validada');
      expect(mailbox.messages[1]).toContain('usuario2@example.com');
      expect(mailbox.messages[1]).toContain('Solicitud rechazada');
      expect(mailbox.messages[0]).not.toContain('usuario2@example.com');
      expect(mailbox.messages[1]).not.toContain('usuario1@example.com');
    } finally {
      await mailbox.close();
    }
  });
});
