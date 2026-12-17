'use strict';

const MB = 1024 * 1024;

const TIPOS = Object.freeze({
  pdf: { mime: 'application/pdf', firma: 'pdf' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', firma: 'zip' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', firma: 'zip' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', firma: 'zip' },
  png: { mime: 'image/png', firma: 'png' },
  jpg: { mime: 'image/jpeg', firma: 'jpg' },
  jpeg: { mime: 'image/jpeg', firma: 'jpg' },
  zip: { mime: 'application/zip', firma: 'zip' }
});

const DESTINOS = Object.freeze({
  CONTENIDO: { maximo: 50 * MB, extensiones: ['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'jpeg'] },
  ENTREGA: { maximo: 25 * MB, extensiones: ['pdf', 'docx', 'xlsx', 'pptx', 'png', 'jpg', 'jpeg', 'zip'] },
  SOPORTE: { maximo: 10 * MB, extensiones: ['pdf', 'png', 'jpg', 'jpeg'] }
});

const FIRMAS = Object.freeze({
  pdf: [[0x25, 0x50, 0x44, 0x46, 0x2d]],
  png: [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  jpg: [[0xff, 0xd8, 0xff]],
  zip: [[0x50, 0x4b, 0x03, 0x04]]
});

const BYTES_A_INSPECCIONAR = 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function extensionDe(nombre) {
  const punto = nombre.lastIndexOf('.');
  return punto < 1 ? '' : nombre.slice(punto + 1).toLowerCase();
}

function sanearNombre(nombre) {
  if (typeof nombre !== 'string') return '';
  const base = nombre.normalize('NFC').split(/[\\/]/).pop()
    .split('').filter((c) => c.charCodeAt(0) > 0x1f && c.charCodeAt(0) !== 0x7f && !'"<>|:*?'.includes(c)).join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  if (base.length <= 200) return base;
  const ext = extensionDe(base);
  const sufijo = ext ? `.${ext}` : '';
  return base.slice(0, 200 - sufijo.length) + sufijo;
}

function validarSolicitud({ destino, nombre, tipo, tamano }) {
  const reglas = DESTINOS[destino];
  if (!reglas) return { error: 'El destino del archivo no es valido.' };
  const limpio = sanearNombre(nombre);
  if (!limpio) return { error: 'El nombre del archivo no es valido.' };
  const ext = extensionDe(limpio);
  if (!reglas.extensiones.includes(ext)) {
    return { error: `Solo se admiten archivos ${reglas.extensiones.filter((e) => e !== 'jpeg').join(', ').toUpperCase()}.` };
  }
  if (tipo !== TIPOS[ext].mime) return { error: 'El tipo del archivo no coincide con su extension.' };
  if (!Number.isSafeInteger(tamano) || tamano <= 0) return { error: 'El archivo esta vacio.' };
  if (tamano > reglas.maximo) return { error: `El archivo supera el maximo de ${reglas.maximo / MB} MB.` };
  return { nombre: limpio, tipo, tamano, extension: ext };
}

function empiezaCon(bytes, firma) {
  return bytes.length >= firma.length && firma.every((b, i) => bytes[i] === b);
}

function firmaCoincide(extension, bytes) {
  const tipo = TIPOS[extension];
  if (!tipo || !bytes) return false;
  return FIRMAS[tipo.firma].some((firma) => empiezaCon(bytes, firma));
}

function inspeccionar({ esperado, encontrado }) {
  if (!encontrado) return { valido: false, motivo: 'El archivo no llego al almacenamiento.' };
  if (encontrado.tamano !== esperado.tamano) return { valido: false, motivo: 'El tamano subido no coincide con el declarado.' };
  if (encontrado.tipo && encontrado.tipo !== esperado.tipo) return { valido: false, motivo: 'El tipo subido no coincide con el declarado.' };
  if (!firmaCoincide(extensionDe(esperado.nombre), encontrado.inicio)) {
    return { valido: false, motivo: 'El contenido no corresponde al tipo de archivo.' };
  }
  return { valido: true };
}

function claveDe({ institucionId, destino, id }) {
  if (!UUID.test(institucionId) || !UUID.test(id) || !DESTINOS[destino]) {
    throw new TypeError('Datos invalidos para la clave del archivo.');
  }
  return `inst/${institucionId}/${destino.toLowerCase()}/${id}`;
}

function disposicion(nombre) {
  const limpio = sanearNombre(nombre) || 'archivo';
  const ascii = limpio.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/[\\"]/g, '') || 'archivo';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(limpio)}`;
}

module.exports = {
  BYTES_A_INSPECCIONAR, DESTINOS, TIPOS,
  claveDe, disposicion, extensionDe, firmaCoincide, inspeccionar, sanearNombre, validarSolicitud
};
