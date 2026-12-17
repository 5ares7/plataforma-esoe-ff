'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { crearBaseDePrueba, URL_ADMIN } = require('./ayuda');

const sinBase = { skip: URL_ADMIN ? false : 'PRUEBAS_DATABASE_URL no definida' };

async function sembrar(db) {
  const fila = async (sql, parametros) => (await db.consultar(sql, parametros)).rows[0].id;
  const institucionId = await fila(
    `INSERT INTO instituciones (codigo, siglas, nombre, tipo)
     VALUES ('ESOE-ARC', 'ESOEX', 'Escuela de prueba de archivos', 'ESCUELA_MILITAR') RETURNING id`);
  const otraInstitucionId = await fila(
    `INSERT INTO instituciones (codigo, siglas, nombre, tipo)
     VALUES ('OTRA-ARC', 'OTRAX', 'Otra institucion', 'ESCUELA_MILITAR') RETURNING id`);
  const periodoId = await fila(
    `INSERT INTO periodos_lectivos (institucion_id, codigo, nombre, modalidad, fecha_inicio, fecha_fin)
     VALUES ($1, 'P-ARC', 'Periodo', 'SEMESTRAL', '2026-01-01', '2026-06-30') RETURNING id`, [institucionId]);
  const promocionId = await fila(
    `INSERT INTO promociones (institucion_id, codigo, nombre, anio_ingreso, anio_egreso)
     VALUES ($1, 'PR-ARC', 'Promocion', 2026, 2028) RETURNING id`, [institucionId]);
  const materiaId = await fila(
    `INSERT INTO materias (institucion_id, codigo, nombre) VALUES ($1, 'MAT-ARC', 'Materia') RETURNING id`,
    [institucionId]);
  const catedraticoId = await fila(
    `INSERT INTO catedraticos (institucion_id, dni, nombres, apellidos, titulo)
     VALUES ($1, 'DNI-ARC-C', 'Docente', 'Prueba', 'Licenciado') RETURNING id`, [institucionId]);
  const claseId = await fila(
    `INSERT INTO clases (institucion_id, codigo_clase, periodo_id, promocion_id, materia_id, catedratico_id, horario)
     VALUES ($1, 'CL-ARC', $2, $3, $4, $5, 'Lunes 08:00') RETURNING id`,
    [institucionId, periodoId, promocionId, materiaId, catedraticoId]);
  const estudianteId = await fila(
    `INSERT INTO estudiantes (institucion_id, promocion_id, codigo_alumno, dni, nombres, apellidos, fecha_nacimiento)
     VALUES ($1, $2, 'A-ARC', 'DNI-ARC-1', 'Nombre', 'Apellido', '2000-01-01') RETURNING id`,
    [institucionId, promocionId]);
  const cursoId = await fila(
    `INSERT INTO cursos (institucion_id, clase_id, titulo) VALUES ($1, $2, 'Curso') RETURNING id`,
    [institucionId, claseId]);
  const unidadId = await fila(
    `INSERT INTO unidades (institucion_id, curso_id, orden, titulo) VALUES ($1, $2, 1, 'Unidad') RETURNING id`,
    [institucionId, cursoId]);
  const tareaId = await fila(
    `INSERT INTO tareas (institucion_id, curso_id, titulo, instrucciones, fecha_entrega)
     VALUES ($1, $2, 'Tarea', 'Instrucciones', '2026-06-01T00:00:00Z') RETURNING id`, [institucionId, cursoId]);
  const usuarioId = await fila(
    `INSERT INTO usuarios (institucion_id, username, proveedor_id, rol, nombre_completo)
     VALUES ($1, 'docente.arc', 'user_arc_1', 'CATEDRATICO', 'Docente Prueba') RETURNING id`, [institucionId]);
  return { institucionId, otraInstitucionId, unidadId, tareaId, estudianteId, usuarioId };
}

async function crearArchivo(db, s, { destino = 'ENTREGA', listo = true, institucionId = s.institucionId } = {}) {
  const id = crypto.randomUUID();
  const clave = `inst/${institucionId}/${destino.toLowerCase()}/${id}`;
  await db.consultar(
    `INSERT INTO archivos (id, institucion_id, subido_por, destino, clave, nombre_original, tipo_mime, tamano_bytes)
     VALUES ($1, $2, $3, $4, $5, 'informe.pdf', 'application/pdf', 1024)`,
    [id, institucionId, s.usuarioId, destino, clave]);
  if (listo) {
    await db.consultar(`UPDATE archivos SET estado = 'LISTO', confirmado_en = CURRENT_TIMESTAMP WHERE id = $1`, [id]);
  }
  return id;
}

test('archivos: la clave del objeto debe pertenecer a la institucion y al destino', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const id = crypto.randomUUID();
    await assert.rejects(base.db.consultar(
      `INSERT INTO archivos (id, institucion_id, subido_por, destino, clave, nombre_original, tipo_mime, tamano_bytes)
       VALUES ($1, $2, $3, 'ENTREGA', $4, 'a.pdf', 'application/pdf', 10)`,
      [id, s.institucionId, s.usuarioId, `inst/${s.otraInstitucionId}/entrega/${id}`]), /archivos_clave_de_la_institucion/);
    await assert.rejects(base.db.consultar(
      `INSERT INTO archivos (id, institucion_id, subido_por, destino, clave, nombre_original, tipo_mime, tamano_bytes)
       VALUES ($1, $2, $3, 'ENTREGA', $4, 'a.pdf', 'application/pdf', 60000000)`,
      [id, s.institucionId, s.usuarioId, `inst/${s.institucionId}/entrega/${id}`]), /check/);
  } finally {
    await base.cerrar();
  }
});

test('archivos: un archivo confirmado no cambia de estado ni de identidad', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const id = await crearArchivo(base.db, s);
    await assert.rejects(base.db.consultar(
      `UPDATE archivos SET estado = 'RECHAZADO', motivo_rechazo = 'x', confirmado_en = NULL WHERE id = $1`, [id]),
    /no cambia de estado/);
    await assert.rejects(base.db.consultar(`UPDATE archivos SET destino = 'SOPORTE' WHERE id = $1`, [id]),
      /identidad/);
  } finally {
    await base.cerrar();
  }
});

test('archivos: solo se enlaza un archivo listo y subido para ese destino', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const pendiente = await crearArchivo(base.db, s, { destino: 'CONTENIDO', listo: false });
    const deEntrega = await crearArchivo(base.db, s, { destino: 'ENTREGA' });
    const listo = await crearArchivo(base.db, s, { destino: 'CONTENIDO' });
    const insertar = (archivoId, orden) => base.db.consultar(
      `INSERT INTO contenidos (institucion_id, unidad_id, orden, titulo, tipo, archivo_id)
       VALUES ($1, $2, $3, 'Lectura', 'DOCUMENTO', $4)`, [s.institucionId, s.unidadId, orden, archivoId]);
    await assert.rejects(insertar(pendiente, 1), /no esta listo/);
    await assert.rejects(insertar(deEntrega, 1), /otro destino/);
    await insertar(listo, 1);
    await assert.rejects(base.db.consultar(
      `INSERT INTO contenidos (institucion_id, unidad_id, orden, titulo, tipo, url, archivo_id)
       VALUES ($1, $2, 2, 'Doble', 'DOCUMENTO', 'https://ejemplo.org/a.pdf', $3)`,
      [s.institucionId, s.unidadId, await crearArchivo(base.db, s, { destino: 'CONTENIDO' })]),
    /contenidos_cuerpo_o_url/);
    await base.db.consultar(
      `INSERT INTO contenidos (institucion_id, unidad_id, orden, titulo, tipo, url)
       VALUES ($1, $2, 3, 'Enlace', 'DOCUMENTO', 'https://ejemplo.org/a.pdf')`, [s.institucionId, s.unidadId]);
  } finally {
    await base.cerrar();
  }
});

test('archivos: una entrega enviada puede llevar solo archivos y no se queda vacia', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const entregaId = (await base.db.consultar(
      `INSERT INTO entregas (institucion_id, tarea_id, estudiante_id) VALUES ($1, $2, $3) RETURNING id`,
      [s.institucionId, s.tareaId, s.estudianteId])).rows[0].id;
    await assert.rejects(base.db.consultar(
      `UPDATE entregas SET estado = 'ENTREGADA', entregada_en = CURRENT_TIMESTAMP WHERE id = $1`, [entregaId]),
    /entregas_con_contenido/);
    const archivoId = await crearArchivo(base.db, s);
    await base.db.consultar(
      `INSERT INTO entregas_archivos (entrega_id, archivo_id, institucion_id) VALUES ($1, $2, $3)`,
      [entregaId, archivoId, s.institucionId]);
    await base.db.consultar(
      `UPDATE entregas SET estado = 'ENTREGADA', entregada_en = CURRENT_TIMESTAMP WHERE id = $1`, [entregaId]);
    const { rows } = await base.db.consultar(`SELECT archivos_adjuntos FROM entregas WHERE id = $1`, [entregaId]);
    assert.equal(rows[0].archivos_adjuntos, 1);
    await assert.rejects(base.db.consultar(`DELETE FROM entregas_archivos WHERE entrega_id = $1`, [entregaId]),
      /entregas_con_contenido/);
  } finally {
    await base.cerrar();
  }
});

test('archivos: una entrega admite hasta cinco archivos', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const entregaId = (await base.db.consultar(
      `INSERT INTO entregas (institucion_id, tarea_id, estudiante_id) VALUES ($1, $2, $3) RETURNING id`,
      [s.institucionId, s.tareaId, s.estudianteId])).rows[0].id;
    const enlazar = async () => base.db.consultar(
      `INSERT INTO entregas_archivos (entrega_id, archivo_id, institucion_id) VALUES ($1, $2, $3)`,
      [entregaId, await crearArchivo(base.db, s), s.institucionId]);
    for (let i = 0; i < 5; i += 1) await enlazar();
    await assert.rejects(enlazar(), /archivos_adjuntos/);
  } finally {
    await base.cerrar();
  }
});

test('correo: la cola no admite dos avisos con la misma clave', sinBase, async () => {
  const base = await crearBaseDePrueba();
  try {
    const s = await sembrar(base.db);
    const encolar = () => base.db.consultar(
      `INSERT INTO correos_salientes (institucion_id, usuario_id, categoria, plantilla, clave_unica)
       VALUES ($1, $2, 'calendario', 'recordatorio_evento', 'recordatorio:1')
       ON CONFLICT (clave_unica) DO NOTHING RETURNING id`, [s.institucionId, s.usuarioId]);
    assert.equal((await encolar()).rows.length, 1);
    assert.equal((await encolar()).rows.length, 0);
    await assert.rejects(base.db.consultar(
      `INSERT INTO correos_salientes (institucion_id, usuario_id, categoria, plantilla, clave_unica)
       VALUES ($1, $2, 'publicidad', 'oferta', 'x:1')`, [s.institucionId, s.usuarioId]), /check/);
  } finally {
    await base.cerrar();
  }
});
