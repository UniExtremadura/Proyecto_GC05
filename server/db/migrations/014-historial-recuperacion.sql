
-- SCRUM-149 / US-021: historial de recuperacion.
-- Conserva las creaciones y decisiones existentes.
-- Registra consultas autorizadas y entregas de solicitudes.

CREATE TABLE IF NOT EXISTS solicitud_consultas (
    id UUID PRIMARY KEY,
    solicitud_id UUID NOT NULL
        REFERENCES solicitudes_recuperacion (id),
    actor_id UUID NOT NULL REFERENCES usuarios (id),
    actor_rol VARCHAR(20) NOT NULL,
    estado VARCHAR(20) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT solicitud_consultas_rol_valido
        CHECK (actor_rol IN (
            'USUARIO',
            'CONSERJE',
            'ADMINISTRADOR'
        )),

    CONSTRAINT solicitud_consultas_estado_valido
        CHECK (estado IN (
            'Pendiente',
            'Validada',
            'Rechazada'
        ))
);

CREATE INDEX IF NOT EXISTS solicitud_consultas_fecha_idx
    ON solicitud_consultas (solicitud_id, created_at, id);


CREATE TABLE IF NOT EXISTS solicitud_entregas (
    id UUID PRIMARY KEY,
    solicitud_id UUID NOT NULL UNIQUE
        REFERENCES solicitudes_recuperacion (id),
    actor_id UUID NOT NULL REFERENCES usuarios (id),
    estado_anterior VARCHAR(20) NOT NULL DEFAULT 'Activo',
    estado_nuevo VARCHAR(20) NOT NULL DEFAULT 'Devuelto',
    motivo VARCHAR(2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT solicitud_entregas_transicion_valida
        CHECK (
            estado_anterior = 'Activo'
            AND estado_nuevo = 'Devuelto'
        )
);
