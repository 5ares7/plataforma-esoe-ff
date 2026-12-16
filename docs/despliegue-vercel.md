# Despliegue en Vercel

Procedimiento con el que se publica la plataforma en `https://plataforma-esoe.vercel.app`.
Ningún valor secreto vive en este repositorio: las variables se guardan cifradas en el
proyecto de Vercel y, en la máquina del operador, en un `.env` ignorado por Git.

## Proyecto

- Proyecto de Vercel: `plataforma-esoe`, en el espacio personal `sapplopez57-engs-projects`.
- Dominio de producción: `plataforma-esoe.vercel.app` (alias automático del proyecto).
- El proyecto no está enlazado a GitHub: Vercel exige primero una conexión de inicio de
  sesión con GitHub en la cuenta (Account Settings → Authentication). Mientras no exista,
  se despliega con la CLI desde una copia limpia del commit.

## Publicar una versión

```bash
git archive HEAD | tar -x -C /ruta/temporal/despliegue

cd /ruta/temporal/despliegue
export VERCEL_ORG_ID=<id del equipo personal> VERCEL_PROJECT_ID=<id del proyecto>
export VERCEL_TOKEN=<token personal, desde .env>
npx vercel@latest deploy --prod --yes
```

Antes de publicar, actualice `APP_VERSION` en el proyecto con el SHA del commit.

## Variables de producción

| Variable | Valor / origen |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Agrupador en modo transacción: usuario `esoe_app.<ref>`, host `aws-0-us-east-1.pooler.supabase.com`, puerto `6543` |
| `DB_SSL` | `verificado` |
| `DB_CA_CERT` | CA pública "Supabase Root 2021 CA", con saltos de línea como `\n` |
| `RATE_LIMIT_STORE` | `postgres` |
| `TRUST_PROXY` | `1` |
| `CLAVE_CIFRADO` | 64 caracteres hex (`openssl rand -hex 32`) |
| `ORIGEN_PUBLICO` | `https://plataforma-esoe.vercel.app,https://esoe.open5.tech` |
| `CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, `CLERK_JWT_KEY` | Instancia **de producción** de Clerk (`pk_live_…` / `sk_live_…`). Ver "Clerk en producción". |
| `APP_VERSION` | SHA del commit publicado |

## Rotar la contraseña de `esoe_app`

1. Generar una contraseña nueva: `openssl rand -hex 24`.
2. En Supabase: `ALTER ROLE esoe_app WITH PASSWORD '<nueva>';` y terminar sus sesiones con
   `pg_terminate_backend` sobre `pg_stat_activity` filtrado por `usename = 'esoe_app'`.
3. Actualizar `DATABASE_URL` en Vercel y volver a publicar (las variables solo entran en
   despliegues nuevos).

## Verificación

- `GET /api/health` → `{"status":"OK", …, "baseDeDatos":"OK"}`.
- `GET /api/config` → incluye el bloque `autenticacion` con el proveedor `clerk`.
- La portada muestra el formulario de Clerk, sin el aviso "acceso institucional no disponible".

Vercel aplica un control anti-bots a peticiones desde centros de datos (respuesta 429 con
"Vercel Security Checkpoint"); para verificar desde servidores use una red distinta o la
sesión del navegador.

## Clerk en producción

**Síntoma:** los usuarios no pueden iniciar sesión en el sitio publicado, aunque el formulario
de acceso aparece y la portada carga bien (imágenes, estilos y scripts responden `200`).

**Causa:** el despliegue usa una **instancia de desarrollo** de Clerk. Se reconoce porque
`CLERK_PUBLISHABLE_KEY` empieza por `pk_test_` y el dominio del acceso es del tipo
`<algo>.clerk.accounts.dev`. En la consola del navegador aparece el aviso de Clerk:
"Clerk has been loaded with development keys. Development instances have strict usage limits
and should not be used when deploying your application to production." Las instancias de
desarrollo tienen límites de uso estrictos (número de usuarios acotado y límites de peticiones)
y dependen de cookies de terceros, por lo que el inicio de sesión falla de forma intermitente
para usuarios reales. No es un problema de las imágenes ni del CDN.

**Corrección (instancia de producción):** procedimiento completo en [clerk-produccion.md](clerk-produccion.md).

1. En el panel de Clerk, crear/activar la instancia **Production** para el dominio real
   `esoe.open5.tech` y publicar los registros DNS que Clerk indique (p. ej. `CNAME`
   para `clerk.esoe.open5.tech` y los de correo).
2. Copiar las llaves de producción: `CLERK_PUBLISHABLE_KEY=pk_live_…`,
   `CLERK_SECRET_KEY=sk_live_…` y la `CLERK_JWT_KEY` (JWKS/PEM) de esa instancia.
3. En Vercel, sustituir esas tres variables en el entorno **Production** y dejar
   `ORIGEN_PUBLICO=https://esoe.open5.tech` (el dominio donde los usuarios inician sesión).
4. Volver a publicar (las variables solo entran en despliegues nuevos).

**Comprobación:** `GET /api/config` devuelve una `llavePublica` que empieza por `pk_live_` y un
`dominio` propio (`clerk.esoe.open5.tech`), y el aviso de "development keys" ya no aparece en la
consola del navegador. Como salvaguarda, el servidor registra el aviso
`acceso configurado con claves de desarrollo de Clerk en produccion` al arrancar si todavía se
usan llaves `pk_test_` con `NODE_ENV=production`.
