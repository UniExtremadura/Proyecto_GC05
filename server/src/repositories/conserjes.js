import { fijarActor } from './auditoria.js';
/**
 * SCRUM-143 / US-025: asignacion de Conserjes a facultades.
 */
function businessError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function createConserjeRepository(pool) {
  async function transaction(actorId, operation) {
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      // SCRUM-154 / US-026: el Administrador queda registrado en la auditoría.
      await fijarActor(client, actorId);

      // Compartir el bloqueo administrativo de US-024.
      await client.query(
        'SELECT pg_advisory_xact_lock($1, $2)',
        [140, 24],
      );

      // Revalidar los permisos del administrador.
      const { rows: [actor] } = await client.query(
        'SELECT rol, activo FROM usuarios WHERE id = $1 FOR SHARE',
        [actorId],
      );

      if (!actor || !actor.activo || actor.rol !== 'ADMINISTRADOR') {
        throw businessError(
          'SIN_PERMISOS',
          'No tienes permisos para gestionar asignaciones.',
        );
      }

      const result = await operation(client);

      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    async list() {
      const { rows } = await pool.query(
        "SELECT u.id, u.email, u.rol, u.activo, " +
        "CASE WHEN f.id IS NULL THEN NULL ELSE " +
        "json_build_object('id', f.id, 'nombre', f.nombre) " +
        "END AS facultad " +
        "FROM usuarios u " +
        "LEFT JOIN asignaciones_conserje a ON a.usuario_id = u.id " +
        "LEFT JOIN facultades f ON f.id = a.facultad_id " +
        "WHERE u.rol = 'CONSERJE' " +
        "ORDER BY u.email, u.id",
      );

      return rows;
    },

    async assign(actorId, cuentaId, facultadId) {
      return transaction(actorId, async client => {
        const { rows: [cuenta] } = await client.query(
          'SELECT id, email, rol, activo FROM usuarios WHERE id = $1 FOR UPDATE',
          [cuentaId],
        );

        if (!cuenta) {
          throw businessError(
            'CUENTA_NO_EXISTE',
            'La cuenta indicada no existe.',
          );
        }

        if (!cuenta.activo) {
          throw businessError(
            'CUENTA_INACTIVA',
            'No se puede asignar una cuenta desactivada.',
          );
        }

        if (!['USUARIO', 'CONSERJE'].includes(cuenta.rol)) {
          throw businessError(
            'ROL_NO_PERMITIDO',
            'La cuenta debe tener el rol Usuario o Conserje.',
          );
        }

        // Coordinar la asignacion con US-023.
        const { rows: [facultad] } = await client.query(
          'SELECT id, nombre, activo FROM facultades WHERE id = $1 FOR SHARE',
          [facultadId],
        );

        if (!facultad) {
          throw businessError(
            'FACULTAD_NO_EXISTE',
            'La facultad indicada no existe.',
          );
        }

        if (!facultad.activo) {
          throw businessError(
            'FACULTAD_INACTIVA',
            'Selecciona una facultad activa.',
          );
        }

        await client.query(
          'INSERT INTO asignaciones_conserje (usuario_id, facultad_id) ' +
          'VALUES ($1, $2) ' +
          'ON CONFLICT (usuario_id) DO UPDATE ' +
          'SET facultad_id = EXCLUDED.facultad_id',
          [cuenta.id, facultad.id],
        );

        await client.query(
          "UPDATE usuarios SET rol = 'CONSERJE', " +
          'updated_at = CURRENT_TIMESTAMP WHERE id = $1',
          [cuenta.id],
        );

        return {
          id: cuenta.id,
          email: cuenta.email,
          rol: 'CONSERJE',
          activo: cuenta.activo,
          facultad: {
            id: facultad.id,
            nombre: facultad.nombre,
          },
        };
      });
    },

    async revoke(actorId, cuentaId) {
      return transaction(actorId, async client => {
        const { rows: [cuenta] } = await client.query(
          'SELECT id, email, rol, activo FROM usuarios WHERE id = $1 FOR UPDATE',
          [cuentaId],
        );

        if (!cuenta) {
          throw businessError(
            'CUENTA_NO_EXISTE',
            'La cuenta indicada no existe.',
          );
        }

        if (cuenta.rol !== 'CONSERJE') {
          throw businessError(
            'ROL_NO_PERMITIDO',
            'La cuenta no tiene el rol Conserje.',
          );
        }

        await client.query(
          'DELETE FROM asignaciones_conserje WHERE usuario_id = $1',
          [cuenta.id],
        );

        await client.query(
          "UPDATE usuarios SET rol = 'USUARIO', " +
          'updated_at = CURRENT_TIMESTAMP WHERE id = $1',
          [cuenta.id],
        );

        return {
          id: cuenta.id,
          email: cuenta.email,
          rol: 'USUARIO',
          activo: cuenta.activo,
          facultad: null,
        };
      });
    },
  };
}
