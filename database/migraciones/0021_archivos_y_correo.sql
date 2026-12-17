CREATE TYPE estado_archivo AS ENUM ('PENDIENTE', 'LISTO', 'RECHAZADO');
CREATE TYPE destino_archivo AS ENUM ('CONTENIDO', 'ENTREGA', 'SOPORTE');
CREATE TYPE estado_correo AS ENUM ('PENDIENTE', 'ENVIADO', 'FALLIDO', 'DESCARTADO');

CREATE TABLE archivos (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    subido_por UUID NOT NULL REFERENCES usuarios(id),
    destino destino_archivo NOT NULL,
    clave VARCHAR(200) NOT NULL,
    nombre_original VARCHAR(200) NOT NULL CHECK (length(btrim(nombre_original)) > 0),
    tipo_mime VARCHAR(100) NOT NULL,
    tamano_bytes BIGINT NOT NULL CHECK (tamano_bytes > 0 AND tamano_bytes <= 52428800),
    estado estado_archivo NOT NULL DEFAULT 'PENDIENTE',
    motivo_rechazo VARCHAR(200),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    confirmado_en TIMESTAMPTZ,
    CONSTRAINT archivos_clave_key UNIQUE (clave),
    CONSTRAINT archivos_id_institucion_key UNIQUE (id, institucion_id),
    CONSTRAINT archivos_clave_de_la_institucion CHECK (
        clave = 'inst/' || institucion_id::text || '/' || lower(destino::text) || '/' || id::text),
    CONSTRAINT archivos_listo_confirmado CHECK ((estado = 'LISTO') = (confirmado_en IS NOT NULL)),
    CONSTRAINT archivos_rechazo_con_motivo CHECK ((estado = 'RECHAZADO') = (motivo_rechazo IS NOT NULL))
);

CREATE INDEX archivos_pendientes ON archivos (creado_en) WHERE estado = 'PENDIENTE';
CREATE INDEX archivos_por_institucion ON archivos (institucion_id, estado);

ALTER TABLE contenidos ADD COLUMN archivo_id UUID;
ALTER TABLE contenidos ADD CONSTRAINT contenidos_archivo_id_fkey FOREIGN KEY (archivo_id, institucion_id)
    REFERENCES archivos (id, institucion_id) ON DELETE RESTRICT;
ALTER TABLE contenidos DROP CONSTRAINT contenidos_cuerpo_o_url;
ALTER TABLE contenidos ADD CONSTRAINT contenidos_cuerpo_o_url CHECK (
    (tipo = 'TEXTO' AND cuerpo IS NOT NULL AND url IS NULL AND archivo_id IS NULL)
    OR (tipo = 'DOCUMENTO' AND (url IS NULL) <> (archivo_id IS NULL))
    OR (tipo IN ('ENLACE', 'VIDEO') AND url IS NOT NULL AND archivo_id IS NULL));
CREATE UNIQUE INDEX contenidos_archivo_unico ON contenidos (archivo_id) WHERE archivo_id IS NOT NULL;

ALTER TABLE entregas ADD CONSTRAINT entregas_id_institucion_key UNIQUE (id, institucion_id);
ALTER TABLE entregas ADD COLUMN archivos_adjuntos SMALLINT NOT NULL DEFAULT 0
    CHECK (archivos_adjuntos >= 0 AND archivos_adjuntos <= 5);
ALTER TABLE entregas DROP CONSTRAINT entregas_con_contenido;
ALTER TABLE entregas ADD CONSTRAINT entregas_con_contenido CHECK (
    estado = 'BORRADOR' OR texto IS NOT NULL OR url IS NOT NULL OR archivos_adjuntos > 0);

CREATE TABLE entregas_archivos (
    entrega_id UUID NOT NULL,
    archivo_id UUID NOT NULL,
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (entrega_id, archivo_id),
    CONSTRAINT entregas_archivos_archivo_unico UNIQUE (archivo_id),
    CONSTRAINT entregas_archivos_entrega_id_fkey FOREIGN KEY (entrega_id, institucion_id)
        REFERENCES entregas (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT entregas_archivos_archivo_id_fkey FOREIGN KEY (archivo_id, institucion_id)
        REFERENCES archivos (id, institucion_id) ON DELETE RESTRICT
);

ALTER TABLE mensajes_soporte ADD CONSTRAINT mensajes_soporte_id_institucion_key UNIQUE (id, institucion_id);

CREATE TABLE mensajes_soporte_archivos (
    mensaje_id UUID NOT NULL,
    archivo_id UUID NOT NULL,
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (mensaje_id, archivo_id),
    CONSTRAINT mensajes_soporte_archivos_archivo_unico UNIQUE (archivo_id),
    CONSTRAINT mensajes_soporte_archivos_mensaje_id_fkey FOREIGN KEY (mensaje_id, institucion_id)
        REFERENCES mensajes_soporte (id, institucion_id) ON DELETE CASCADE,
    CONSTRAINT mensajes_soporte_archivos_archivo_id_fkey FOREIGN KEY (archivo_id, institucion_id)
        REFERENCES archivos (id, institucion_id) ON DELETE RESTRICT
);

CREATE FUNCTION exigir_archivo_listo() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
    estado_actual estado_archivo;
    destino_actual destino_archivo;
BEGIN
    IF NEW.archivo_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT estado, destino INTO estado_actual, destino_actual FROM archivos WHERE id = NEW.archivo_id;
    IF estado_actual IS DISTINCT FROM 'LISTO' THEN
        RAISE EXCEPTION 'El archivo no esta listo para enlazarse.' USING ERRCODE = 'check_violation';
    END IF;
    IF destino_actual::text <> TG_ARGV[0] THEN
        RAISE EXCEPTION 'El archivo se subio para otro destino.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER contenidos_archivo_listo
    BEFORE INSERT OR UPDATE OF archivo_id ON contenidos
    FOR EACH ROW EXECUTE FUNCTION exigir_archivo_listo('CONTENIDO');

CREATE TRIGGER entregas_archivos_listo
    BEFORE INSERT OR UPDATE OF archivo_id ON entregas_archivos
    FOR EACH ROW EXECUTE FUNCTION exigir_archivo_listo('ENTREGA');

CREATE TRIGGER mensajes_soporte_archivos_listo
    BEFORE INSERT OR UPDATE OF archivo_id ON mensajes_soporte_archivos
    FOR EACH ROW EXECUTE FUNCTION exigir_archivo_listo('SOPORTE');

CREATE FUNCTION exigir_archivo_inmutable() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF NEW.clave IS DISTINCT FROM OLD.clave OR NEW.institucion_id IS DISTINCT FROM OLD.institucion_id
        OR NEW.destino IS DISTINCT FROM OLD.destino OR NEW.subido_por IS DISTINCT FROM OLD.subido_por THEN
        RAISE EXCEPTION 'La identidad de un archivo no cambia.' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.estado <> 'PENDIENTE' AND NEW.estado IS DISTINCT FROM OLD.estado THEN
        RAISE EXCEPTION 'Un archivo confirmado o rechazado no cambia de estado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER archivos_inmutables
    BEFORE UPDATE ON archivos
    FOR EACH ROW EXECUTE FUNCTION exigir_archivo_inmutable();

CREATE FUNCTION contar_archivos_de_entrega() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE entregas SET archivos_adjuntos = archivos_adjuntos + 1, actualizada_en = CURRENT_TIMESTAMP
            WHERE id = NEW.entrega_id;
        RETURN NEW;
    END IF;
    UPDATE entregas SET archivos_adjuntos = archivos_adjuntos - 1, actualizada_en = CURRENT_TIMESTAMP
        WHERE id = OLD.entrega_id;
    RETURN OLD;
END;
$$;

CREATE TRIGGER entregas_archivos_cuenta
    AFTER INSERT OR DELETE ON entregas_archivos
    FOR EACH ROW EXECUTE FUNCTION contar_archivos_de_entrega();

CREATE FUNCTION limitar_archivos_de_mensaje() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
    PERFORM 1 FROM mensajes_soporte WHERE id = NEW.mensaje_id FOR UPDATE;
    IF (SELECT count(*) FROM mensajes_soporte_archivos WHERE mensaje_id = NEW.mensaje_id) >= 3 THEN
        RAISE EXCEPTION 'Un mensaje admite hasta 3 archivos.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER mensajes_soporte_archivos_tope
    BEFORE INSERT ON mensajes_soporte_archivos
    FOR EACH ROW EXECUTE FUNCTION limitar_archivos_de_mensaje();

CREATE TABLE correos_salientes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    categoria VARCHAR(40) NOT NULL CHECK (categoria IN ('calendario', 'soporte', 'calificaciones')),
    plantilla VARCHAR(60) NOT NULL CHECK (plantilla ~ '^[a-z][a-z0-9_]{1,59}$'),
    datos JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(datos) = 'object' AND pg_column_size(datos) <= 4096),
    clave_unica VARCHAR(200) NOT NULL,
    estado estado_correo NOT NULL DEFAULT 'PENDIENTE',
    intentos SMALLINT NOT NULL DEFAULT 0 CHECK (intentos >= 0 AND intentos <= 20),
    proximo_intento TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    tomado_hasta TIMESTAMPTZ,
    id_proveedor VARCHAR(100),
    ultimo_error VARCHAR(300),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    enviado_en TIMESTAMPTZ,
    CONSTRAINT correos_salientes_clave_unica_key UNIQUE (clave_unica),
    CONSTRAINT correos_salientes_enviado_con_fecha CHECK ((estado = 'ENVIADO') = (enviado_en IS NOT NULL))
);

CREATE INDEX correos_salientes_por_despachar ON correos_salientes (proximo_intento) WHERE estado = 'PENDIENTE';
CREATE INDEX correos_salientes_por_usuario ON correos_salientes (usuario_id, creado_en DESC);

CREATE TABLE preferencias_correo (
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    categoria VARCHAR(40) NOT NULL CHECK (categoria IN ('calendario', 'soporte', 'calificaciones')),
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    actualizado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (usuario_id, categoria)
);

CREATE TABLE direcciones_bloqueadas (
    direccion VARCHAR(254) PRIMARY KEY CHECK (direccion = lower(direccion)),
    motivo VARCHAR(40) NOT NULL CHECK (motivo IN ('REBOTE', 'QUEJA')),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

REVOKE EXECUTE ON FUNCTION exigir_archivo_listo(), exigir_archivo_inmutable(), contar_archivos_de_entrega(),
    limitar_archivos_de_mensaje() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'esoe_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON archivos, entregas_archivos, mensajes_soporte_archivos,
        correos_salientes, preferencias_correo, direcciones_bloqueadas TO esoe_app;
    GRANT EXECUTE ON FUNCTION exigir_archivo_listo(), exigir_archivo_inmutable(), contar_archivos_de_entrega(),
        limitar_archivos_de_mensaje() TO esoe_app;
  END IF;
END
$$;
