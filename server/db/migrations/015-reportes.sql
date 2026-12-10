CREATE TABLE IF NOT EXISTS reportes_publicaciones (
    id UUID PRIMARY KEY,
    reportante_id UUID NOT NULL REFERENCES usuarios(id),
    hallazgo_id UUID REFERENCES hallazgos(id),
    aviso_id UUID REFERENCES avisos(id),
    motivo TEXT NOT NULL CHECK (motivo IN ('Inapropiado', 'Falso', 'Datos personales', 'Otro')),
    comentario VARCHAR(1000),
    estado TEXT NOT NULL DEFAULT 'Pendiente' CHECK (estado IN ('Pendiente', 'Revisado')),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (num_nonnulls(hallazgo_id, aviso_id) = 1),
    CHECK (motivo <> 'Otro' OR NULLIF(btrim(comentario), '') IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS reportes_pendientes_publicacion
    ON reportes_publicaciones (reportante_id, COALESCE(hallazgo_id, aviso_id), (hallazgo_id IS NOT NULL))
    WHERE estado = 'Pendiente';
