import { describe, it, expect, vi } from 'vitest';
import { createMailer } from '../src/services/mail.js';
import { createDecisionMail } from '../src/services/decisionMail.js';
import { testMailbox } from './helpers/smtp.js';

describe('SCRUM-70 / US-020: correo de decisión', () => {
  const decision = { id: 'solicitud-1', estado: 'Rechazada', decididaEn: '2026-12-02T18:00:00Z' };

  it('obtiene el destinatario desde la cuenta y solo incluye los campos de la decisión', async () => {
    const users = { findById: vi.fn().mockResolvedValue({ email: 'persona@example.com' }) };
    const sendMail = vi.fn();
    const logError = vi.fn();
    await createDecisionMail({ users, sendMail, logError })({
      solicitanteId: 'usuario-1',
      decision: { ...decision, motivoRechazo: 'No coincide', justificacion: 'Dato privado' },
    });
    expect(users.findById).toHaveBeenCalledWith('usuario-1');
    expect(sendMail).toHaveBeenCalledExactlyOnceWith({
      email: 'persona@example.com',
      subject: 'Resultado de tu solicitud de recuperación',
      text: [
        'Solicitud de recuperación: solicitud-1',
        'Resultado: Rechazada',
        'Fecha de la decisión: 2026-12-02T18:00:00Z',
        'Motivo del rechazo: No coincide',
      ].join('\n'),
    });
    expect(logError).not.toHaveBeenCalled();
  });

  it('registra el fallo SMTP sin propagarlo a la decisión ya guardada', async () => {
    const users = { findById: vi.fn().mockResolvedValue({ email: 'persona@example.com' }) };
    const sendMail = vi.fn().mockRejectedValue(new Error('SMTP no disponible'));
    const logError = vi.fn();
    await expect(createDecisionMail({ users, sendMail, logError })({
      solicitanteId: 'usuario-1', decision,
    })).resolves.toBeUndefined();
    expect(logError).toHaveBeenCalledExactlyOnceWith();
  });
});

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
