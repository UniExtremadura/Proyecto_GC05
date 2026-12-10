-- SCRUM-154 / US-026: registro automático de las acciones administrativas.
-- Migración idempotente: no elimina datos existentes.
--
-- Los triggers registran cada cambio en la misma transacción que lo produce, con el
-- estado anterior y posterior (US-026-AC-01 y AC-02). El actor lo indica la aplicación
-- con set_config('lostfound.actor_id', <id>, true) dentro de la transacción; los cambios
-- sin actor (registro de cuentas, datos de desarrollo, migraciones) no son administrativos
-- y no se registran.

CREATE TABLE IF NOT EXISTS auditoria_administrativa (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fecha TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    -- Las cuentas nunca se borran (solo se desactivan): el registro sigue disponible.
    actor_id UUID NOT NULL REFERENCES usuarios (id),
    operacion VARCHAR(20) NOT NULL,
    elemento_tipo VARCHAR(30) NOT NULL,
    -- Sin clave foránea: el registro se conserva aunque el elemento desaparezca
    -- (por ejemplo, una asignación de Conserje revocada).
    elemento_id UUID NOT NULL,
    elemento_nombre VARCHAR(254),
    anterior JSONB,
    posterior JSONB,

    CONSTRAINT auditoria_operacion_valida CHECK (operacion IN (
        'CREACION', 'EDICION', 'ACTIVACION', 'DESACTIVACION',
        'CAMBIO_ROL', 'ASIGNACION', 'REVOCACION')),
    CONSTRAINT auditoria_elemento_valido CHECK (elemento_tipo IN (
        'CUENTA', 'FACULTAD', 'CENTRO', 'CATEGORIA', 'ASIGNACION_CONSERJE'))
);

CREATE INDEX IF NOT EXISTS auditoria_fecha_idx
    ON auditoria_administrativa (fecha DESC, id DESC);
CREATE INDEX IF NOT EXISTS auditoria_actor_fecha_idx
    ON auditoria_administrativa (actor_id, fecha DESC);
CREATE INDEX IF NOT EXISTS auditoria_elemento_fecha_idx
    ON auditoria_administrativa (elemento_tipo, fecha DESC);

-- US-026-AC-04: solo lectura. Ni la aplicación ni una consulta directa pueden
-- modificar o borrar registros.
CREATE OR REPLACE FUNCTION auditoria_solo_lectura() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'La auditoría administrativa es de solo lectura.'
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

DROP TRIGGER IF EXISTS auditoria_solo_lectura ON auditoria_administrativa;
CREATE TRIGGER auditoria_solo_lectura
    BEFORE UPDATE OR DELETE ON auditoria_administrativa
    FOR EACH ROW EXECUTE FUNCTION auditoria_solo_lectura();

DROP TRIGGER IF EXISTS auditoria_sin_vaciado ON auditoria_administrativa;
CREATE TRIGGER auditoria_sin_vaciado
    BEFORE TRUNCATE ON auditoria_administrativa
    FOR EACH STATEMENT EXECUTE FUNCTION auditoria_solo_lectura();

-- Inserta un registro si la transacción tiene un actor administrativo.
CREATE OR REPLACE FUNCTION auditoria_registrar(
    p_operacion TEXT, p_tipo TEXT, p_id UUID, p_nombre TEXT,
    p_anterior JSONB, p_posterior JSONB
) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    v_actor UUID := NULLIF(current_setting('lostfound.actor_id', true), '')::uuid;
BEGIN
    IF v_actor IS NULL THEN
        RETURN;
    END IF;

    INSERT INTO auditoria_administrativa
        (actor_id, operacion, elemento_tipo, elemento_id, elemento_nombre, anterior, posterior)
    VALUES
        (v_actor, p_operacion, p_tipo, p_id, left(p_nombre, 254), p_anterior, p_posterior);
END;
$$;

-- Cuentas: cambios de rol y de estado (US-024 y US-025). Nunca se guarda el hash
-- de la contraseña ni datos del perfil.
CREATE OR REPLACE FUNCTION auditoria_usuarios() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.rol IS DISTINCT FROM OLD.rol THEN
        PERFORM auditoria_registrar('CAMBIO_ROL', 'CUENTA', NEW.id, NEW.email,
            jsonb_build_object('rol', OLD.rol), jsonb_build_object('rol', NEW.rol));
    END IF;

    IF NEW.activo IS DISTINCT FROM OLD.activo THEN
        PERFORM auditoria_registrar(
            CASE WHEN NEW.activo THEN 'ACTIVACION' ELSE 'DESACTIVACION' END,
            'CUENTA', NEW.id, NEW.email,
            jsonb_build_object('activo', OLD.activo), jsonb_build_object('activo', NEW.activo));
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS auditoria_usuarios ON usuarios;
CREATE TRIGGER auditoria_usuarios
    AFTER UPDATE OF rol, activo ON usuarios
    FOR EACH ROW EXECUTE FUNCTION auditoria_usuarios();

-- Facultades y categorías (US-023). El tipo de elemento llega como argumento.
CREATE OR REPLACE FUNCTION auditoria_catalogo() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_tipo TEXT := TG_ARGV[0];
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM auditoria_registrar('CREACION', v_tipo, NEW.id, NEW.nombre, NULL,
            jsonb_build_object('nombre', NEW.nombre, 'activo', NEW.activo));
        RETURN NULL;
    END IF;

    IF NEW.nombre IS DISTINCT FROM OLD.nombre THEN
        PERFORM auditoria_registrar('EDICION', v_tipo, NEW.id, NEW.nombre,
            jsonb_build_object('nombre', OLD.nombre), jsonb_build_object('nombre', NEW.nombre));
    END IF;

    IF NEW.activo IS DISTINCT FROM OLD.activo THEN
        PERFORM auditoria_registrar(
            CASE WHEN NEW.activo THEN 'ACTIVACION' ELSE 'DESACTIVACION' END,
            v_tipo, NEW.id, NEW.nombre,
            jsonb_build_object('activo', OLD.activo), jsonb_build_object('activo', NEW.activo));
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS auditoria_facultades ON facultades;
CREATE TRIGGER auditoria_facultades
    AFTER INSERT OR UPDATE OF nombre, activo ON facultades
    FOR EACH ROW EXECUTE FUNCTION auditoria_catalogo('FACULTAD');

DROP TRIGGER IF EXISTS auditoria_categorias ON categorias;
CREATE TRIGGER auditoria_categorias
    AFTER INSERT OR UPDATE OF nombre, activo ON categorias
    FOR EACH ROW EXECUTE FUNCTION auditoria_catalogo('CATEGORIA');

-- Centros (US-023): además del nombre, la facultad a la que pertenecen.
CREATE OR REPLACE FUNCTION auditoria_centros() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM auditoria_registrar('CREACION', 'CENTRO', NEW.id, NEW.nombre, NULL,
            jsonb_build_object('nombre', NEW.nombre, 'facultadId', NEW.facultad_id,
                'facultadNombre', (SELECT nombre FROM facultades WHERE id = NEW.facultad_id),
                'activo', NEW.activo));
        RETURN NULL;
    END IF;

    IF NEW.nombre IS DISTINCT FROM OLD.nombre OR NEW.facultad_id IS DISTINCT FROM OLD.facultad_id THEN
        PERFORM auditoria_registrar('EDICION', 'CENTRO', NEW.id, NEW.nombre,
            jsonb_build_object('nombre', OLD.nombre, 'facultadId', OLD.facultad_id,
                'facultadNombre', (SELECT nombre FROM facultades WHERE id = OLD.facultad_id)),
            jsonb_build_object('nombre', NEW.nombre, 'facultadId', NEW.facultad_id,
                'facultadNombre', (SELECT nombre FROM facultades WHERE id = NEW.facultad_id)));
    END IF;

    IF NEW.activo IS DISTINCT FROM OLD.activo THEN
        PERFORM auditoria_registrar(
            CASE WHEN NEW.activo THEN 'ACTIVACION' ELSE 'DESACTIVACION' END,
            'CENTRO', NEW.id, NEW.nombre,
            jsonb_build_object('activo', OLD.activo), jsonb_build_object('activo', NEW.activo));
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS auditoria_centros ON centros;
CREATE TRIGGER auditoria_centros
    AFTER INSERT OR UPDATE OF nombre, facultad_id, activo ON centros
    FOR EACH ROW EXECUTE FUNCTION auditoria_centros();

-- Asignaciones de Conserjes (US-025): alta, cambio de facultad y revocación.
-- El elemento se identifica por la cuenta del Conserje.
CREATE OR REPLACE FUNCTION auditoria_asignaciones() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_cuenta UUID := COALESCE(NEW.usuario_id, OLD.usuario_id);
    v_email TEXT := (SELECT email FROM usuarios WHERE id = v_cuenta);
BEGIN
    IF TG_OP = 'INSERT' THEN
        PERFORM auditoria_registrar('ASIGNACION', 'ASIGNACION_CONSERJE', v_cuenta, v_email, NULL,
            jsonb_build_object('conserjeId', NEW.usuario_id, 'facultadId', NEW.facultad_id,
                'facultadNombre', (SELECT nombre FROM facultades WHERE id = NEW.facultad_id)));
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.facultad_id IS DISTINCT FROM OLD.facultad_id THEN
            PERFORM auditoria_registrar('EDICION', 'ASIGNACION_CONSERJE', v_cuenta, v_email,
                jsonb_build_object('conserjeId', OLD.usuario_id, 'facultadId', OLD.facultad_id,
                    'facultadNombre', (SELECT nombre FROM facultades WHERE id = OLD.facultad_id)),
                jsonb_build_object('conserjeId', NEW.usuario_id, 'facultadId', NEW.facultad_id,
                    'facultadNombre', (SELECT nombre FROM facultades WHERE id = NEW.facultad_id)));
        END IF;
    ELSE
        PERFORM auditoria_registrar('REVOCACION', 'ASIGNACION_CONSERJE', v_cuenta, v_email,
            jsonb_build_object('conserjeId', OLD.usuario_id, 'facultadId', OLD.facultad_id,
                'facultadNombre', (SELECT nombre FROM facultades WHERE id = OLD.facultad_id)),
            NULL);
    END IF;

    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS auditoria_asignaciones ON asignaciones_conserje;
CREATE TRIGGER auditoria_asignaciones
    AFTER INSERT OR UPDATE OF facultad_id OR DELETE ON asignaciones_conserje
    FOR EACH ROW EXECUTE FUNCTION auditoria_asignaciones();
