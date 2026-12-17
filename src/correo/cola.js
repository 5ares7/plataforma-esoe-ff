'use strict';

const crypto = require('node:crypto');
const { componer } = require('./plantillas');

const CATEGORIAS = Object.freeze(['calendario', 'soporte', 'calificaciones']);
const ESPERAS_MINUTOS = Object.freeze([1, 5, 30, 120, 720]);
const MAXIMO_INTENTOS = ESPERAS_MINUTOS.length;
const RESERVA_SEGUNDOS = 300;
const ANTIGUEDAD_MAXIMA_RECORDATORIO_HORAS = 24;

function siguienteEspera(intentos) {
  if (intentos >= MAXIMO_INTENTOS) return null;
  return ESPERAS_MINUTOS[Math.max(0, intentos - 1)];
}

async function encolar(consultar, { institucionId, usuarioId, categoria, plantilla, datos = {}, claveUnica }) {
  if (!CATEGORIAS.includes(categoria)) throw new TypeError('Categoria de correo no valida.');
  const { rows } = await consultar(
    `INSERT INTO correos_salientes (institucion_id, usuario_id, categoria, plantilla, datos, clave_unica)
     SELECT $1::uuid, $2::uuid, $3::varchar, $4::varchar, $5::jsonb, $6::varchar
      WHERE NOT EXISTS (SELECT 1 FROM preferencias_correo
                         WHERE usuario_id = $2::uuid AND categoria = $3::varchar AND NOT activo)
     ON CONFLICT (clave_unica) DO NOTHING
     RETURNING id`,
    [institucionId, usuarioId, categoria, plantilla, JSON.stringify(datos), claveUnica]);
  return rows[0]?.id || null;
}

async function encolarRecordatoriosVencidos(consultar) {
  const { rowCount } = await consultar(
    `INSERT INTO correos_salientes (institucion_id, usuario_id, categoria, plantilla, datos, clave_unica)
     SELECT r.institucion_id, r.usuario_id, 'calendario',
            CASE WHEN r.evento_id IS NOT NULL THEN 'recordatorio_evento'
                 WHEN r.tarea_id IS NOT NULL THEN 'recordatorio_tarea'
                 ELSE 'recordatorio_examen' END,
            jsonb_build_object('titulo', COALESCE(e.titulo, t.titulo, x.titulo),
                               'momento', COALESCE(e.inicia_en, t.fecha_entrega, x.disponible_desde)),
            'recordatorio:' || r.id || ':' || extract(epoch FROM r.avisar_en)::bigint
       FROM recordatorios_calendario r
       LEFT JOIN eventos_calendario e ON e.id = r.evento_id
       LEFT JOIN tareas t ON t.id = r.tarea_id
       LEFT JOIN examenes x ON x.id = r.examen_id
      WHERE r.descartado_en IS NULL
        AND r.avisar_en <= CURRENT_TIMESTAMP
        AND r.avisar_en > CURRENT_TIMESTAMP - make_interval(hours => $1)
        AND NOT EXISTS (SELECT 1 FROM preferencias_correo p
                         WHERE p.usuario_id = r.usuario_id AND p.categoria = 'calendario' AND NOT p.activo)
     ON CONFLICT (clave_unica) DO NOTHING`,
    [ANTIGUEDAD_MAXIMA_RECORDATORIO_HORAS]);
  return rowCount;
}

async function tomarLote(consultar, limite) {
  const { rows } = await consultar(
    `UPDATE correos_salientes c
        SET intentos = c.intentos + 1,
            tomado_hasta = CURRENT_TIMESTAMP + make_interval(secs => $2)
      WHERE c.id IN (SELECT id FROM correos_salientes
                      WHERE estado = 'PENDIENTE' AND proximo_intento <= CURRENT_TIMESTAMP
                        AND (tomado_hasta IS NULL OR tomado_hasta < CURRENT_TIMESTAMP)
                      ORDER BY proximo_intento
                      LIMIT $1
                      FOR UPDATE SKIP LOCKED)
      RETURNING c.id, c.institucion_id, c.usuario_id, c.categoria, c.plantilla, c.datos, c.clave_unica, c.intentos`,
    [limite, RESERVA_SEGUNDOS]);
  return rows;
}

function firmarBaja(clave, usuarioId, categoria) {
  return crypto.createHmac('sha256', clave).update(`baja:${usuarioId}:${categoria}`).digest('base64url');
}

function verificarBaja(clave, usuarioId, categoria, firma) {
  if (typeof firma !== 'string') return false;
  const esperada = Buffer.from(firmarBaja(clave, usuarioId, categoria));
  const recibida = Buffer.from(firma);
  return esperada.length === recibida.length && crypto.timingSafeEqual(esperada, recibida);
}

function enlaceDeBaja({ origen, claveFirma }, usuarioId, categoria) {
  if (!claveFirma) return null;
  const url = new URL('/api/correo/baja', origen);
  url.searchParams.set('u', usuarioId);
  url.searchParams.set('c', categoria);
  url.searchParams.set('f', firmarBaja(claveFirma, usuarioId, categoria));
  return url.toString();
}

function resumirError(error) {
  return String(error?.message || error || 'error desconocido').replace(/\s+/g, ' ').slice(0, 300);
}

async function despachar({ db, proveedor, destinatarioDe, origen, claveFirma, remitente, limite = 25 }) {
  const lote = await tomarLote(db.consultar, limite);
  const resumen = { enviados: 0, reintentos: 0, fallidos: 0, descartados: 0 };
  for (const correo of lote) {
    const destino = await destinatarioDe(correo);
    if (!destino?.direccion) {
      await db.consultar(
        `UPDATE correos_salientes SET estado = 'DESCARTADO', tomado_hasta = NULL, ultimo_error = $2 WHERE id = $1`,
        [correo.id, destino?.motivo || 'Sin direccion de correo disponible.']);
      resumen.descartados += 1;
      continue;
    }
    try {
      const mensaje = componer(correo.plantilla, correo.datos, {
        origen, institucion: destino.institucion,
        enlaceBaja: enlaceDeBaja({ origen, claveFirma }, correo.usuario_id, correo.categoria)
      });
      const { id } = await proveedor.enviar({
        de: remitente, para: destino.direccion, ...mensaje, claveIdempotencia: correo.clave_unica
      });
      await db.consultar(
        `UPDATE correos_salientes SET estado = 'ENVIADO', enviado_en = CURRENT_TIMESTAMP, tomado_hasta = NULL,
                id_proveedor = $2, ultimo_error = NULL WHERE id = $1`, [correo.id, id ? String(id).slice(0, 100) : null]);
      resumen.enviados += 1;
    } catch (error) {
      const espera = error?.definitivo ? null : siguienteEspera(correo.intentos);
      if (espera === null) {
        await db.consultar(
          `UPDATE correos_salientes SET estado = 'FALLIDO', tomado_hasta = NULL, ultimo_error = $2 WHERE id = $1`,
          [correo.id, resumirError(error)]);
        resumen.fallidos += 1;
      } else {
        await db.consultar(
          `UPDATE correos_salientes SET tomado_hasta = NULL, ultimo_error = $2,
                  proximo_intento = CURRENT_TIMESTAMP + make_interval(mins => $3) WHERE id = $1`,
          [correo.id, resumirError(error), espera]);
        resumen.reintentos += 1;
      }
    }
  }
  return resumen;
}

async function destinatarioDesdeLaBase(consultar, { usuario_id: usuarioId }) {
  const { rows } = await consultar(
    `SELECT lower(COALESCE(e.correo, c.correo)) AS direccion, i.nombre AS institucion, u.activo,
            b.direccion IS NOT NULL AS bloqueada
       FROM usuarios u
       LEFT JOIN estudiantes e ON u.rol = 'ESTUDIANTE' AND e.id = u.referencia_id
       LEFT JOIN catedraticos c ON u.rol = 'CATEDRATICO' AND c.id = u.referencia_id
       LEFT JOIN instituciones i ON i.id = u.institucion_id
       LEFT JOIN direcciones_bloqueadas b ON b.direccion = lower(COALESCE(e.correo, c.correo))
      WHERE u.id = $1`, [usuarioId]);
  const fila = rows[0];
  if (!fila || fila.activo === false) return { motivo: 'La cuenta no esta activa.' };
  if (!fila.direccion) return { motivo: 'Sin direccion de correo disponible.' };
  if (fila.bloqueada) return { motivo: 'La direccion rebota o reporto queja.' };
  return { direccion: fila.direccion, institucion: fila.institucion };
}

module.exports = {
  CATEGORIAS, MAXIMO_INTENTOS,
  despachar, destinatarioDesdeLaBase, encolar, encolarRecordatoriosVencidos, enlaceDeBaja,
  firmarBaja, siguienteEspera, tomarLote, verificarBaja
};
