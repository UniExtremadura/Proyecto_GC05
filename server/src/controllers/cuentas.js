import { CuentaError } from '../services/cuentas.js';

/** SCRUM-140 / US-024: controlador de administración de cuentas. */
export function cuentaController(cuentas) {
  return {
    async setRol(req, res, next) {
      try {
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        if (!uuidPattern.test(req.params.id)) {
          throw new CuentaError(400, 'El identificador de cuenta no es válido.');
        }

        if (!req.body ||
            typeof req.body !== 'object' ||
            Array.isArray(req.body) ||
            Object.keys(req.body).length !== 1 ||
            !Object.hasOwn(req.body, 'rol') ||
            typeof req.body.rol !== 'string') {
          throw new CuentaError(400, 'Solo se permite indicar el rol como texto.');
        }

        const resultado = await cuentas.setRol(
          req.params.id,
          req.body.rol,
          req.user.id,
        );

        return res.status(200).json(resultado);
      } catch (error) {
        return next(error);
      }
    },

    async setActivo(req, res, next) {
      try {
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        if (!uuidPattern.test(req.params.id)) {
          throw new CuentaError(400, 'El identificador de cuenta no es válido.');
        }

        if (!req.body ||
            typeof req.body !== 'object' ||
            Array.isArray(req.body) ||
            Object.keys(req.body).length !== 1 ||
            !Object.hasOwn(req.body, 'activo') ||
            typeof req.body.activo !== 'boolean') {
          throw new CuentaError(400, 'Solo se permite indicar el estado activo como booleano.');
        }

        const resultado = await cuentas.setActivo(
          req.user.id,
          req.params.id,
          req.body.activo,
        );
        return res.status(200).json(resultado);
      } catch (error) {
        return next(error);
      }
    },

    async list(req, res, next) {
      try {
        const resultado = await cuentas.list(req.query);
        return res.status(200).json(resultado);
      } catch (error) {
        return next(error);
      }
    },
  };
}
