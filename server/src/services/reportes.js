import validator from 'validator';

export const motivosReporte = Object.freeze(['Inapropiado', 'Falso', 'Datos personales', 'Otro']);

export class ReporteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function validarReporte(body) {
  const { tipo, publicacionId, motivo, comentario = '' } = body ?? {};
  if (!['hallazgo', 'aviso'].includes(tipo) || typeof publicacionId !== 'string'
    || !validator.isUUID(publicacionId) || !motivosReporte.includes(motivo)) {
    throw new ReporteError(400, 'Indica una publicación y un motivo válidos.');
  }
  if (typeof comentario !== 'string' || comentario.length > 1000
    || (motivo === 'Otro' && !comentario.trim())) {
    throw new ReporteError(400, 'El comentario admite hasta 1000 caracteres y es obligatorio para el motivo Otro.');
  }
  return { tipo, publicacionId, motivo, comentario: comentario.trim() || null };
}
