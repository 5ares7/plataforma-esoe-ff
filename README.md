# Plataforma ESOE — Sistema de Administración Escolar (SMS)

Plataforma web integral desarrollada para la **Escuela de Suboficiales del Ejército (ESOE)**, enfocada en la gestión administrativa y académica (**SMS - School Management System**). La primera etapa del **LMS (Learning Management System)** ya está acoplada: el **aula virtual** de cada clase, con sus unidades, contenidos, tareas y entregas calificables.

---

## 1. Paleta de Colores Institucional Aplicada

Paleta azul y naranja, en este orden:

* **01 Azul profundo (`#0287A8`):** bordes estructurales, iconos, cifras y títulos grandes.
* **02 Cian (`#00BFDC`):** estados positivos: aprobado (`>= 70%`) y presente.
* **03 Cielo (`#10C5EA`):** acciones primarias, elemento activo del menú y acentos sobre fondo oscuro.
* **04 Ámbar (`#F19F05`):** advertencias: tardanza.
* **05 Naranja (`#F28805`):** alertas: reprobado (`< 70%`), inasistencia y acciones de cierre. También el galón.

Las **páginas internas** (todo lo que se ve después de entrar) usan una segunda paleta. La pantalla de
acceso conserva la primera.

* **06 Blanco (`#FFFFFF`):** fondo de las páginas y letra del menú lateral.
* **07 Naranja (`#EF5F18`):** acción principal, elemento activo del menú, reprobado e inasistencia, bordes de acento.
* **08 Índigo (`#261A66`):** menú lateral, texto y títulos, y letra sobre el naranja.

El naranja 07 da 4.44:1 con letra índigo encima, a 0.06 del mínimo. En los rellenos se usa uno un 4 %
más claro (`#F06521`, 4.63:1), que a la vista no se distingue. Como texto sobre blanco, el naranja se
oscurece a `#B8440C` (5.43:1).

Ninguno de los cinco alcanza el contraste mínimo de 4.5:1 con texto blanco encima (de 2.06 a 4.17),
pero los cuatro brillantes sí lo alcanzan con texto oscuro (de 5.9 a 7.3). Por eso se usan tal cual,
vivos, con texto `#0F2A33` encima. Los enlaces sobre fondo claro usan un azul más hondo (`#026F8A`),
y el menú lateral y el panel de acceso, un fondo oscuro (`#0A2A35`).

Todo color de la interfaz sale de las variables de `:root` en `public/css/styles.css`, nombradas por su
función (`--accion`, `--positivo`, `--negativo`...) y no por su color, para que un cambio de paleta solo
cambie valores. `tests/identidad.test.js` falla si esta paleta y la hoja dejan de coincidir.

La pantalla de acceso tiene **ambiente**: un plano ilustrativo del campus con puntos numerados que se
funde con el papel, nubes lentas, un reloj y una barra para mostrar u ocultar el plano, encender un
sonido ambiental sintetizado, pasar a modo noche y agrandar el texto. Todo con esta misma paleta, en
DM Serif Display y DM Sans, y con rótulos monoespaciados. El sonido nunca arranca solo y «reducir
movimiento» apaga toda animación. Al abrir la plataforma, una **presentación** muestra el escudo animado
(una vez por sesión, con «Saltar intro»); en el plano circulan vehículos y un barco, ondea la bandera
y gira el haz de la torre. En equipos con WebGL ese plano es un **campus en 3D** (Three.js) con sombras,
olas, ventanas que se encienden de noche y una cámara que sigue al ratón; sin WebGL queda el dibujo.

El **escudo de la ESOE** (`public/img/escudo-esoe.svg`) aparece en el acceso, en el menú y como ícono
de la pestaña. Es un redibujo vectorial del escudo institucional y conserva sus colores oficiales: la
paleta de la interfaz no lo recolorea. Si se dispone del archivo original, basta reemplazar ese SVG.

---

## 2. Reglas de Negocio Implementadas

1. **Modalidades de Periodos Lectivos (4 Opciones Habilitadas):**
   * Semestral (`SEMESTRAL`)
   * Cuatrimestral (`CUATRIMESTRAL`)
   * Modular (`MODULAR`)
   * Año Lectivo Completo (`ANUAL`)
2. **Organización de Estudiantes:**
   * Los estudiantes se agrupan únicamente por **Promoción**.
3. **Asignación de Clases y Catedráticos:**
   * Cada clase (materia + promoción) tiene **1 único catedrático titular**; un catedrático puede impartir varias clases.
4. **Expediente del Estudiante:**
   * Incluye **Código del Alumno** (código numérico manejado a nivel de FFAA), **DNI**, **Condición (Militar / Civil)**, **Grado Militar** (en caso de ser militar), datos personales, tipo de sangre, procedencia y contacto de emergencia.
5. **Expediente del Catedrático:**
   * Incluye **Nombre completo**, **DNI**, **Título académico** y **Grado** (en caso de ser militar).
6. **Control de Asistencia:**
   * Registro de asistencia **por clase y sesión impartida** (`PRESENTE`, `AUSENTE`, `TARDANZA`, `EXCUSA`).
7. **Sistema de Calificaciones:**
   * Escala oficial de **0% a 100%**, con nota mínima aprobatoria de **70%**.
8. **Aula Virtual (LMS, primera etapa):**
   * Cada clase tiene **un aula virtual**, a cargo de su catedrático titular o de la administración.
   * El aula se organiza en **unidades ordenadas**, y cada unidad en **contenidos** (`TEXTO`, `ENLACE`, `VIDEO`, `DOCUMENTO`). Todo enlace es HTTPS.
   * Las **tareas** llevan instrucciones, puntaje máximo, fecha de entrega con zona horaria y si admiten atraso.
   * El estudiante guarda un **borrador** y luego **entrega**; fuera de plazo no se recibe salvo que la tarea lo permita.
   * El titular **califica** sin pasar del puntaje máximo. Una entrega calificada ya no la modifica el estudiante.
   * Unidades, contenidos y tareas se publican por separado: el estudiante solo ve lo publicado.
9. **Mesa de Soporte:**
   * Toda cuenta abre **solicitudes con folio** (acceso, calificaciones, asistencia, aula virtual, otras plataformas u otro tema) desde **Mesa de Soporte** o desde el **Asistente ESOE**.
   * Estados: `ABIERTA` → `EN_PROCESO` → `RESUELTA` → `CERRADA`. Quien la presentó puede cerrarla o reabrirla respondiendo; no puede resolverla.
   * El estudiante **reclama un registro de asistencia** con el botón *Reclamar* de Control de Asistencia. El reclamo lo atiende **el catedrático titular** de la clase o la administración, y puede **corregir el registro** al resolver; la corrección queda en la auditoría con su autor.
   * Un solo reclamo pendiente por registro, y como máximo 10 solicitudes abiertas por persona.
   * Cada solicitud tiene **prioridad** (`BAJA` 120 h, `MEDIA` 72 h, `ALTA` 24 h, `URGENTE` 4 h) y un **plazo de atención** calculado por la base; las vencidas se señalan y salen primero.
   * La administración **asigna un responsable** (solo personal administrativo activo de la institución), busca y filtra la bandeja y consulta **métricas** (tiempo de primera respuesta, resolución, satisfacción).
   * Quien la presentó **valora la atención** de 1 a 5 al resolverse, lo que la cierra. El menú muestra un contador de novedades sin leer.
10. **Calendario para recordar:**
   * Eventos **personales**, **de clase** (titular o administración) o **de toda la institución** (administración), con tipo, lugar, fecha con zona horaria y duración máxima de 31 días.
   * La agenda junta eventos, **entregas de tareas** publicadas y **exámenes en línea** publicados de las clases propias.
   * Hasta **5 recordatorios** por elemento (de "al comenzar" a "1 semana antes"); si el evento, la tarea o el examen se mueve, el aviso se mueve con él.
   * Panel de avisos con contador en el menú y exportación **.ics** (RFC 5545, con alarmas) para el teléfono.
11. **Exámenes en línea:**
   * El titular o la administración arma el examen con preguntas de **opción múltiple**, **verdadero/falso**, **respuesta corta** (varias respuestas aceptadas, sin distinguir mayúsculas ni tildes) y **desarrollo**.
   * Se define ventana de disponibilidad, **duración en minutos**, intentos permitidos (1 a 5), orden mezclado por intento y si el estudiante ve su resultado al entregar.
   * El estudiante presenta con **reloj**; cada respuesta se **guarda sola**. Al agotarse el tiempo se entrega con lo guardado.
   * Lo objetivo se califica solo; el desarrollo lo califica el titular con comentario. Una vez hay intentos, las preguntas y la duración quedan fijas.
   * Si el examen **alimenta un parcial o el acumulativo**, la mejor nota pasa a la libreta con su autoría en la auditoría.
12. **Índice académico:**
   * Promedio de la nota final ponderado por **unidades valorativas**: Σ(nota × UV) ÷ Σ UV, global y por periodo (con acumulado).
   * Niveles: **Excelencia** (≥ 90), **Distinción** (≥ 80), **Satisfactorio** (≥ 70) y **En riesgo** (< 70). Un periodo que no ha terminado se marca como provisional.
   * El estudiante ve solo el suyo; el catedrático, el de las promociones a las que imparte; la administración, el cuadro completo con puesto (los empates comparten puesto).

---

## 3. Puesta en Marcha

Requisitos: Node 22.9 o superior. Para las pruebas del esquema, PostgreSQL 16.

```bash
npm ci
cp .env.example .env
```

Complete la configuración de Clerk y PostgreSQL en `.env` o en las variables seguras del entorno.
Después aplique el esquema y arranque:

```bash
npm run migrar
npm run dev
```

La plataforma queda disponible en `http://localhost:8080`. Las variables de `.env` se describen en
el [manual de procedimientos](docs/manual.md#2-variables-de-entorno).

| Configuración | Comportamiento |
| --- | --- |
| Sin llaves de Clerk | **Acceso cerrado.** No se puede entrar ni seleccionar un rol localmente. |
| Con llaves de Clerk | Inicio de sesión real, rol asignado por el servidor, datos en PostgreSQL y conexión con Moodle e INFOP. |

Todo cambio pasa por la compuerta de calidad antes de integrarse:

```bash
npm run verificar
```

Antes de dirigir tráfico a una versión nueva, se comprueba el entorno real al que se publica
(configuración, cifrado de la conexión, rol sin privilegios y versión del esquema):

```bash
npm run comprobar:despliegue
```

Y antes de levantar el Moodle institucional sobre la rama estable, se comprueba que su base de datos
no arrastre el esquema de una rama de desarrollo, porque Moodle no baja de versión:

```bash
npm run comprobar:moodle-base
```

Esto va **antes** que `npm run comprobar:moodle`, que interroga al sitio ya levantado: si el esquema
está por delante, el sitio no arranca y no hay API a la que preguntar.

Las presentaciones a clientes usan una cuenta real de Clerk con datos de una institución de
demostración. No existe un formulario alternativo para omitir la autenticación. El nombre de la
bienvenida procede de la sesión verificada y el recorrido guiado explica las herramientas del perfil.

El despliegue incluye balanceador, dos instancias web, cuotas compartidas en PostgreSQL y respaldos
programados. La aplicación usa un rol de base de datos sin privilegios de administración.
Véase [operación y recuperación](docs/operacion.md) para configurar y verificar el despliegue real.

---

## 4. Despliegue

```bash
cp .env.example .env
docker compose up -d --build
```

Al arrancar, el contenedor aplica las migraciones de `database/migraciones/` y después inicia el
servidor en el puerto `8080`. En producción se publica detrás de un proxy inverso con HTTPS.

La vista web estática se publica en GitHub Pages desde `public/`.

---

## 5. Observabilidad y Resiliencia

* **Registro estructurado:** una línea JSON por evento, con `x-peticion-id` en toda respuesta que
  atiende la aplicación, para correlacionar el acceso y el error de una misma petición. Las
  credenciales, cookies, tokens, DNI y correos se redactan antes de serializar, incluido el mensaje
  de un error. Las respuestas que emite Node sin llegar a Express (el `408` por cabeceras
  incompletas) quedan fuera del registro.
* **Límites de tiempo HTTP:** `keepAlive`, cabeceras y petición completa, con el intervalo de revisión
  de conexiones derivado de ellos para que el corte se aplique de verdad. Solo rigen donde el proceso
  es dueño del servidor HTTP: **en el despliegue sin estado de Vercel no aplican.**
* **Reintentos con espera exponencial:** en las lecturas a plataformas externas y en la espera a que
  la base de datos arranque. Nunca al enviar credenciales.
* **Seguridad en el pipeline:** CodeQL (`security-extended`), revisión de dependencias en cada PR,
  `npm audit`, búsqueda de secretos y actualizaciones automáticas con Dependabot.

Los detalles operativos están en [`docs/operacion.md`](docs/operacion.md).

## 6. Documentación

* [Manual de procedimientos](docs/manual.md): entorno, variables, verificación, estilo del código,
  archivos derivados y despliegue.
* [Clerk en producción](docs/clerk-produccion.md): instancia de producción, DNS, llaves y comprobación.
