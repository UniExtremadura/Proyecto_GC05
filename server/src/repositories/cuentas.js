/**
 * SCRUM-140 / US-024: acceso a las cuentas administradas.
 * Nunca devolver contraseñas ni datos privados del perfil.
 */
import { fijarActor } from './auditoria.js';

export function createCuentaRepository(pool) {
  return {
    // SCRUM-154 / US-026: actorId queda registrado en la auditoría (migración 016).
    async setRol(id, rol, actorId) {
      if (!['USUARIO', 'ADMINISTRADOR'].includes(rol)) {
        const error = new Error(
          'Solo se permite gestionar los roles Usuario y Administrador.',
        );
        error.code = 'ROL_NO_PERMITIDO';
        throw error;
      }

      const client = await pool.connect();

      try {
        await client.query('BEGIN');
        await fijarActor(client, actorId);

        // Compartir el bloqueo con los cambios de estado.
        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [140, 24],
        );

        const { rows: actuales } = await client.query(
          'SELECT id, rol, activo FROM usuarios WHERE id = $1 FOR UPDATE',
          [id],
        );

        const actual = actuales[0];

        if (!actual) {
          await client.query('COMMIT');
          return null;
        }

        // La gestion del rol Conserje corresponde a US-025.
        if (actual.rol === 'CONSERJE') {
          const error = new Error(
            'Debe revocar primero el rol Conserje desde la gestion de asignaciones.',
          );
          error.code = 'ROL_CONSERJE_RESTRINGIDO';
          throw error;
        }

        if (actual.activo &&
            actual.rol === 'ADMINISTRADOR' &&
            rol === 'USUARIO') {
          const { rows } = await client.query(
            "SELECT COUNT(*)::integer AS total FROM usuarios WHERE rol = 'ADMINISTRADOR' AND activo = TRUE",
          );

          if (rows[0].total <= 1) {
            const error = new Error(
              'No se puede retirar el rol al ultimo administrador activo.',
            );
            error.code = 'ULTIMO_ADMINISTRADOR';
            throw error;
          }
        }

        const { rows } = await client.query(
          'UPDATE usuarios ' +
          'SET rol = $2, updated_at = CURRENT_TIMESTAMP ' +
          'WHERE id = $1 ' +
          'RETURNING id, email, rol, activo, created_at AS "createdAt"',
          [id, rol],
        );

        await client.query('COMMIT');
        return rows[0];
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async setActivo(id, activo, actorId) {
      const client = await pool.connect();

      try {
        await client.query('BEGIN');
        await fijarActor(client, actorId);

        // Serializar las modificaciones administrativas de cuentas.
        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [140, 24],
        );

        const { rows: actuales } = await client.query(
          'SELECT id, rol, activo FROM usuarios WHERE id = $1 FOR UPDATE',
          [id],
        );

        const actual = actuales[0];

        if (!actual) {
          await client.query('COMMIT');
          return null;
        }

        if (!activo && actual.activo && actual.rol === 'ADMINISTRADOR') {
          const { rows } = await client.query(
            `SELECT COUNT(*)::integer AS total
             FROM usuarios
             WHERE rol = 'ADMINISTRADOR' AND activo = TRUE`,
          );

          if (rows[0].total <= 1) {
            const error = new Error(
              'No se puede desactivar al ultimo administrador activo.',
            );
            error.code = 'ULTIMO_ADMINISTRADOR';
            throw error;
          }
        }

        const { rows } = await client.query(
          `UPDATE usuarios
           SET activo = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING id, email, rol, activo, created_at AS "createdAt"`,
          [id, activo],
        );

        if (!activo) {
          await client.query(
            "DELETE FROM sesiones WHERE sess->>'userId' = $1",
            [actual.id],
          );
        }

        await client.query('COMMIT');
        return rows[0];
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async list({ email = null, rol = null, activo = null, limit = 20, offset = 0 } = {}) {
      const filtros = `
        WHERE ($1::text IS NULL OR email ILIKE '%' || $1 || '%')
          AND ($2::text IS NULL OR rol = $2)
          AND ($3::boolean IS NULL OR activo = $3)
      `;

      const parametros = [email, rol, activo];

      const { rows: cuentas } = await pool.query(
        `SELECT id, email, rol, activo, created_at AS "createdAt"
         FROM usuarios
         ${filtros}
         ORDER BY created_at DESC, id DESC
         LIMIT $4 OFFSET $5`,
        [...parametros, limit, offset],
      );

      const { rows } = await pool.query(
        `SELECT COUNT(*)::integer AS total
         FROM usuarios
         ${filtros}`,
        parametros,
      );

      return {
        cuentas,
        total: rows[0].total,
      };
    },
  };
}
