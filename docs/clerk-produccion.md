# Manual: paso de Clerk a producción

Procedimiento para dejar el acceso de la plataforma en una instancia **Production** de Clerk
(`pk_live_…` / `sk_live_…`) con dominio propio, en lugar de la instancia de desarrollo
(`pk_test_…`, dominio `*.clerk.accounts.dev`).

## 1. Por qué hace falta

| Instancia de desarrollo | Instancia de producción |
| --- | --- |
| Llaves `pk_test_` / `sk_test_` | Llaves `pk_live_` / `sk_live_` |
| Dominio `<nombre>.clerk.accounts.dev` | Dominio propio `clerk.<dominio>` |
| Límite de usuarios y de peticiones | Sin esos límites |
| Sesión por cookies de terceros: falla en Safari y con bloqueo de rastreo | Cookies de primer nivel en el dominio propio |
| Aviso "development keys" en la consola | Sin aviso |

Las instancias son independientes: **los usuarios, roles y sesiones de desarrollo no pasan a
producción**. La configuración (métodos de acceso, campos, apariencia) sí se copia al crearla.

## 2. Datos del despliegue

| Concepto | Valor |
| --- | --- |
| Aplicación en Clerk | `ESOE` |
| Dominio de producción | `esoe.open5.tech` |
| Frontend API resultante | `clerk.esoe.open5.tech` |
| Origen autorizado | `ORIGEN_PUBLICO=https://esoe.open5.tech` |

`*.vercel.app` no puede ser el dominio de una instancia de producción de Clerk: el acceso
funciona solo en el dominio propio. La URL `*.vercel.app` seguirá cargando la portada, pero el
inicio de sesión debe hacerse en `https://esoe.open5.tech`.

## 3. Crear la instancia

Panel de Clerk → aplicación `ESOE` → selector de instancia → **Production** → *Create production
instance* → elegir "Clone development instance" y escribir `esoe.open5.tech`.

La acción no se puede deshacer (la instancia puede borrarse, pero no "volver" a desarrollo).

## 4. Registros DNS

Clerk muestra, al crear la instancia, los registros exactos (panel → *Configure* → *Domains*).
Son registros `CNAME` de este tipo:

| Nombre | Destino |
| --- | --- |
| `clerk.esoe.open5.tech` | `frontend-api.clerk.services` |
| `accounts.esoe.open5.tech` | `accounts.clerk.services` |
| `clkmail.esoe.open5.tech` | `mail.<id>.clerk.services` |
| `clk._domainkey.esoe.open5.tech` | `dkim1.<id>.clerk.services` |
| `clk2._domainkey.esoe.open5.tech` | `dkim2.<id>.clerk.services` |

Si el DNS de `open5.tech` está en Cloudflare, los cinco registros van con el proxy **apagado**
(nube gris, "DNS only"): Clerk emite su propio certificado y falla si Cloudflare intercepta.

La verificación y el certificado tardan de minutos a unas horas. El estado se ve en el panel
(*Domains* → todo en verde) o se fuerza con "Verify configuration".

## 5. Llaves

Panel → instancia Production → *API keys*:

- `CLERK_PUBLISHABLE_KEY=pk_live_…`
- `CLERK_SECRET_KEY=sk_live_…`
- `CLERK_JWT_KEY` → *Show JWT public key* → formato PEM (opcional, evita una consulta de red por
  verificación; en una línea con `\n` literales).

Dónde van, y solo ahí:

1. `.env` local (fuera de git por `.gitignore`).
2. Vercel → proyecto → *Settings* → *Environment Variables* → entorno **Production**: reemplazar
   las tres variables y fijar `ORIGEN_PUBLICO=https://esoe.open5.tech`.
3. Docker Compose / clúster: el `.env` del servidor.

Nunca en el código, en commits, en issues ni en mensajes. La aplicación rechaza arrancar si la
llave pública y la secreta son de instancias distintas (una `test` y otra `live`).

## 6. Publicar

Las variables nuevas solo entran en despliegues nuevos: en Vercel, *Deployments* → último de
producción → *Redeploy* (sin caché de compilación).

## 7. Usuarios y roles

Como la instancia es nueva, hay que:

1. Crear (o invitar) de nuevo a los usuarios en la instancia Production.
2. Reasignar los roles con `npm run crear-root` y `node scripts/asignar-rol.js` usando las llaves
   `live` en el `.env`.
3. Si se usaba inicio con Google u otro proveedor social, cargar en producción las credenciales
   OAuth propias (desarrollo usa credenciales compartidas de Clerk). Hoy la instancia de desarrollo
   no tiene proveedores sociales activos, así que no hace falta.

## 8. Comprobación

```bash
npm run comprobar:despliegue
```

Con las llaves de producción el informe muestra `instanciaClerk: produccion` y
`dominioClerk: clerk.esoe.open5.tech`. Falla si quedan llaves `test` o un dominio
`accounts.dev` con `NODE_ENV=production`, y avisa si el dominio de Clerk no corresponde a ningún
origen de `ORIGEN_PUBLICO`.

En el navegador:

- `GET https://esoe.open5.tech/api/config` → `llavePublica` empieza por `pk_live_` y `dominio`
  es `clerk.esoe.open5.tech`.
- La consola ya no muestra "Clerk has been loaded with development keys".
- Iniciar sesión con un usuario de cada rol.

## 9. Política de contenido (CSP)

El servidor arma la CSP desde la llave pública, así que cambia sola al nuevo dominio. Sigue la
guía de Clerk:

- `script-src`: Frontend API, `https://challenges.cloudflare.com`, `https://*.protect.clerk.com`.
- `connect-src`: Frontend API, `https://*.protect.clerk.com:*` (con `:*`, porque la protección
  contra fraude usa puertos distintos de 443) y la telemetría de Clerk.
- `frame-src`: `https://challenges.cloudflare.com`, `https://*.protect.clerk.com`.
- `img-src`: `https://img.clerk.com`. `worker-src`: `'self' blob:`.

## 10. Vuelta atrás

Si el acceso de producción falla, restaurar en Vercel las llaves `pk_test_`/`sk_test_` y volver a
publicar. La instancia Production queda creada y se reutiliza en el siguiente intento.
