-- SCRUM-145 / US-011: revisión de solicitudes de recuperación por Conserjería.
-- Migración idempotente: no elimina datos existentes.

-- Trazabilidad de cada decisión (US-011-AC-08): solicitud, conserje, fecha,
-- estado anterior, estado nuevo y motivo del rechazo.
CREATE TABLE IF NOT EXISTS solicitud_decisiones (
    id UUID PRIMARY KEY,
    solicitud_id UUID NOT NULL REFERENCES solicitudes_recuperacion (id) ON DELETE CASCADE,
    conserje_id UUID NOT NULL REFERENCES usuarios (id),
    estado_anterior VARCHAR(20) NOT NULL,
    estado_nuevo VARCHAR(20) NOT NULL,
    motivo VARCHAR(2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    -- US-011-AC-06: solo se decide desde Pendiente y nunca se vuelve a Pendiente.
    CONSTRAINT solicitud_decisiones_transicion_valida
        CHECK (estado_anterior = 'Pendiente' AND estado_nuevo IN ('Validada', 'Rechazada')),

    -- US-011-AC-05: un rechazo siempre tiene un motivo.
    CONSTRAINT solicitud_decisiones_motivo_rechazo
        CHECK (estado_nuevo <> 'Rechazada' OR (motivo IS NOT NULL AND btrim(motivo) <> ''))
);

-- Una única decisión por solicitud, también ante peticiones simultáneas.
CREATE UNIQUE INDEX IF NOT EXISTS solicitud_decisiones_solicitud_idx
    ON solicitud_decisiones (solicitud_id);

-- Avisos internos al Usuario con el resultado de su solicitud (US-011-AC-07).
-- El detalle guarda el motivo del rechazo o las instrucciones de recogida.
CREATE TABLE IF NOT EXISTS notificaciones (
    id UUID PRIMARY KEY,
    usuario_id UUID NOT NULL REFERENCES usuarios (id),
    solicitud_id UUID REFERENCES solicitudes_recuperacion (id) ON DELETE CASCADE,
    tipo VARCHAR(40) NOT NULL,
    mensaje VARCHAR(500) NOT NULL,
    detalle VARCHAR(2000),
    leida BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT notificaciones_tipo_valido
        CHECK (tipo IN ('SOLICITUD_VALIDADA', 'SOLICITUD_RECHAZADA'))
);

CREATE INDEX IF NOT EXISTS notificaciones_usuario_fecha_idx
    ON notificaciones (usuario_id, created_at DESC);

-- Fecha de la decisión, para ordenar las solicitudes validadas pendientes de entrega.
ALTER TABLE solicitudes_recuperacion
    ADD COLUMN IF NOT EXISTS decidida_en TIMESTAMPTZ;

-- Listado de pendientes por hallazgo (la facultad se obtiene del hallazgo).
CREATE INDEX IF NOT EXISTS solicitudes_recuperacion_hallazgo_estado_idx
    ON solicitudes_recuperacion (hallazgo_id, estado, created_at);
