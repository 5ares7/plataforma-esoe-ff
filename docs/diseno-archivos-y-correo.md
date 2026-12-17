# Diseño: archivos y correo saliente (segunda etapa del LMS)

Estado: propuesta, pendiente de elegir proveedor. Ya implementado lo que no
depende del proveedor (ver sección 9).
Fecha: 2026-12-16.

## 1. Objetivo

Hoy el aula virtual solo guarda enlaces: un contenido `DOCUMENTO` y una entrega
de tarea apuntan a una URL `https://` externa, y la plataforma no envía ningún
correo. Esta etapa añade:

1. **Archivos**: subir y descargar documentos del curso, archivos de entregas y
   adjuntos de la mesa de soporte, con control de acceso por institución y rol.
2. **Correo saliente**: recordatorios del calendario (la tabla
   `recordatorios_calendario` ya calcula `avisar_en`), avisos de la mesa de
   soporte (respuesta nueva, cambio de estado) y aviso de entrega calificada.

## 2. Restricciones que condicionan el diseño

| Restricción | Consecuencia |
|---|---|
| Se despliega en Vercel (función `api/index.js`, `maxDuration` 15 s) y en Docker Compose (HAProxy + 2 réplicas). | El almacenamiento no puede ser el disco local: las réplicas y las funciones no lo comparten. Hace falta almacenamiento de objetos con la misma API en ambos despliegues. |
| Las funciones de Vercel aceptan cuerpos de petición de hasta 4,5 MB. | El archivo no pasa por el servidor. El navegador sube directo al almacenamiento con una URL prefirmada de corta vida. |
| Multi-institución (ESOE, INFOP, COPECO, UDH) con aislamiento por `institucion_id`. | Cada archivo pertenece a una institución; la clave del objeto y las consultas lo respetan. |
| Datos de personal militar y estudiantes. | Bucket privado, sin URLs públicas permanentes, sin datos personales en nombres de objeto ni en el cuerpo de los correos. |
| Compuerta `npm run verificar` y pruebas con `node:test`. | Adaptadores intercambiables con uno en memoria para pruebas; MinIO en Compose para pruebas de integración. |

## 3. Almacenamiento de archivos

### 3.1 Flujo de subida (directo al bucket)

```
Navegador                 API (Express)                 Bucket S3
   | POST /api/archivos/solicitud  |                          |
   |  {destino, nombre, tipo, tamano}                          |
   |------------------------------>| valida permiso, tipo,    |
   |                               | tamaño; inserta archivo  |
   |                               | estado PENDIENTE         |
   |<------------------------------| {archivo_id, url PUT 5 min}
   | PUT (bytes)
   | POST /api/archivos/:id/confirmar                          |
   |------------------------------>| HEAD objeto: tamaño real,|
   |                               | tipo; lee 4 KB iniciales |
   |                               | y comprueba firma mágica |
   |                               | estado LISTO y lo enlaza |
   |<------------------------------| {archivo}                |
```

### 3.2 Flujo de descarga

`GET /api/archivos/:id/descarga` comprueba que el usuario puede ver el recurso
dueño (contenido publicado del curso, su propia entrega, entrega de su clase si
es catedrático, solicitud de soporte suya o asignada) y responde `302` a una URL
GET prefirmada de 5 minutos con `Content-Disposition: attachment` y el nombre
original saneado. Nada se sirve en línea desde el dominio de la plataforma, lo
que evita HTML o SVG activos.

### 3.3 Modelo de datos (migración 0021)

```sql
CREATE TYPE estado_archivo AS ENUM ('PENDIENTE', 'LISTO', 'RECHAZADO');
CREATE TYPE destino_archivo AS ENUM ('CONTENIDO', 'ENTREGA', 'SOPORTE');

CREATE TABLE archivos (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    subido_por UUID NOT NULL REFERENCES usuarios(id),
    destino destino_archivo NOT NULL,
    clave VARCHAR(200) NOT NULL UNIQUE,
    nombre_original VARCHAR(200) NOT NULL,
    tipo_mime VARCHAR(100) NOT NULL,
    tamano_bytes BIGINT NOT NULL CHECK (tamano_bytes > 0),
    estado estado_archivo NOT NULL DEFAULT 'PENDIENTE',
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    confirmado_en TIMESTAMPTZ,
    CONSTRAINT archivos_id_institucion_key UNIQUE (id, institucion_id)
);
```

La clave del objeto sigue el formato `inst/<institucion>/<destino>/<id>` y la base
lo exige con una regla, así ningún archivo queda fuera de su institución.

Enlaces con los recursos existentes, siempre con clave compuesta
`(archivo_id, institucion_id)` como el resto del esquema:

- `contenidos.archivo_id` (nullable). La regla `contenidos_cuerpo_o_url` pasa a
  aceptar `DOCUMENTO` con `url` **o** `archivo_id`.
- `entregas_archivos (entrega_id, archivo_id)`, hasta 5 archivos por entrega.
  La regla `entregas_con_contenido` acepta texto, URL o al menos un archivo
  (se valida por disparador, porque mira otra tabla).
- `mensajes_soporte_archivos (mensaje_id, archivo_id)`, hasta 3 por mensaje.

Auditoría: alta, confirmación, descarga y borrado van a la auditoría del aula
virtual que ya existe (migración 0013).

### 3.4 Reglas de validación

| Destino | Tamaño máximo | Tipos permitidos |
|---|---|---|
| CONTENIDO | 50 MB | PDF, DOCX, XLSX, PPTX, PNG, JPG |
| ENTREGA | 25 MB | PDF, DOCX, XLSX, PPTX, PNG, JPG, ZIP |
| SOPORTE | 10 MB | PDF, PNG, JPG |

- Se valida el tipo declarado, la extensión y la firma mágica real tras subir.
  Si no coinciden, el objeto se borra y el archivo queda `RECHAZADO`.
- La URL PUT se firma con `Content-Type` y `Content-Length` exactos, así el
  bucket rechaza un archivo distinto al declarado.
- Cuota por institución (configurable, por defecto 20 GB) comprobada al pedir
  la subida.
- Limpieza: un barrido borra objetos `PENDIENTE` con más de 24 h y objetos de
  archivos desenlazados.
- El límite de peticiones ya existente (`express-rate-limit`) se aplica a
  `/api/archivos/solicitud` con un tope propio más bajo.

### 3.5 Código

- `src/almacenamiento/index.js`: interfaz `firmarSubida`, `firmarDescarga`,
  `inspeccionar` (HEAD + primeros bytes), `borrar`.
- `src/almacenamiento/s3.js`: adaptador S3 compatible (sirve para R2, MinIO,
  AWS S3). Usa `@aws-sdk/client-s3` y `@aws-sdk/s3-request-presigner`.
- `src/almacenamiento/memoria.js`: adaptador para pruebas.
- `src/archivos/rutas.js`: rutas de solicitud, confirmación, descarga, borrado.
- CSP: `connect-src` añade el origen del bucket (lo arma `src/app.js` desde la
  configuración, como ya hace con Clerk).
- CORS del bucket: solo `PUT` desde `ORIGEN_PUBLICO`.

## 4. Correo saliente

### 4.1 Cola en Postgres (patrón bandeja de salida)

Cada aviso se inserta en la misma transacción que el cambio que lo provoca. Un
despachador lo envía después. Si el proveedor falla, no se pierde ni se
duplica.

```sql
CREATE TYPE estado_correo AS ENUM ('PENDIENTE', 'ENVIADO', 'FALLIDO', 'DESCARTADO');

CREATE TABLE correos_salientes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institucion_id UUID NOT NULL REFERENCES instituciones(id),
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    plantilla VARCHAR(60) NOT NULL,
    datos JSONB NOT NULL,
    clave_unica VARCHAR(200) NOT NULL UNIQUE,
    estado estado_correo NOT NULL DEFAULT 'PENDIENTE',
    intentos SMALLINT NOT NULL DEFAULT 0,
    proximo_intento TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    id_proveedor VARCHAR(100),
    ultimo_error VARCHAR(300),
    creado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    enviado_en TIMESTAMPTZ
);

CREATE TABLE preferencias_correo (
    usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    categoria VARCHAR(40) NOT NULL,
    activo BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (usuario_id, categoria)
);
```

- El despachador toma lotes con `FOR UPDATE SKIP LOCKED`, así dos réplicas no
  envían el mismo correo.
- Reintentos con espera creciente (1, 5, 30 min, 2 h, 12 h); tras 5 fallos queda
  `FALLIDO` y se ve en el panel de administración.
- Los recordatorios del calendario se encolan en el barrido: filas de
  `recordatorios_calendario` con `avisar_en <= now()`, sin `descartado_en` y sin
  correo ya encolado (`clave_unica = 'recordatorio:' || id`).

### 4.2 Contenido del correo

- Plantillas en `src/correo/plantillas/` con texto plano y HTML, todo valor
  escapado.
- El correo avisa y enlaza; no incluye notas, retroalimentación ni el texto de
  la solicitud de soporte. Ejemplo: "Tu entrega de *Topografía I* fue
  calificada. Ver en la plataforma".
- Enlace para dejar de recibir cada categoría, firmado con HMAC usando
  `CLAVE_CIFRADO` (ya existe).
- Remitente con dominio propio verificado (SPF, DKIM y DMARC).

### 4.3 Cómo corre el despachador

| Despliegue | Disparador |
|---|---|
| Docker Compose | Servicio `despachador` (misma imagen, `node scripts/despachar-correos.js
| Vercel Pro | Vercel Cron cada 5 minutos contra `POST /api/interno/despachar`, protegido con `CRON_SECRET`. |
| Vercel Hobby | Su cron solo corre una vez al día, que no sirve para recordatorios. Alternativa: un flujo programado de GitHub Actions cada 10 minutos contra el mismo endpoint. |

Los avisos de soporte intentan además un envío inmediato justo después del
`COMMIT`, sin bloquear la respuesta; si falla, el barrido lo recoge.

### 4.4 Código

- `src/correo/index.js`: `encolar(cliente, {...})` y `despachar(lote)`.
- `src/correo/resend.js` (o el adaptador del proveedor elegido): HTTP con
  `fetch`, sin dependencias nuevas, con encabezado `Idempotency-Key = clave_unica`.
- `src/correo/smtp.js`: adaptador SMTP opcional para un servidor de correo
  institucional.
- `src/correo/memoria.js`: adaptador para pruebas.
- Webhook de rebotes y quejas: `POST /api/interno/correo/eventos`, verificado
  por firma; un rebote duro desactiva el envío a esa dirección.

## 5. Proveedores evaluados

Precios leídos en las páginas oficiales el 2026-12-16.

### Almacenamiento

| Opción | Plan gratis | Costo después | Ventajas | Desventajas |
|---|---|---|---|---|
| **Cloudflare R2** | 10 GB-mes, 1 M escrituras, 10 M lecturas al mes | US$0,015 a 0,0185 por GB-mes; salida de datos gratis | API S3 estándar: el mismo código vale para Vercel, Docker y MinIO local. Sin costo por descargas, que es el gasto que crece en un LMS. Ya hay cuentas de Cloudflare. | Un proveedor más que administrar. |
| Vercel Blob | Hobby: 1 GB y 10 GB de transferencia; al pasarse, se bloquea 30 días | Pro: ~US$0,023 por GB y US$0,05 por GB descargado | Integrado con Vercel, sin cuentas nuevas. | API propia: el despliegue Docker necesitaría otro adaptador. Las descargas se cobran. El bloqueo de Hobby dejaría a los estudiantes sin entregas a mitad de periodo. |
| MinIO propio | Sin costo de licencia | Disco y respaldos propios | Datos dentro de la institución. | Solo sirve al despliegue Docker; hay que operar disco, respaldos y TLS. |

### Correo

| Opción | Plan gratis | Costo después | Ventajas | Desventajas |
|---|---|---|---|---|
| **Resend** | 3.000 al mes, 100 al día, 3 dominios | Pro US$20/mes por 50.000, sin tope diario | API HTTP simple, llave de idempotencia, webhooks de rebote. | El tope de 100 al día no alcanza si una promoción entera recibe recordatorios. |
| SMTP institucional | Según la institución | Según la institución | Correo desde el dominio oficial. | Depende de que la institución dé credenciales; menos control de rebotes. |
| Amazon SES | Sin plan gratis permanente | ~US$0,10 por 1.000 | El más barato a gran volumen. | Salir del modo sandbox exige solicitud y revisión; más configuración. |

## 6. Recomendación

**Cloudflare R2 para archivos y Resend para correo**, con los adaptadores
descritos para poder cambiar a MinIO o SMTP sin tocar las rutas.

- R2 cumple las tres restricciones duras: funciona igual en Vercel y en Docker,
  admite subida directa con URL prefirmada y no cobra las descargas.
- Resend en plan gratis basta para pruebas y para soporte; para recordatorios
  de toda una promoción hará falta el plan Pro (US$20/mes) o el SMTP
  institucional.

## 7. Variables de entorno nuevas

Van en `.env` (fuera de git) y en el panel de Vercel; `.env.example` lleva solo
los nombres.

```
ALMACENAMIENTO_PROVEEDOR=s3
ALMACENAMIENTO_ENDPOINT=
ALMACENAMIENTO_REGION=auto
ALMACENAMIENTO_BUCKET=
ALMACENAMIENTO_ACCESO=
ALMACENAMIENTO_SECRETO=
ALMACENAMIENTO_CUOTA_GB=20

CORREO_PROVEEDOR=resend
CORREO_REMITENTE=
RESEND_API_KEY=
RESEND_SECRETO_WEBHOOK=
SMTP_URL=
CRON_SECRET=
```

`ALMACENAMIENTO_PROVEEDOR` admite `s3` o `memoria`; `CORREO_PROVEEDOR` admite
`resend`, `smtp` o `memoria`.

Sin `ALMACENAMIENTO_*` o `CORREO_*` la plataforma sigue funcionando como hoy:
las opciones de subir archivo y los avisos por correo no aparecen.

## 8. Plan de implementación

1. Migración 0021 (archivos, enlaces, cola de correo, preferencias) y pruebas
   de reglas en Postgres.
2. Adaptadores de almacenamiento (S3 y memoria), rutas de archivos, permisos y
   pruebas.
3. Interfaz: subida con barra de progreso en contenidos, entregas y soporte;
   descarga desde la lista.
4. Cola de correo, plantillas, despachador, barrido de recordatorios y pruebas.
5. MinIO y servicio `despachador` en `docker-compose.yml`; cron en
   `vercel.json` o flujo programado.
6. Manual: `docs/operacion.md` con alta del bucket, CORS, dominio de correo y
   rotación de llaves.

## 9. Avance

Ya implementado y probado contra Postgres 16:

- `database/migraciones/0021_archivos_y_correo.sql`: tablas `archivos`,
  `entregas_archivos`, `mensajes_soporte_archivos`, `correos_salientes`,
  `preferencias_correo` y `direcciones_bloqueadas`, con sus reglas (clave dentro
  de la institución, solo archivos listos y del destino correcto, hasta 5
  archivos por entrega y 3 por mensaje, archivo confirmado inmutable).
- `src/archivos/reglas.js`: tipos y tamaños por destino, saneo del nombre,
  comprobación de firma mágica, clave del objeto y `Content-Disposition`.
- `src/correo/cola.js`: encolar con preferencia y sin duplicados, barrido de
  recordatorios vencidos, despacho por lotes con `SKIP LOCKED`, reintentos y
  enlace de baja firmado.
- `src/correo/plantillas.js` y `src/correo/memoria.js`.
- Pruebas: `tests/archivos-base.test.js`, `tests/archivos-reglas.test.js`,
  `tests/correo-cola.test.js`.

Pendiente del proveedor: adaptador de almacenamiento, adaptador de correo,
rutas HTTP, interfaz, despachador programado y alta en `docker-compose.yml`.
