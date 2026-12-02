import { CuentaError } from './cuentas.js';

/** SCRUM-143 / US-025: reglas de negocio de asignaciones. */

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateId(id, message) {
  if (typeof id !== 'string' || !uuidPattern.test(id)) {
    throw new CuentaError(400, message);
  }
}

function requireAdmin(actor) {
  if (!actor || actor.rol !== 'ADMINISTRADOR') {
    throw new CuentaError(
      403,
      'No tienes permisos para gestionar asignaciones.',
    );
  }
}

function translateError(error) {
  switch (error.code) {
    case 'SIN_PERMISOS':
      throw new CuentaError(403, error.message);

    case 'CUENTA_NO_EXISTE':
    case 'FACULTAD_NO_EXISTE':
      throw new CuentaError(404, error.message);

    case 'CUENTA_INACTIVA':
    case 'FACULTAD_INACTIVA':
    case 'ROL_NO_PERMITIDO':
      throw new CuentaError(409, error.message);

    default:
      throw error;
  }
}

export function createConserjeService(storage) {
  function requireStorage() {
    if (!storage) {
      throw new CuentaError(
        503,
        'La gestion de asignaciones no esta disponible.',
      );
    }
  }

  return {
    async list(actor) {
      requireAdmin(actor);
      requireStorage();

      const conserjes = await storage.list();

      return { conserjes };
    },

    async assign(actor, cuentaId, body) {
      requireAdmin(actor);

      validateId(
        cuentaId,
        'El identificador de cuenta no es valido.',
      );

      if (!body ||
          typeof body !== 'object' ||
          Array.isArray(body) ||
          Object.keys(body).length !== 1 ||
          !Object.hasOwn(body, 'facultadId')) {
        throw new CuentaError(
          400,
          'Solo se permite indicar facultadId.',
        );
      }

      validateId(
        body.facultadId,
        'El identificador de facultad no es valido.',
      );

      requireStorage();

      try {
        return await storage.assign(
          actor.id,
          cuentaId,
          body.facultadId,
        );
      } catch (error) {
        translateError(error);
      }
    },

    async revoke(actor, cuentaId) {
      requireAdmin(actor);

      validateId(
        cuentaId,
        'El identificador de cuenta no es valido.',
      );

      requireStorage();

      try {
        return await storage.revoke(actor.id, cuentaId);
      } catch (error) {
        translateError(error);
      }
    },
  };
}
