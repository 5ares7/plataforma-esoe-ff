# Manual de procedimientos

Guía de trabajo diario de la Plataforma ESOE: preparar el entorno, configurar las variables,
verificar un cambio, mantener el estilo del código y desplegar.

---

## 1. Preparar el entorno

```bash
npm ci
cp .env.example .env
```

Configure Clerk, PostgreSQL y el origen autorizado antes de continuar. Las órdenes de npm cargan
`.env` mediante Node, respetando las variables que ya estén presentes en el entorno.

```bash
npm run migrar
npm run dev
```

Requisitos: Node 22.9 o superior y, para las pruebas del esquema, un PostgreSQL 16 desechable.

---

## 2. Variables de entorno

El archivo `.env` nunca se versiona (`.gitignore` lo excluye y `npm run verificar` falla si aparece
en el repositorio). `.env.example` lista las variables sin valores.

| Variable | Uso |
| --- | --- |
| `NODE_ENV`, `PORT` | Modo y puerto del servidor (por defecto `production` y `8080`). |
| `DB_PASSWORD` | Contraseña del usuario `esoe_admin` de PostgreSQL. Generar con `openssl rand -hex 24`. |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Panel de Clerk > API keys. |
| `CLERK_JWT_KEY` | Opcional. Llave pública PEM de la instancia (API keys > JWKS Public Key) en una sola línea con `\n`. Permite verificar sesiones sin consultar a Clerk en cada arranque. |
| `ORIGEN_PUBLICO` | URL pública de la plataforma, sin barra final. Solo se aceptan sesiones emitidas para ella. |
| `CLAVE_CIFRADO` | Clave con la que se cifran las llaves de Moodle e INFOP. Generar con `openssl rand -hex 32`. Si se pierde o cambia, los usuarios deben volver a vincular sus cuentas. |
| `INTEGRACIONES_RED_PRIVADA` | `true` solo si se conecta un Moodle de la red interna o por http. |
| `CORS_ORIGINS` | Orígenes externos autorizados a consumir la API, separados por coma. Vacío: ninguno. |
| `TRUST_PROXY` | Número de proxies inversos delante de la aplicación (`0`: ninguno). |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` | Ventana y máximo de peticiones por cliente. |
| `PRUEBAS_DATABASE_URL` | Solo para pruebas: PostgreSQL desechable con un rol superusuario (crea bases y roles temporales). |
| `DB_POOL_MAX` | Conexiones máximas a PostgreSQL por proceso (10 por defecto). No es el número de usuarios. |
| `DB_CONNECTION_TIMEOUT_MS` | Espera máxima para obtener conexión (3000 ms). |
| `DB_IDLE_TIMEOUT_MS` | Cierre de conexiones inactivas (30000 ms). |
| `DB_STATEMENT_TIMEOUT_MS` | Tiempo máximo de una sentencia en PostgreSQL (10000 ms). |
| `DB_SSL` | Cifrado hacia PostgreSQL: `desactivado`, `requerido` o `verificado`. Si no se define, se deduce: `verificado` con una base remota, administrada o con `sslmode=require`; `desactivado` con una base local o de red interna. |
| `DB_CA_CERT` | Autoridad certificadora propia en PEM, solo con `DB_SSL=verificado`. Admite saltos de línea escapados. |
| `RATE_LIMIT_PUBLIC_MAX` | Peticiones anónimas y del servicio de voz por IP y ventana (1200 por defecto). |

---

## 3. Verificar un cambio

Antes de entregar cualquier cambio:

```bash
npm run verificar
```

La compuerta revisa, en orden: base de pruebas disponible, `eslint`, pruebas con cobertura mínima
(80 % de líneas y 70 % de ramas en `src/`), dependencias sin vulnerabilidades altas, ausencia de
secretos versionados, estilo del código, `.env` fuera de git y `docker-compose.yml` válido. Si una
falla, el cambio no se entrega.

### Base de pruebas real en el equipo

Sin `PRUEBAS_DATABASE_URL` las pruebas del esquema, de concurrencia y del navegador no tienen base y
la suite no queda completa. Para correrla igual que en CI con PostgreSQL 16 local:

```bash
sudo pg_ctlcluster 16 main start
clave=$(openssl rand -hex 16)
sudo -u postgres psql -c "CREATE ROLE esoe_pruebas LOGIN SUPERUSER PASSWORD '$clave';"
echo "PRUEBAS_DATABASE_URL=postgresql://esoe_pruebas:$clave@127.0.0.1:5432/postgres" >> .env
npx playwright install chromium
npm run verificar
```

Cada archivo de prueba crea su propia base `esoe_prueba_<aleatorio>`, aplica las 20 migraciones de
`database/migraciones` y la elimina al terminar, así que el servidor puede quedar encendido entre
corridas. El rol debe ser superusuario, igual que el de CI: las pruebas crean y retiran roles
`app_*` y sin ese permiso quedan esperando. Use solo un servidor desechable, nunca el de producción.
La línea vive solo en `.env`, que git ignora. El resultado esperado es `# skipped 0`: si
aparecen pruebas omitidas, la base no respondió o falta el navegador.

### Métricas de Vercel fuera de Vercel

`public/index.html` carga `/_vercel/insights/script.js` y `/_vercel/speed-insights/script.js`. En
Vercel esas rutas las atiende la plataforma antes de llegar a la aplicación; en Docker o en local el
servidor responde con un script vacío (`application/javascript`), para que la página no registre
errores en la consola ni falle por tipo MIME.

### Política de contenido y Clerk

La CSP sigue la guía oficial de Clerk: `script-src` y `frame-src` admiten el dominio propio de
Clerk, `https://challenges.cloudflare.com` y `https://*.protect.clerk.com`; `connect-src` admite
`https://*.protect.clerk.com:*` (la protección contra abuso usa puertos distintos de 443) y la
telemetría de Clerk. `script-src` nunca admite `'unsafe-inline'`, `'unsafe-eval'` ni comodines
genéricos; `tests/sesion.test.js` fija la lista exacta.

---

## 4. Estilo del código

El repositorio no lleva comentarios en el código ni términos ajenos al proyecto. La explicación de
cada parte vive en este manual y en el `README.md`, no dentro de los archivos.

| Comando | Qué hace |
| --- | --- |
| `npm run estilo` | Revisa los archivos versionados. Sale con 1 si encuentra comentarios o términos no permitidos. |
| `npm run estilo:corregir` | Retira los comentarios de JS, CSS, SQL, HTML/SVG, YAML, shell, Dockerfile, archivos de configuración y bloques de código de los `.md`, y vuelve a revisar. |

El revisor (`scripts/estilo.js`) lee cada lenguaje con su propio analizador: en JavaScript usa
`acorn`, de modo que una cadena, una plantilla o una expresión regular que contenga `//` o `/*` no se
toca. Los términos no permitidos se guardan como huellas SHA-256, no como texto, y en los reportes
aparecen enmascarados. Quedan fuera de la revisión de comentarios los archivos generados de
`public/vendor/` (conservan los avisos de licencia de terceros) y las licencias de `public/fonts/`.

### Revisor automático en GitHub

El flujo `.github/workflows/estilo.yml` corre en cada push a cualquier rama, en cada pull request,
cada lunes y a demanda desde la pestaña Actions:

1. Retira los comentarios que encuentre. Si cambió algo, corre `eslint` y las pruebas, y sube la
   corrección como `github-actions[bot]` con el mensaje «Retira comentarios del codigo». Después
   lanza `Verificacion` sobre esa corrección, porque un commit hecho con el token de Actions no la
   dispara por sí solo.
2. Revisa archivos, mensajes y autores de los commits nuevos, y el nombre de la rama. Si encuentra un
   término no permitido, la ejecución falla y señala
   dónde está.

En pull requests que vienen de otro repositorio solo revisa: no tiene permiso para subir cambios.

Los términos de un commit ya publicado no se corrigen solos: hay que reescribir ese commit.

---

## 5. Regenerar archivos derivados

| Comando | Resultado |
| --- | --- |
| `npm run localizacion` | Regenera `public/js/clerk-es.js` desde `@clerk/localizations`. |
| `npm run construir:campus` | Empaqueta `interfaz/campus3d/` en `public/vendor/campus3d.js`. |
| `npm run migrar` | Lleva la base de `DATABASE_URL` a la última versión del esquema. |
| `npm run crear-root` | Crea o actualiza la cuenta root con los datos `ESOE_ROOT_*` de `.env`. |

---

## 6. Desplegar

```bash
docker compose up -d --build
```

Si el entorno usa un proxy HTTPS con una autoridad de certificación propia, la construcción admite
el secreto opcional de BuildKit `proxy_ca`. El certificado se monta solo durante la instalación y
no queda en la imagen. Defina `CA_PROXY` con la ruta del certificado confiable del entorno:

```bash
docker build --secret id=proxy_ca,src="$CA_PROXY" -t esoe-sms:local .
```

La verificación TLS permanece activa. Sin proxy ni certificado adicional, la construcción habitual
no necesita este secreto.

## 7. Capacidad y crecimiento

El objetivo inicial es superar 300 cuentas con uso repartido. El pool comparte conexiones entre las
peticiones; no se abre una conexión por usuario. Los tiempos de adquisición y ejecución son finitos
y configurables. La carga inicial de la interfaz limita sus peticiones a cuatro simultáneas y conserva
el orden de los resultados y los errores de cada recurso.

La migración `0007` añade índices para las clases por docente o promoción, las calificaciones y
asistencias por estudiante y las cuentas externas por usuario. No cambia datos ni permisos.

Las cuentas verificadas por Clerk tienen cuotas independientes aunque compartan la IP de la escuela.
Los JWT inválidos, las peticiones anónimas y el servicio de voz conservan una cuota por IP. No se
aceptan identificadores de usuario enviados en cabeceras sin verificar. El proxy de publicación debe
proteger también contra tráfico volumétrico; configure `TRUST_PROXY` solo para los proxies reales.

Las cuotas de producción se comparten en PostgreSQL entre las réplicas. La suma de los pools debe
reservar conexiones para administración, migraciones y respaldo. El despliegue incluye preparación
separada de la base, un rol web limitado y comprobaciones de disponibilidad para el proxy.

Consulte [operación y recuperación](operacion.md) antes de adaptar el despliegue al clúster existente.
Las pruebas automatizadas utilizan bases desechables y no crean cuentas de clientes en Clerk.

## 8. Cuenta real para presentaciones

Las presentaciones usan Clerk y una institución con datos adecuados para mostrar a clientes. No hay
acceso local ni selector de rol. Las contraseñas se envían únicamente al proveedor para su creación o
validación; no se almacenan ni se hashean en el navegador ni en las tablas de la plataforma. No se
omiten las comprobaciones de contraseña de Clerk.

Configure de forma segura `CLERK_SECRET_KEY`, `DATABASE_URL`, `ESOE_ROOT_USUARIO`, `ESOE_ROOT_CLAVE` y
`ESOE_ROOT_INSTITUCION`; después ejecute `npm run crear-root`. La clave requiere al menos ocho caracteres
y debe cumplir la política del proveedor. El correo de esa cuenta es opcional si la instancia permite
usuario y contraseña sin correo. No se crea una dirección ficticia. Los demás usuarios siguen las
reglas de registro de Clerk.

El comando comprueba primero la institución en PostgreSQL, aprovisiona la cuenta en Clerk y registra
el vínculo local ADMIN. Se puede repetir para completar un aprovisionamiento interrumpido; hacerlo
renueva la contraseña de una cuenta existente. El rol ADMIN tiene acceso a su institución; estudiante
y catedrático conservan el alcance de sus expedientes y clases. La autoridad del rol procede de Clerk;
cambiar solo `usuarios.rol` no sustituye la asignación ni la renovación de la sesión del proveedor.

GitHub Pages solo publica archivos estáticos. El acceso institucional y los datos privados requieren
el servidor API con Clerk y PostgreSQL configurados. Sin él, la pantalla queda cerrada y explica que
el acceso no está disponible; no cambia a un modo de demostración local.

Al arrancar, el contenedor aplica las migraciones de `database/migraciones/` y luego inicia el
servidor; si la migración falla, el servidor no arranca. Publicar siempre detrás de un proxy con
HTTPS. La vista web estática se publica en GitHub Pages con `.github/workflows/pages.yml`.

## 9. Mesa de soporte

### Qué hace

- `solicitudes_soporte` guarda cada solicitud con folio, solicitante, tema, origen (`PLATAFORMA`,
  `ASISTENTE` o `CONTROL_ASISTENCIA`) y estado. `mensajes_soporte` guarda la conversación; un mensaje
  no se edita ni se borra (lo impide un disparador y el rol `esoe_app` no tiene `UPDATE` ni `DELETE`).
- La migración es `database/migraciones/0017_mesa_de_soporte.sql`; las rutas viven en
  `src/soporte/rutas.js` y la pantalla en `public/js/soporte.js`.

### Quién ve qué

| Rol | Ve | Atiende |
|-----|----|---------|
| ADMIN | todas las solicitudes de su institución | todas |
| CATEDRATICO | las suyas y los reclamos de asistencia de las clases que imparte | esos reclamos |
| ESTUDIANTE | las suyas | ninguna |

Una solicitud fuera del alcance responde 404, igual que si no existiera.

### API

| Método y ruta | Uso |
|---------------|-----|
| `GET /api/soporte/solicitudes?estado=PENDIENTES&categoria=&clase_id=` | Bandeja |
| `GET /api/soporte/solicitudes/:id` | Solicitud y conversación |
| `POST /api/soporte/solicitudes` | Nueva solicitud; con `reclamo: { sesionId, estadoReclamado }` es un reclamo de asistencia |
| `POST /api/soporte/solicitudes/:id/mensajes` | Responder |
| `PUT /api/soporte/solicitudes/:id/estado` | Cambiar estado; `aplicarCorreccion: true` corrige la asistencia al resolver |

Respuestas de negocio: `409 RECLAMO_PENDIENTE` (ya hay un reclamo abierto de ese registro),
`409 ASISTENCIA_CAMBIO` (el registro cambió desde el reclamo; la corrección no se aplica),
`409 SOLICITUD_CERRADA`, `429 DEMASIADAS_ABIERTAS` (más de 10 abiertas por persona).

### Flujo de un reclamo de asistencia

1. El estudiante abre **Control de Asistencia** y pulsa **Reclamar** en la sesión registrada.
2. La mesa se abre con el reclamo listo: registro actual y estado que debió tener.
3. El titular ve el aviso *reclamos de asistencia pendientes* al abrir esa clase y lo atiende en la mesa.
4. **Corregir la asistencia y resolver** actualiza `detalle_asistencia` solo si sigue con el estado
   reclamado originalmente; deja un mensaje de registro y una fila de `auditoria` con el autor.

### Asistente ESOE

Con sesión iniciada, *Solicitar soporte* abre un formulario que crea la solicitud con origen
`ASISTENTE` y devuelve el folio. La consulta *Asistencia* de un estudiante muestra su porcentaje,
ausencias y tardanzas reales por clase. Sin sesión, el asistente explica cómo iniciarla.

### Verificar

```bash
node --test tests/soporte.test.js tests/navegador.test.js
```

Las pruebas usan una base desechable (`PRUEBAS_DATABASE_URL` en `.env`) y cubren permisos, estados,
límite de solicitudes, corrección con auditoría y el flujo completo en el navegador.

### Prioridad, responsables y valoración

- La migración `0018_soporte_completo.sql` agrega `prioridad`, `vence_en` (lo calcula el disparador
  `fijar_vencimiento_soporte`), `asignada_a`, `primera_respuesta_en` y la valoración (`satisfaccion`,
  `comentario_satisfaccion`). `lecturas_soporte` guarda hasta qué mensaje leyó cada persona.
- `asignada_a` solo admite personal administrativo activo de la misma institución (disparador
  `exigir_responsable_administrativo`). La valoración solo se acepta con la solicitud resuelta o cerrada.

| Método y ruta | Uso |
|---------------|-----|
| `GET /api/soporte/solicitudes?q=&prioridad=&asignada=YO\|SIN_ASIGNAR\|<id>&vencidas=1` | Búsqueda y filtros |
| `GET /api/soporte/responsables` | Personal al que se puede asignar |
| `PUT /api/soporte/solicitudes/:id/gestion` | `{ prioridad, asignadaA }` (administración) |
| `POST /api/soporte/solicitudes/:id/valoracion` | `{ puntuacion: 1-5, comentario }`; cierra la solicitud |
| `GET /api/soporte/resumen` | Pendientes, vencidas, sin leer y asignadas a mí (alimenta el contador del menú) |
| `GET /api/soporte/metricas?dias=30` | Métricas para la administración |

## 10. Calendario

### Qué hace

- `eventos_calendario` guarda eventos `PERSONAL`, `CLASE` o `INSTITUCION`; `recordatorios_calendario`
  guarda los avisos de cada persona sobre un evento, una tarea o un examen (exactamente uno).
- `avisar_en` lo calcula la base (`calcular_aviso_de_recordatorio`) y se recalcula si se mueve el
  origen; si se mueve hacia adelante, el aviso descartado vuelve a quedar pendiente.
- Migraciones `0019_calendario.sql` y `0020_examenes.sql`; rutas en `src/calendario/rutas.js`;
  pantalla en `public/js/calendario.js`.

### API

| Método y ruta | Uso |
|---------------|-----|
| `GET /api/calendario?desde=&hasta=` | Agenda (máximo 100 días) con eventos, entregas y exámenes |
| `GET /api/calendario/exportar.ics?desde=&hasta=` | Archivo para el teléfono (máximo 400 días) |
| `POST /api/calendario/eventos` · `PUT/DELETE /api/calendario/eventos/:id` | Eventos |
| `POST /api/calendario/recordatorios` | `{ eventoId \| tareaId \| examenId, minutosAntes }` |
| `DELETE /api/calendario/recordatorios/:id` · `POST /api/calendario/recordatorios/:id/descartar` | Quitar o marcar como visto |
| `GET /api/calendario/avisos` | Avisos vencidos y de las próximas 24 horas |

Anticipaciones válidas en minutos: 0, 5, 10, 15, 30, 60, 120, 1440, 2880 y 10080.

## 11. Exámenes en línea

### Qué hace

- `examenes`, `preguntas_examen`, `intentos_examen` y `respuestas_examen` (migración `0020_examenes.sql`).
- La base valida la forma de cada pregunta según su tipo (`preguntas_examen_forma`), permite un solo
  intento en curso por estudiante y examen, y rechaza cambios de preguntas cuando ya hay intentos.
- Un examen con `destino` distinto de `NINGUNO` es el único de su clase para ese parcial; al calificar
  un intento, la mejor nota pasa a `calificaciones` con autor `examen:<id>` en la auditoría.
- Rutas en `src/examenes/rutas.js`; pantalla en `public/js/examenes.js`.

### Reglas del intento

1. Solo se inicia dentro de la ventana, con preguntas, y sin pasar del número de intentos.
2. `vence_en` = el menor entre inicio + duración y el cierre del examen.
3. Las respuestas se guardan mientras está en curso (30 s de gracia por la red). Un intento vencido
   se entrega solo, con lo guardado, la próxima vez que alguien lo consulta.
4. Al entregar se califican opción múltiple, verdadero/falso y respuesta corta. Una pregunta de
   desarrollo sin respuesta vale 0; con respuesta queda `ENTREGADO` hasta que el titular la califique.
5. El estudiante ve puntos y nota solo si `mostrar_resultados`; ve las respuestas correctas solo
   cuando el examen ya cerró.

### API

| Método y ruta | Uso |
|---------------|-----|
| `GET/POST /api/clases/:id/examenes` | Listar (el estudiante solo ve publicados) y crear |
| `GET/PUT/DELETE /api/examenes/:id` | Detalle, ajustes, borrar (solo sin intentos) |
| `POST /api/examenes/:id/preguntas` · `PUT/DELETE /api/preguntas-examen/:id` | Preguntas |
| `POST /api/examenes/:id/intentos` | Iniciar o retomar el intento en curso |
| `GET /api/intentos-examen/:id` | Ver el intento |
| `PUT /api/intentos-examen/:id/respuestas` | `{ pregunta_id, respuesta }` o `{ respuestas: [...] }` |
| `POST /api/intentos-examen/:id/entregar` | Entregar |
| `PUT /api/intentos-examen/:id/calificacion` | `{ calificaciones: [{ pregunta_id, puntos, comentario }] }` |
| `GET /api/examenes/:id/resultados` | Resumen y resultados por estudiante |

Respuestas de negocio: `409 EXAMEN_PROXIMO`, `409 EXAMEN_CERRADO`, `409 EXAMEN_VACIO`,
`409 SIN_INTENTOS`, `409 INTENTO_CERRADO`, `409 TIEMPO_AGOTADO`, `409 EXAMEN_CON_INTENTOS`.

## 12. Índice académico

### Cálculo

- Índice = Σ(nota_final × unidades_valorativas) ÷ Σ unidades_valorativas, con dos decimales.
- Se calcula sobre `calificaciones` de la institución, agrupando por periodo lectivo en orden de
  inicio; cada periodo informa su índice y el acumulado hasta ese periodo.
- Un periodo cuya `fecha_fin` aún no pasa se marca `en_curso` (índice provisional).
- No hay tabla propia: el índice siempre refleja la libreta vigente. Código en `src/academico/indice.js`
  y pantalla en `public/js/indice.js`.

### API

| Método y ruta | Uso |
|---------------|-----|
| `GET /api/estudiantes/:id/indice` | Índice global, por periodo y detalle por asignatura |
| `GET /api/indices?promocion_id=&periodo_id=` | Cuadro con puesto (administración y catedráticos) |

### Verificar los cuatro sistemas

```bash
node --test tests/soporte-completo.test.js tests/calendario.test.js tests/examenes.test.js tests/indice.test.js
node --test tests/navegador.test.js
```
