/**
 * Días hábiles que no cuentan para las estadísticas de Pelardle.
 *
 * EL INCIDENTE DEL 4 DE NOVIEMBRE. El día hábil 206 —miércoles 4 de noviembre
 * de 2026— la palabra fue FOJAS, y le erramos todos. Ese día no cuenta: no
 * corta la racha, no la suma, y no entra en las jugadas ni en el porcentaje de
 * éxito. Las estadísticas lo dicen en pantalla.
 *
 * (FOJAS entró en la segunda tanda de palabras, que armó un agente. Que la
 * palabra fuera tan de expediente que nadie la sacara es, en un juego de
 * trámites, casi un logro.)
 *
 * VIVE ACÁ Y NO EN TRES LUGARES por la misma razón que `observacion.js`: este
 * archivo lo importan el servicio —que es la autoridad sobre las rachas—, la
 * ruta de Next y la página de Pelardle. Si cada uno tuviera su copia de la
 * lista, alcanzaría con olvidarse de una para que el servidor y el navegador
 * mostraran rachas distintas. Por eso no puede tener dependencias de Node: lo
 * empaqueta también el bundle del cliente.
 *
 * Para excluir otro día, se agrega su índice de día hábil a esta lista, y la
 * migración de `leaderboard.js` repara sola las rachas que ya se hubieran
 * cortado, la próxima vez que arranque el servicio.
 */
export const DIAS_EXCLUIDOS_PELARDLE = Object.freeze([206]);

const PELARDLE = new Set(DIAS_EXCLUIDOS_PELARDLE);

/** ¿Este día hábil está excluido? */
export function esExcluido(dia, excluidos = PELARDLE) {
  return excluidos.has(Number(dia));
}

/**
 * El día hábil contable inmediatamente anterior a `dia`, salteando excluidos.
 *
 * Es contra lo que se compara el último día jugado para decidir si la racha
 * sigue: con el 206 excluido, el anterior al 207 es el 205. Sin esto, quien
 * jugó el 205, no pudo con el 206 y volvió el 207 quedaba con la racha cortada
 * por un día que no existe.
 */
export function diaAnterior(dia, excluidos = PELARDLE) {
  let d = Number(dia) - 1;
  while (excluidos.has(d)) d -= 1;
  return d;
}

/**
 * El último día contable que no sea posterior a `dia`.
 *
 * Normaliza un "último día jugado" que haya caído en un día excluido: si
 * alguien sólo llegó a jugar el 206 antes de que existiera esta regla, para la
 * racha su último día contable es el 205.
 */
export function ultimoContable(dia, excluidos = PELARDLE) {
  let d = Number(dia);
  while (excluidos.has(d)) d -= 1;
  return d;
}
