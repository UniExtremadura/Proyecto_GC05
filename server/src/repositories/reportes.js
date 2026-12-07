import { randomUUID } from 'node:crypto';
import { ReporteError } from '../services/reportes.js';

const campos = `r.id, CASE WHEN r.hallazgo_id IS NULL THEN 'aviso' ELSE 'hallazgo' END AS tipo,
  COALESCE(r.hallazgo_id, r.aviso_id) AS "publicacionId",
  r.motivo, r.comentario, r.estado, r.creado_en AS "creadoEn"`;

export function createReporteRepository(pool) {
  return {
    async create(reportanteId, { tipo, publicacionId, motivo, comentario }) {
      if (!pool) throw new ReporteError(503, 'El registro de reportes no está disponible.');
      const esHallazgo = tipo === 'hallazgo';
      const tabla = esHallazgo ? 'hallazgos' : 'avisos';
      const columna = esHallazgo ? 'hallazgo_id' : 'aviso_id';
      const { rows: [result] } = await pool.query(
        `WITH publicacion AS (
           SELECT id, autor_id FROM ${tabla} WHERE id = $1 AND estado = 'Activo' FOR SHARE
         ), nuevo AS (
           INSERT INTO reportes_publicaciones (id, reportante_id, ${columna}, motivo, comentario)
           SELECT $2, $3, id, $4, $5 FROM publicacion WHERE autor_id <> $3
           ON CONFLICT DO NOTHING
           RETURNING *
         )
         SELECT EXISTS (SELECT 1 FROM publicacion) AS existe,
                EXISTS (SELECT 1 FROM publicacion WHERE autor_id = $3) AS propia,
                (SELECT row_to_json(reporte) FROM (SELECT ${campos} FROM nuevo r) reporte) AS reporte`,
        [publicacionId, randomUUID(), reportanteId, motivo, comentario],
      );
      if (!result.existe) throw new ReporteError(404, 'La publicación no está disponible.');
      if (result.propia) throw new ReporteError(403, 'No puedes reportar una publicación propia.');
      if (!result.reporte) throw new ReporteError(409, 'Ya tienes un reporte pendiente para esta publicación.');
      return result.reporte;
    },
    async list(reportanteId, pagina = 1) {
      if (!pool) throw new ReporteError(503, 'La consulta de reportes no está disponible.');
      const { rows } = await pool.query(
        `SELECT ${campos}, COALESCE(h.descripcion, a.descripcion) AS "publicacion"
         FROM reportes_publicaciones r
         LEFT JOIN hallazgos h ON h.id = r.hallazgo_id
         LEFT JOIN avisos a ON a.id = r.aviso_id
         WHERE ($1::uuid IS NULL OR r.reportante_id = $1)
         ORDER BY r.creado_en DESC, r.id DESC LIMIT 51 OFFSET $2`,
        [reportanteId, (pagina - 1) * 50],
      );
      return { reportes: rows.slice(0, 50), siguiente: rows.length > 50 };
    },
    async review(id) {
      if (!pool) throw new ReporteError(503, 'La moderación de reportes no está disponible.');
      const { rows: [reporte] } = await pool.query(
        `UPDATE reportes_publicaciones r SET estado = 'Revisado'
         WHERE id = $1 RETURNING ${campos}`, [id],
      );
      if (!reporte) throw new ReporteError(404, 'El reporte no existe.');
      return reporte;
    },
  };
}
