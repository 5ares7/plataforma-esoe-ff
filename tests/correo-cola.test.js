'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { crearBaseDePrueba, URL_ADMIN } = require('./ayuda');
const cola = require('../src/correo/cola');
const { crearProveedorEnMemoria } = require('../src/correo/memoria');

const sinBase = { skip: URL_ADMIN ? false : 'PRUEBAS_DATABASE_URL no definida' };
const ORIGEN = 'https://esoe.pruebas.example';

async function sembrar(db) {
  const fila = async (sql, p) => (await db.consultar(sql, p)).rows[0].id;
  const institucionId = await fila(
    `INSERT INTO instituciones (codigo, siglas, nombre, tipo)
     VALUES ('ESOE-COR', 'ESOEC', 'Escuela de prueba de correo', 'ESCUELA_MILITAR') RETURNING id`);
  const catedraticoId = await fila(
    `INSERT INTO catedraticos (institucion_id, dni, nombres, apellidos, titulo, correo)
     VALUES ($1, 'DNI-COR-C', 'Docente', 'Prueba', 'Licenciado', 'Docente@Institucion.example') RETURNING id`,
    [institucionId]);
  const usuarioId = await fila(
    `INSERT INTO usuarios (institucion_id, username, proveedor_id, rol, nombre_completo, referencia_id)
     VALUES ($1, 'docente.cor', 'user_cor_1', 'CATEDRATICO', 'Docente Prueba', $2) RETURNING id`,
    [institucionId, catedraticoId]);
  const sinCorreoId = await fila(
    `INSERT INTO usuarios (institucion_id, username, proveedor_id, rol, nombre_completo)
     VALUES ($1, 'admin.cor', 'user_cor_2', 'ADMIN', 'Admin Prueba') RETURNING id`, [institucionId]);
  return { institucionId, usuarioId, sinCorreoId };
}

function opciones(db, proveedor) {
  return {
    db, proveedor, origen: ORIGEN, claveFirma: 'f'.repeat(64), remitente: 'Plataforma <avisos@esoe.example>',
    destinatarioDe: (c) => cola.destinatarioDesdeLaBase(db.consultar, c)
  };
}

test('correo: se encola una sola vez, se envia y se resuelve la direccion del catedratico', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const aviso = { institucionId: s.institucionId, usuarioId: s.usuarioId, categoria: 'soporte',
      plantilla: 'soporte_respuesta', datos: { folio: 'SOP-1' }, claveUnica: 'soporte:1:respuesta:1' };
    assert.ok(await cola.encolar(base.db.consultar, aviso));
    assert.equal(await cola.encolar(base.db.consultar, aviso), null);

    const proveedor = crearProveedorEnMemoria();
    const r = await cola.despachar(opciones(base.db, proveedor));
    assert.deepEqual(r, { enviados: 1, reintentos: 0, fallidos: 0, descartados: 0 });
    assert.equal(proveedor.enviados[0].para, 'docente@institucion.example');
    assert.equal(proveedor.enviados[0].claveIdempotencia, 'soporte:1:respuesta:1');
    assert.match(proveedor.enviados[0].texto, /api\/correo\/baja/);

    const { rows } = await base.db.consultar(`SELECT estado, enviado_en FROM correos_salientes`);
    assert.equal(rows[0].estado, 'ENVIADO');
    assert.deepEqual(await cola.despachar(opciones(base.db, proveedor)),
      { enviados: 0, reintentos: 0, fallidos: 0, descartados: 0 });
  } finally {
    await base.cerrar();
  }
});

test('correo: respeta la preferencia de no recibir y descarta cuentas sin direccion', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    await base.db.consultar(
      `INSERT INTO preferencias_correo (usuario_id, categoria, activo) VALUES ($1, 'calendario', FALSE)`, [s.usuarioId]);
    assert.equal(await cola.encolar(base.db.consultar, { institucionId: s.institucionId, usuarioId: s.usuarioId,
      categoria: 'calendario', plantilla: 'recordatorio_evento', claveUnica: 'r:1' }), null);
    await cola.encolar(base.db.consultar, { institucionId: s.institucionId, usuarioId: s.sinCorreoId,
      categoria: 'soporte', plantilla: 'soporte_estado', datos: { folio: 'S', estado: 'RESUELTA' }, claveUnica: 'r:2' });
    const r = await cola.despachar(opciones(base.db, crearProveedorEnMemoria()));
    assert.equal(r.descartados, 1);
    const { rows } = await base.db.consultar(`SELECT estado, ultimo_error FROM correos_salientes`);
    assert.equal(rows[0].estado, 'DESCARTADO');
    assert.match(rows[0].ultimo_error, /Sin direccion/);
  } finally {
    await base.cerrar();
  }
});

test('correo: un fallo temporal reprograma y uno definitivo marca fallido', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    for (const clave of ['t:1', 'd:1']) {
      await cola.encolar(base.db.consultar, { institucionId: s.institucionId, usuarioId: s.usuarioId,
        categoria: 'soporte', plantilla: 'soporte_respuesta', datos: { folio: clave }, claveUnica: clave });
    }
    const proveedor = crearProveedorEnMemoria({
      fallar: (m) => (m.claveIdempotencia === 'd:1'
        ? Object.assign(new Error('direccion rechazada'), { definitivo: true })
        : new Error('servicio no disponible'))
    });
    const r = await cola.despachar(opciones(base.db, proveedor));
    assert.deepEqual(r, { enviados: 0, reintentos: 1, fallidos: 1, descartados: 0 });
    const { rows } = await base.db.consultar(
      `SELECT clave_unica, estado, intentos, proximo_intento > CURRENT_TIMESTAMP AS diferido
         FROM correos_salientes ORDER BY clave_unica`);
    assert.deepEqual(rows.map((f) => [f.clave_unica, f.estado, f.intentos, f.diferido]),
      [['d:1', 'FALLIDO', 1, false], ['t:1', 'PENDIENTE', 1, true]]);
  } finally {
    await base.cerrar();
  }
});

test('correo: dos despachadores a la vez no toman el mismo correo', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    for (let i = 0; i < 6; i += 1) {
      await cola.encolar(base.db.consultar, { institucionId: s.institucionId, usuarioId: s.usuarioId,
        categoria: 'soporte', plantilla: 'soporte_respuesta', datos: { folio: `F${i}` }, claveUnica: `p:${i}` });
    }
    const [a, b] = await Promise.all([cola.tomarLote(base.db.consultar, 4), cola.tomarLote(base.db.consultar, 4)]);
    const ids = [...a, ...b].map((c) => c.id);
    assert.equal(ids.length, 6);
    assert.equal(new Set(ids).size, 6);
  } finally {
    await base.cerrar();
  }
});

test('correo: los recordatorios vencidos se encolan una vez y los viejos se ignoran', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const evento = async (horas) => (await base.db.consultar(
      `INSERT INTO eventos_calendario (institucion_id, creado_por, titulo, inicia_en)
       VALUES ($1, $2, 'Formacion general', CURRENT_TIMESTAMP + make_interval(hours => $3)) RETURNING id`,
      [s.institucionId, s.usuarioId, horas])).rows[0].id;
    const recordar = async (eventoId, minutos) => base.db.consultar(
      `INSERT INTO recordatorios_calendario (institucion_id, usuario_id, evento_id, minutos_antes)
       VALUES ($1, $2, $3, $4)`, [s.institucionId, s.usuarioId, eventoId, minutos]);
    await recordar(await evento(1), 120);
    await recordar(await evento(-48), 0);
    await recordar(await evento(5), 60);
    assert.equal(await cola.encolarRecordatoriosVencidos(base.db.consultar), 1);
    assert.equal(await cola.encolarRecordatoriosVencidos(base.db.consultar), 0);
    const { rows } = await base.db.consultar(`SELECT plantilla, datos FROM correos_salientes`);
    assert.equal(rows[0].plantilla, 'recordatorio_evento');
    assert.equal(rows[0].datos.titulo, 'Formacion general');
  } finally {
    await base.cerrar();
  }
});
