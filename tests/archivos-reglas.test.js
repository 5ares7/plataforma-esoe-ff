'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const reglas = require('../src/archivos/reglas');
const { componer, escapar } = require('../src/correo/plantillas');
const { firmarBaja, verificarBaja, siguienteEspera, MAXIMO_INTENTOS } = require('../src/correo/cola');

const PDF = 'application/pdf';
const INST = '3f1c2a4e-1b2c-4d3e-8f9a-0b1c2d3e4f5a';
const ID = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';

test('archivos: acepta un PDF de entrega dentro del limite', () => {
  const r = reglas.validarSolicitud({ destino: 'ENTREGA', nombre: 'Informe final.pdf', tipo: PDF, tamano: 2048 });
  assert.deepEqual(r, { nombre: 'Informe final.pdf', tipo: PDF, tamano: 2048, extension: 'pdf' });
});

test('archivos: rechaza destino, extension, tipo y tamano fuera de regla', () => {
  assert.match(reglas.validarSolicitud({ destino: 'OTRO', nombre: 'a.pdf', tipo: PDF, tamano: 1 }).error, /destino/);
  assert.match(reglas.validarSolicitud({ destino: 'SOPORTE', nombre: 'a.zip', tipo: 'application/zip', tamano: 1 }).error, /Solo se admiten/);
  assert.match(reglas.validarSolicitud({ destino: 'ENTREGA', nombre: 'a.pdf', tipo: 'text/html', tamano: 1 }).error, /no coincide/);
  assert.match(reglas.validarSolicitud({ destino: 'ENTREGA', nombre: 'a.pdf', tipo: PDF, tamano: 0 }).error, /vacio/);
  assert.match(reglas.validarSolicitud({ destino: 'SOPORTE', nombre: 'a.pdf', tipo: PDF, tamano: 11 * 1024 * 1024 }).error, /10 MB/);
  assert.match(reglas.validarSolicitud({ destino: 'ENTREGA', nombre: 'pagina.html', tipo: 'text/html', tamano: 5 }).error, /Solo se admiten/);
});

test('archivos: el nombre pierde rutas, controles y caracteres peligrosos', () => {
  assert.equal(reglas.sanearNombre('..\\..\\etc/pass"wd<1>.pdf'), 'passwd1.pdf');
  assert.equal(reglas.sanearNombre('...oculto.pdf'), 'oculto.pdf');
  assert.equal(reglas.sanearNombre('  mi\n  tarea .pdf '), 'mi tarea .pdf');
  const largo = reglas.sanearNombre(`${'a'.repeat(300)}.docx`);
  assert.equal(largo.length, 200);
  assert.ok(largo.endsWith('.docx'));
});

test('archivos: la firma real del contenido debe coincidir con la extension', () => {
  const pdf = Buffer.from('%PDF-1.7\n');
  const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14]);
  const esperado = { nombre: 'a.pdf', tipo: PDF, tamano: pdf.length };
  assert.deepEqual(reglas.inspeccionar({ esperado, encontrado: { tamano: pdf.length, tipo: PDF, inicio: pdf } }), { valido: true });
  assert.match(reglas.inspeccionar({ esperado, encontrado: { tamano: 3, tipo: PDF, inicio: pdf } }).motivo, /tamano/);
  assert.match(reglas.inspeccionar({ esperado, encontrado: { tamano: pdf.length, tipo: PDF, inicio: zip } }).motivo, /contenido/);
  assert.match(reglas.inspeccionar({ esperado, encontrado: null }).motivo, /no llego/);
  assert.equal(reglas.firmaCoincide('docx', zip), true);
  assert.equal(reglas.firmaCoincide('png', Buffer.from('<svg>')), false);
});

test('archivos: la clave del objeto se arma solo con identificadores', () => {
  assert.equal(reglas.claveDe({ institucionId: INST, destino: 'ENTREGA', id: ID }), `inst/${INST}/entrega/${ID}`);
  assert.throws(() => reglas.claveDe({ institucionId: '../x', destino: 'ENTREGA', id: ID }), TypeError);
});

test('archivos: la descarga siempre es adjunto con nombre seguro', () => {
  const d = reglas.disposicion('Evaluación "final".pdf');
  assert.match(d, /^attachment; filename="Evaluacion final\.pdf"; filename\*=UTF-8''Evaluaci%C3%B3n%20final\.pdf$/);
});

test('correo: las plantillas escapan los datos y enlazan a la plataforma', () => {
  const m = componer('recordatorio_tarea', { titulo: '<script>x</script>', momento: '2026-12-20T15:00:00Z' },
    { origen: 'https://esoe.example', institucion: 'ESOE', enlaceBaja: 'https://esoe.example/api/correo/baja?u=1' });
  assert.ok(!m.html.includes('<script>'));
  assert.ok(m.html.includes('&lt;script&gt;'));
  assert.match(m.texto, /https:\/\/esoe\.example\/#aula/);
  assert.match(m.texto, /dejar de recibir/);
  assert.match(m.asunto, /^Entrega pendiente:/);
  assert.equal(escapar(`"'&`), '&quot;&#39;&amp;');
  assert.throws(() => componer('desconocida', {}, { origen: 'https://esoe.example' }), TypeError);
});

test('correo: el aviso de calificacion no lleva la nota', () => {
  const m = componer('entrega_calificada', { curso: 'Topografia I', tarea: 'Levantamiento', nota: 95 },
    { origen: 'https://esoe.example' });
  assert.ok(!m.texto.includes('95'));
  assert.ok(!m.html.includes('95'));
});

test('correo: el enlace de baja se firma y no se puede falsificar', () => {
  const clave = 'c'.repeat(64);
  const firma = firmarBaja(clave, 'u1', 'calendario');
  assert.equal(verificarBaja(clave, 'u1', 'calendario', firma), true);
  assert.equal(verificarBaja(clave, 'u2', 'calendario', firma), false);
  assert.equal(verificarBaja(clave, 'u1', 'soporte', firma), false);
  assert.equal(verificarBaja(clave, 'u1', 'calendario', undefined), false);
});

test('correo: los reintentos esperan cada vez mas y luego se rinden', () => {
  const esperas = [];
  for (let i = 1; i <= MAXIMO_INTENTOS; i += 1) esperas.push(siguienteEspera(i));
  assert.deepEqual(esperas, [1, 5, 30, 120, null]);
});
