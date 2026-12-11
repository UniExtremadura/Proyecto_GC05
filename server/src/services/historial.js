
import validator from 'validator';
import { SolicitudError } from './solicitudes.js';

// SCRUM-149 / US-021: servicio de historial de recuperacion.

const ROLES_PERMITIDOS = new Set([
  'USUARIO',
  'CONSERJE',
  'ADMINISTRADOR',
]);

function requireHistorialAccess(user) {
  if (!user || !user.id) {
    throw new SolicitudError(
      401,
      'Debes iniciar sesión.',
    );
  }

  if (!ROLES_PERMITIDOS.has(user.rol)) {
    throw new SolicitudError(
      403,
      'No tienes permisos para consultar el historial.',
    );
  }
}

export function createHistorialService(storage) {
  return {
    // US-021-AC-02, AC-03, AC-04 y AC-07:
    // listado de solicitudes del ambito autorizado.

    async list(user, query = {}) {
      requireHistorialAccess(user);

      const limit = query.limit ?? '200';
      const offset = query.offset ?? '0';

      if (
        typeof limit !== 'string' ||
        typeof offset !== 'string' ||
        !/^\d+$/.test(limit) ||
        !/^\d+$/.test(offset) ||
        !Number.isSafeInteger(Number(limit)) ||
        !Number.isSafeInteger(Number(offset)) ||
        Number(limit) < 1 ||
        Number(limit) > 200 ||
        Number(offset) < 0
      ) {
        throw new SolicitudError(
          400,
          'Los parámetros de paginación no son válidos.',
        );
      }

      const solicitudes = await storage.list(user.id, {
        limit: Number(limit),
        offset: Number(offset),
      });

      return { solicitudes };
    },

    // US-021-AC-01 a AC-07:
    // historial cronologico de una solicitud.
    async get(user, solicitudId, rolEsperado) {
      requireHistorialAccess(user);

      if (user.rol !== rolEsperado) {
        throw new SolicitudError(
          403,
          'No tienes permisos para consultar este historial.',
        );
      }

      if (
        typeof solicitudId !== 'string' ||
        !validator.isUUID(solicitudId)
      ) {
        throw new SolicitudError(
          404,
          'Solicitud no encontrada.',
        );
      }

      return storage.get(
        user.id,
        solicitudId,
        rolEsperado,
      );
    },
  };
}
