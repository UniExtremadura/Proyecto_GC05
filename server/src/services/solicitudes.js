import validator from 'validator';

export class SolicitudError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

export const TEXTO_DECISION_MAX = 2000;
const ESTADOS_REVISION = new Set(['Pendiente', 'Validada']);

// SCRUM-145 / US-011-AC-09: solo Conserjería revisa. La facultad la comprueba el repositorio.
function requireConserje(user) {
  if (user.rol !== 'CONSERJE') {
    throw new SolicitudError(403, 'Solo Conserjería puede revisar solicitudes de recuperación.');
  }
}

function requireSolicitudId(solicitudId) {
  if (!validator.isUUID(solicitudId)) throw new SolicitudError(404, 'Solicitud no encontrada.');
}

// US-011-AC-05 y AC-10: texto obligatorio, comprensible y sin más campos que el esperado.
function textoDecision(body, campo, error) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new SolicitudError(400, 'Revisa los datos de la decisión.', { [campo]: error });
  }
  if (Object.keys(body).some(key => key !== campo)) {
    throw new SolicitudError(400, 'Revisa los datos de la decisión.', {
      [campo]: `Solo se admite el campo ${campo}.`,
    });
  }
  const texto = typeof body[campo] === 'string' ? body[campo].trim() : '';
  if (!texto || [...texto].length > TEXTO_DECISION_MAX || texto.includes('\0')) {
    throw new SolicitudError(400, 'Revisa los datos de la decisión.', { [campo]: error });
  }
  return texto;
}

export function createSolicitudService(storage) {
  return {
    // SCRUM-145 / US-011-AC-01: solicitudes de la facultad asignada al Conserje.
    async listForReview(user, query = {}) {
      requireConserje(user);
      const estado = query.estado ?? 'Pendiente';
      if (!ESTADOS_REVISION.has(estado)) {
        throw new SolicitudError(400, 'El estado debe ser Pendiente o Validada.');
      }
      const solicitudes = await storage.listForReview(user.id, estado);
      return { solicitudes };
    },

    // SCRUM-145 / US-011-AC-02: detalle de una solicitud de la facultad asignada.
    async getForReview(user, solicitudId) {
      requireConserje(user);
      requireSolicitudId(solicitudId);
      const solicitud = await storage.getForReview(user.id, solicitudId);
      if (!solicitud) throw new SolicitudError(404, 'Solicitud no encontrada.');
      return { solicitud };
    },

    // SCRUM-145 / US-011-AC-04: Pendiente → Validada, con instrucciones de recogida para el aviso.
    async validate(user, solicitudId, body) {
      requireConserje(user);
      requireSolicitudId(solicitudId);
      const texto = textoDecision(body, 'instruccionesRecogida',
        'Indica las instrucciones de recogida (entre 1 y 2000 caracteres).');
      const solicitud = await storage.decide(user.id, solicitudId, { estado: 'Validada', texto });
      return { solicitud };
    },

    // SCRUM-145 / US-011-AC-05: Pendiente → Rechazada, con motivo obligatorio.
    async reject(user, solicitudId, body) {
      requireConserje(user);
      requireSolicitudId(solicitudId);
      const texto = textoDecision(body, 'motivo',
        'Explica el motivo del rechazo (entre 1 y 2000 caracteres).');
      const solicitud = await storage.decide(user.id, solicitudId, { estado: 'Rechazada', texto });
      return { solicitud };
    },

    // SCRUM-145 / US-011-AC-04: entrega completada; el hallazgo pasa a Devuelto.
    async deliver(user, solicitudId) {
      requireConserje(user);
      requireSolicitudId(solicitudId);
      return { entrega: await storage.deliver(user.id, solicitudId) };
    },

    // SCRUM-131 / US-019: listado de solicitudes propias.
    async listOwn(user) {
      if (user.rol !== 'USUARIO') {
        throw new SolicitudError(
          403,
          'Solo los usuarios pueden consultar sus solicitudes de recuperación.',
        );
      }

      const solicitudes = await storage.listOwn(user.id);
      return { solicitudes };
    },

    // SCRUM-131 / US-019: detalle de una solicitud propia.
    async getOwn(user, solicitudId) {
      if (user.rol !== 'USUARIO') {
        throw new SolicitudError(
          403,
          'Solo los usuarios pueden consultar sus solicitudes de recuperación.',
        );
      }

      if (!validator.isUUID(solicitudId)) {
        throw new SolicitudError(404, 'Solicitud no encontrada.');
      }

      const solicitud = await storage.getOwn(user.id, solicitudId);

      if (!solicitud) {
        throw new SolicitudError(404, 'Solicitud no encontrada.');
      }

      return { solicitud };
    },
    async create(user, hallazgoId, body) {
      if (user.rol !== 'USUARIO') {
        throw new SolicitudError(403, 'Solo los usuarios pueden solicitar la recuperación de un hallazgo.');
      }
      if (!validator.isUUID(hallazgoId)) throw new SolicitudError(404, 'Hallazgo no encontrado.');

      const justificacion = typeof body?.justificacion === 'string' ? body.justificacion.trim() : '';
      if (!justificacion || [...justificacion].length > 2000 || justificacion.includes('\0')) {
        throw new SolicitudError(400, 'Revisa los datos de la solicitud.', {
          justificacion: 'Introduce un texto válido de entre 1 y 2000 caracteres.',
        });
      }
      if (Object.keys(body).some(key => key !== 'justificacion')) {
        throw new SolicitudError(400, 'Solo se admite la justificación de la solicitud.');
      }

      const { id, estado, creadaEn } = await storage.create(user.id, hallazgoId, justificacion);
      return { solicitud: { id, hallazgoId, estado, creadaEn } };
    },
  };
}
