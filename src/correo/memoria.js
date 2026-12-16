'use strict';

function crearProveedorEnMemoria({ fallar } = {}) {
  const enviados = [];
  const vistos = new Map();
  return {
    enviados,
    async enviar(mensaje) {
      if (vistos.has(mensaje.claveIdempotencia)) return { id: vistos.get(mensaje.claveIdempotencia) };
      if (fallar) {
        const error = fallar(mensaje);
        if (error) throw error;
      }
      const id = `mem_${enviados.length + 1}`;
      vistos.set(mensaje.claveIdempotencia, id);
      enviados.push({ ...mensaje, id });
      return { id };
    }
  };
}

module.exports = { crearProveedorEnMemoria };
