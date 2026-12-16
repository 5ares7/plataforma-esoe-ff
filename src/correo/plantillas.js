'use strict';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapar(valor) {
  return String(valor ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function corto(valor, maximo = 150) {
  const texto = String(valor ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  return texto.length > maximo ? `${texto.slice(0, maximo - 1)}…` : texto;
}

function fechaLocal(iso, zona) {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '';
  return new Intl.DateTimeFormat('es-HN', {
    dateStyle: 'full', timeStyle: 'short', timeZone: zona || 'America/Tegucigalpa'
  }).format(fecha);
}

const PLANTILLAS = Object.freeze({
  recordatorio_evento: (d) => ({
    asunto: `Recordatorio: ${corto(d.titulo, 90)}`,
    lineas: [`Tienes programado "${corto(d.titulo)}".`, d.momento ? `Fecha: ${fechaLocal(d.momento, d.zona)}.` : null],
    accion: { texto: 'Ver en el calendario', ruta: '/#calendario' }
  }),
  recordatorio_tarea: (d) => ({
    asunto: `Entrega pendiente: ${corto(d.titulo, 90)}`,
    lineas: [`La tarea "${corto(d.titulo)}" vence pronto.`, d.momento ? `Fecha limite: ${fechaLocal(d.momento, d.zona)}.` : null],
    accion: { texto: 'Ir a la tarea', ruta: '/#aula' }
  }),
  recordatorio_examen: (d) => ({
    asunto: `Examen proximo: ${corto(d.titulo, 90)}`,
    lineas: [`El examen "${corto(d.titulo)}" se abre pronto.`, d.momento ? `Disponible desde: ${fechaLocal(d.momento, d.zona)}.` : null],
    accion: { texto: 'Ver el examen', ruta: '/#aula' }
  }),
  soporte_respuesta: (d) => ({
    asunto: `Nueva respuesta en tu solicitud ${corto(d.folio, 30)}`,
    lineas: ['Hay una respuesta nueva en tu solicitud de soporte.'],
    accion: { texto: 'Ver la solicitud', ruta: '/#soporte' }
  }),
  soporte_estado: (d) => ({
    asunto: `Tu solicitud ${corto(d.folio, 30)} cambio de estado`,
    lineas: [`El estado de tu solicitud ahora es: ${corto(d.estado, 30)}.`],
    accion: { texto: 'Ver la solicitud', ruta: '/#soporte' }
  }),
  entrega_calificada: (d) => ({
    asunto: `Tu entrega de ${corto(d.curso, 80)} fue calificada`,
    lineas: [`La tarea "${corto(d.tarea)}" ya tiene calificacion.`],
    accion: { texto: 'Ver la calificacion', ruta: '/#aula' }
  })
});

function componer(plantilla, datos, { origen, enlaceBaja, institucion }) {
  const fabrica = PLANTILLAS[plantilla];
  if (!fabrica) throw new TypeError(`Plantilla de correo desconocida: ${plantilla}`);
  const { asunto, lineas, accion } = fabrica(datos || {});
  const cuerpo = lineas.filter(Boolean);
  const enlace = new URL(accion.ruta, origen).toString();
  const firma = institucion ? corto(institucion, 120) : 'Plataforma academica';
  const texto = [
    ...cuerpo, '', `${accion.texto}: ${enlace}`, '', firma,
    enlaceBaja ? `Para dejar de recibir estos avisos: ${enlaceBaja}` : null
  ].filter((l) => l !== null).join('\n');
  const html = [
    '<!doctype html><html lang="es"><body style="font-family:Arial,sans-serif;line-height:1.5">',
    ...cuerpo.map((l) => `<p>${escapar(l)}</p>`),
    `<p><a href="${escapar(enlace)}">${escapar(accion.texto)}</a></p>`,
    `<p style="font-size:12px">${escapar(firma)}</p>`,
    enlaceBaja ? `<p style="font-size:12px"><a href="${escapar(enlaceBaja)}">Dejar de recibir estos avisos</a></p>` : '',
    '</body></html>'
  ].join('');
  return { asunto: corto(asunto, 150), texto, html };
}

module.exports = { PLANTILLAS, componer, escapar };
