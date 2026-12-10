/** SCRUM-140 / US-024: reglas de negocio para administrar cuentas. */
export class CuentaError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'CuentaError';
    this.status = status;
  }
}

export function createCuentaService(cuentas, { onDeactivated = () => {} } = {}) {
  return {
    // SCRUM-154 / US-026: actorId identifica al Administrador en la auditoría.
    async setRol(cuentaId, rol, actorId) {
      if (rol === 'CONSERJE') {
        throw new CuentaError(
          400,
          'El rol Conserje se gestiona desde las asignaciones de facultades.',
        );
      }

      if (!['USUARIO', 'ADMINISTRADOR'].includes(rol)) {
        throw new CuentaError(400, 'El rol indicado no es válido.');
      }

      let cuenta;

      try {
        cuenta = await cuentas.setRol(cuentaId, rol, ...(actorId ? [actorId] : []));
      } catch (error) {
        if (error.code === 'ULTIMO_ADMINISTRADOR') {
          throw new CuentaError(
            409,
            'No se puede retirar el rol al último administrador activo.',
          );
        }

        if (error.code === 'ROL_CONSERJE_RESTRINGIDO') {
          throw new CuentaError(
            409,
            'Debe revocar primero el rol Conserje desde la gestión de asignaciones.',
          );
        }

        if (error.code === 'ROL_NO_PERMITIDO') {
          throw new CuentaError(400, 'El rol indicado no es válido.');
        }

        throw error;
      }

      if (!cuenta) {
        throw new CuentaError(404, 'La cuenta indicada no existe.');
      }

      return cuenta;
    },

    async setActivo(actorId, cuentaId, activo) {
      if (typeof activo !== 'boolean') {
        throw new CuentaError(400, 'El estado debe ser verdadero o falso.');
      }

      if (actorId.toLowerCase() === cuentaId.toLowerCase() && !activo) {
        throw new CuentaError(403, 'No puedes desactivar tu propia cuenta.');
      }

      let cuenta;

      try {
        cuenta = await cuentas.setActivo(cuentaId, activo, ...(actorId ? [actorId] : []));
      } catch (error) {
        if (error.code === 'ULTIMO_ADMINISTRADOR') {
          throw new CuentaError(
            409,
            'No se puede desactivar al último administrador activo.',
          );
        }
        throw error;
      }

      if (!cuenta) {
        throw new CuentaError(404, 'La cuenta indicada no existe.');
      }

      // El repositorio ya confirmó la transacción y cerró las sesiones persistentes.
      if (!activo) onDeactivated(cuenta.id ?? cuentaId);
      return cuenta;
    },

    async list(query = {}) {
      const paginaRaw = query.pagina ?? '1';
      const limiteRaw = query.limite ?? '20';

      if (typeof paginaRaw !== 'string' ||
          typeof limiteRaw !== 'string' ||
          !/^[1-9][0-9]*$/.test(paginaRaw) ||
          !/^[1-9][0-9]*$/.test(limiteRaw)) {
        throw new CuentaError(400, 'La paginación no es válida.');
      }

      const pagina = Number(paginaRaw);
      const limite = Number(limiteRaw);

      if (!Number.isSafeInteger(pagina) || pagina < 1 ||
          !Number.isSafeInteger(limite) || limite < 1 || limite > 100 ||
          !Number.isSafeInteger((pagina - 1) * limite)) {
        throw new CuentaError(400, 'La paginación no es válida.');
      }

      if (query.email !== undefined && typeof query.email !== 'string') {
        throw new CuentaError(400, 'El filtro de correo no es válido.');
      }

      const email = query.email === undefined ? null : query.email.trim();

      if (email !== null && email.length > 254) {
        throw new CuentaError(400, 'El filtro de correo no es válido.');
      }

      const roles = ['USUARIO', 'CONSERJE', 'ADMINISTRADOR'];
      const rol = query.rol ?? null;

      if (rol !== null && !roles.includes(rol)) {
        throw new CuentaError(400, 'El rol indicado no es válido.');
      }

      let activo = null;
      if (query.activo !== undefined) {
        if (query.activo !== 'true' && query.activo !== 'false') {
          throw new CuentaError(400, 'El estado indicado no es válido.');
        }
        activo = query.activo === 'true';
      }

      const { cuentas: resultados, total } = await cuentas.list({
        email,
        rol,
        activo,
        limit: limite,
        offset: (pagina - 1) * limite,
      });

      return {
        cuentas: resultados,
        total,
        pagina,
        limite,
      };
    },
  };
}
