/**
 * Tests del incidente del 4 de noviembre: el día hábil 206 no cuenta para las
 * estadísticas de Pelardle.
 *
 * LO QUE IMPORTA DE ESTA SUITE es cómo arma los datos rotos. La reparación
 * corre sobre el archivo de producción, que no se puede inspeccionar desde acá,
 * así que tiene que estar probada contra cada forma que ese archivo pueda
 * tener. Y esa forma no se escribe a mano: se GENERA con el código real sin
 * días excluidos, que es exactamente lo que estuvo corriendo en producción
 * hasta el arreglo. Después se abre el mismo archivo con la regla nueva y se
 * mira qué quedó. Así el test no reimplementa ni la regla vieja ni la nueva.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { LeaderboardStore } from "./leaderboard.js";
import {
  DIAS_EXCLUIDOS_PELARDLE, esExcluido, diaAnterior, ultimoContable,
} from "./pelardle-excluidos.js";

console.log("Iniciando tests del incidente del 4 de noviembre...");

const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "pela-incidente-"));
let n = 0;
const dirNuevo = () => path.join(raiz, `caso-${++n}`);

/** Una partida completa por el camino real: ganada al toque, o perdida en seis. */
function jugar(store, dia, pid, gana) {
  if (gana) {
    return store.registerAttempt({ puzzle: dia, playerId: pid, playerName: pid, guess: "PELAS", solved: true });
  }
  let r;
  for (let i = 0; i < 6; i++) {
    r = store.registerAttempt({ puzzle: dia, playerId: pid, playerName: pid, guess: "PELAS", solved: false });
  }
  return r;
}

/** Abre un store, deja que la migración corra y lo cierra sin timers colgados. */
async function abrir(dir, opciones = {}) {
  const s = new LeaderboardStore({ dataDir: dir, ...opciones });
  await s.init();
  await s.flushToDisk();
  s.clearSaveTimer();
  return s;
}

const silenciar = async (fn) => {
  const log = console.log;
  console.log = () => {};
  try { return await fn(); } finally { console.log = log; }
};

// 1. El módulo compartido
{
  assert.deepStrictEqual([...DIAS_EXCLUIDOS_PELARDLE], [206], "El 4 de noviembre es el día hábil 206");
  assert.ok(esExcluido(206) && esExcluido("206"), "Acepta el día como número o como texto, que es como llega por HTTP");
  assert.ok(!esExcluido(205) && !esExcluido(207));
  assert.strictEqual(diaAnterior(207), 205, "El anterior contable al 207 es el 205");
  assert.strictEqual(diaAnterior(206), 205);
  assert.strictEqual(diaAnterior(205), 204, "Fuera del incidente, el anterior es el de siempre");
  assert.strictEqual(ultimoContable(206), 205, "Un último día jugado que cayó en el 206 cuenta como el 205");
  assert.strictEqual(ultimoContable(207), 207);
  // Con un conjunto vacío, que es lo que reciben los otros juegos, no cambia nada.
  assert.strictEqual(diaAnterior(207, new Set()), 206);
  console.log("  ✓ El 206 se saltea: el anterior al 207 es el 205");
}

// 2. La regla de ahora en adelante
{
  const store = await silenciar(() => abrir(dirNuevo(), { diasExcluidos: DIAS_EXCLUIDOS_PELARDLE }));

  for (let d = 201; d <= 205; d++) jugar(store, d, "ana", true);
  assert.strictEqual(store.history.ana.currentStreak, 5);

  // Pierde el día del incidente: no le pasa nada.
  jugar(store, 206, "ana", false);
  const h = store.history.ana;
  assert.strictEqual(h.currentStreak, 5, "Perder el 206 NO corta la racha");
  assert.strictEqual(h.gamesPlayed, 5, "La partida del 206 no suma jugada");
  assert.strictEqual(h.lastPuzzle, 205, "Ni se anota como último día jugado");

  // Y el ranking de ese día sí existe: lo que pasó, pasó.
  assert.strictEqual(store.daily[206].length, 1, "El 206 queda en su ranking del día, que es parte del chiste");
  assert.strictEqual(store.daily[206][0].solved, false);

  jugar(store, 207, "ana", true);
  assert.strictEqual(store.history.ana.currentStreak, 6, "El 207 continúa la racha del 205");

  // Quien no jugó el 206 tampoco pierde nada.
  for (let d = 201; d <= 205; d++) jugar(store, d, "beto", true);
  jugar(store, 207, "beto", true);
  assert.strictEqual(store.history.beto.currentStreak, 6, "Saltearse el 206 no corta la racha");

  // Y un día salteado DE VERDAD sigue cortándola.
  for (let d = 201; d <= 203; d++) jugar(store, d, "caro", true);
  jugar(store, 205, "caro", true);
  assert.strictEqual(store.history.caro.currentStreak, 1, "Saltearse el 204 —que no está excluido— sí la corta");

  store.clearSaveTimer();
  console.log("  ✓ El 206 no corta, no suma y no cuenta; un día salteado normal sigue cortando");
}

// 3. La reparación: los datos como los dejó producción
{
  /**
   * Se juega con el código real SIN días excluidos —lo que corrió en producción
   * hasta el arreglo— y se guarda. Ése es el archivo roto. Cada jugador es uno
   * de los casos que puede tener el archivo de verdad.
   */
  const dir = dirNuevo();
  const viejo = await abrir(dir);

  const ganaDel = (pid, desde, hasta) => { for (let d = desde; d <= hasta; d++) jugar(viejo, d, pid, true); };

  // Alguien que jugó mucho antes, para que el día más viejo guardado sea el 190
  // y no el 200. Sin esto, todos los casos de abajo arrancan justo en el borde
  // de la ventana y la reparación los resuelve por la rama de "racha recortada"
  // —la que estima—, dejando sin probar la rama exacta, que es la que va a
  // correr para casi todo el mundo en producción.
  jugar(viejo, 190, "relleno", false);

  ganaDel("perdio", 200, 205); jugar(viejo, 206, "perdio", false);                              // el caso del meme
  ganaDel("volvio", 200, 205); jugar(viejo, 206, "volvio", false); jugar(viejo, 207, "volvio", true);
  ganaDel("falto", 200, 205);  jugar(viejo, 207, "falto", true);                                 // no jugó el 206
  ganaDel("ausente", 200, 205);                                                                  // no jugó desde el 205
  ganaDel("gano", 200, 205);   jugar(viejo, 206, "gano", true); jugar(viejo, 207, "gano", true); // el que la sacó
  jugar(viejo, 204, "corta", false); jugar(viejo, 205, "corta", true); jugar(viejo, 206, "corta", false);
  jugar(viejo, 206, "solo206", false);                                                           // sólo jugó ese día
  await viejo.flushToDisk();
  viejo.clearSaveTimer();

  // Cómo quedó producción, para que quede escrito qué se está arreglando.
  assert.strictEqual(viejo.history.perdio.currentStreak, 0, "(antes) perder el 206 la puso en cero");
  assert.strictEqual(viejo.history.volvio.currentStreak, 1, "(antes) y volver el 207 la dejó en uno");
  assert.strictEqual(viejo.history.falto.currentStreak, 1, "(antes) faltar el 206 también la cortó");
  assert.strictEqual(viejo.history.gano.currentStreak, 8, "(antes) ganar el 206 le sumó uno");

  const nuevo = await silenciar(() => abrir(dir, { diasExcluidos: DIAS_EXCLUIDOS_PELARDLE }));
  const h = nuevo.history;
  assert.strictEqual(Math.min(...Object.keys(nuevo.daily).map(Number)), 190,
    "Los casos de acá quedan adentro de la ventana: se prueba la rama exacta");

  assert.deepStrictEqual(
    [h.perdio.currentStreak, h.perdio.lastPuzzle, h.perdio.gamesPlayed, h.perdio.gamesWon],
    [6, 205, 6, 6],
    "El que perdió el 206 recupera sus seis días, y esa partida deja de contar",
  );
  assert.deepStrictEqual(
    [h.volvio.currentStreak, h.volvio.lastPuzzle, h.volvio.gamesPlayed, h.volvio.maxStreak],
    [7, 207, 7, 7],
    "El que perdió el 206 y volvió el 207 queda con siete, y es su récord",
  );
  assert.deepStrictEqual(
    [h.falto.currentStreak, h.falto.gamesPlayed],
    [7, 7],
    "El que no jugó el 206 y volvió el 207 queda con siete",
  );
  assert.deepStrictEqual(
    [h.ausente.currentStreak, h.ausente.lastPuzzle],
    [6, 205],
    "El que no jugó desde el 205 no se toca: su racha sigue intacta",
  );
  assert.deepStrictEqual(
    [h.gano.currentStreak, h.gano.maxStreak, h.gano.gamesPlayed, h.gano.gamesWon],
    [7, 7, 7, 7],
    "El que ganó el 206 pierde esa victoria, y su récord —que era la racha en curso— baja con ella",
  );
  assert.deepStrictEqual(
    [h.corta.currentStreak, h.corta.lastPuzzle],
    [1, 205],
    "Una racha cortada por una derrota normal sigue cortada",
  );
  assert.deepStrictEqual(
    [h.solo206.currentStreak, h.solo206.gamesPlayed, h.solo206.lastPuzzle],
    [0, 0, null],
    "El que sólo jugó el 206 queda como si no hubiera jugado",
  );

  // Y lo que viene después sigue la regla nueva sobre los datos reparados.
  jugar(nuevo, 208, "volvio", true);
  assert.strictEqual(nuevo.history.volvio.currentStreak, 8);
  jugar(nuevo, 207, "ausente", true);
  assert.strictEqual(nuevo.history.ausente.currentStreak, 7, "El ausente vuelve el 207 y sigue desde el 205");
  nuevo.clearSaveTimer();

  console.log("  ✓ Los siete casos que puede tener el archivo de producción quedan reparados");
}

// 4. Una racha más larga que la ventana de 30 días
{
  /**
   * `daily` guarda sólo los últimos 30 días, así que una racha de más de 30 no
   * se puede reconstruir entera: el recorrido llega al día más viejo guardado
   * sin cortarse. Para ese caso se usa el récord, que una derrota no baja.
   */
  const dir = dirNuevo();
  const viejo = await abrir(dir);
  for (let d = 170; d <= 205; d++) jugar(viejo, d, "constante", true);  // 36 días seguidos
  jugar(viejo, 206, "constante", false);
  jugar(viejo, 207, "constante", true);

  // El caso que hizo fallar la primera versión: ganó el 206 con una racha larga.
  // Su récord viejo ya incluía la victoria del 206 Y la del 207.
  for (let d = 170; d <= 205; d++) jugar(viejo, d, "invicto", true);
  jugar(viejo, 206, "invicto", true);
  jugar(viejo, 207, "invicto", true);
  await viejo.flushToDisk();  // acá se poda a los últimos 30
  viejo.clearSaveTimer();

  const dias = Object.keys(viejo.daily).map(Number);
  assert.ok(Math.min(...dias) > 170, `La ventana se podó: arranca en el ${Math.min(...dias)}, no en el 170`);
  assert.strictEqual(viejo.history.constante.maxStreak, 36, "(antes) el récord quedó en 36");

  const nuevo = await silenciar(() => abrir(dir, { diasExcluidos: DIAS_EXCLUIDOS_PELARDLE }));
  assert.strictEqual(nuevo.history.constante.currentStreak, 37,
    "36 días hasta el 205 más el 207: aunque la ventana sólo guarde 30, la racha vuelve entera");
  assert.strictEqual(nuevo.history.constante.maxStreak, 37);

  assert.strictEqual(viejo.history.invicto.currentStreak, 38, "(antes) 36 + el 206 + el 207");
  assert.strictEqual(nuevo.history.invicto.currentStreak, 37,
    "Sin el 206 son 37, y la cuenta es exacta: su racha vieja nunca se había cortado");
  assert.strictEqual(nuevo.history.invicto.maxStreak, 37, "Y el récord baja con ella");
  nuevo.clearSaveTimer();
  console.log("  ✓ Una racha de 36 días vuelve entera aunque la ventana guarde 30, haya ganado o perdido el 206");
}

// 5. Corre una sola vez
{
  /**
   * Repetirla restaría dos veces la partida del 206 y, cuando esos días salgan
   * de la ventana, reconstruiría rachas recortadas. Queda anotada en el
   * archivo, que es lo único que sobrevive a un reinicio.
   */
  const dir = dirNuevo();
  const viejo = await abrir(dir);
  for (let d = 200; d <= 205; d++) jugar(viejo, d, "pepe", true);
  jugar(viejo, 206, "pepe", false);
  await viejo.flushToDisk();
  viejo.clearSaveTimer();

  const opciones = { diasExcluidos: DIAS_EXCLUIDOS_PELARDLE };
  const primera = await silenciar(() => abrir(dir, opciones));
  const tras1 = JSON.stringify(primera.history.pepe);
  const segunda = await silenciar(() => abrir(dir, opciones));
  const tercera = await silenciar(() => abrir(dir, opciones));

  assert.strictEqual(JSON.stringify(segunda.history.pepe), tras1, "El segundo arranque no cambia nada");
  assert.strictEqual(JSON.stringify(tercera.history.pepe), tras1, "Ni el tercero");
  assert.strictEqual(tercera.history.pepe.gamesPlayed, 6, "La partida del 206 se restó una sola vez");
  const enDisco = JSON.parse(fs.readFileSync(path.join(dir, "leaderboard.json"), "utf8"));
  assert.deepStrictEqual(enDisco.migraciones.diasExcluidos, [206], "Y queda anotada en el archivo");
  console.log("  ✓ La reparación corre una sola vez y queda anotada en el archivo");
}

// 6. Los otros juegos diarios no se enteran
{
  /**
   * La clase la usan seis juegos y el incidente fue de uno. Un store sin días
   * excluidos —como el de las palas o el de bit golf— sigue cortando la racha
   * en el 206 y no corre ninguna reparación.
   */
  const dir = dirNuevo();
  const viejo = await abrir(dir, { archivo: "palas.json" });
  for (let d = 200; d <= 205; d++) jugar(viejo, d, "x", true);
  jugar(viejo, 206, "x", false);
  await viejo.flushToDisk();
  viejo.clearSaveTimer();

  const otra = await abrir(dir, { archivo: "palas.json" });
  assert.strictEqual(otra.history.x.currentStreak, 0, "En los demás juegos el 206 fue un día cualquiera");
  assert.strictEqual(otra.migraciones.diasExcluidos, undefined, "Y no se les corrió ninguna reparación");
  console.log("  ✓ Los demás juegos diarios no se enteran del incidente");
}

// 7. La racha que se trae del navegador al entrar con cuenta
{
  const store = await silenciar(() => abrir(dirNuevo(), { diasExcluidos: DIAS_EXCLUIDOS_PELARDLE }));
  const viva = store.importarProgresoLocal({
    playerId: "nuevo1", puzzleActual: 207,
    stats: { played: 8, wins: 8, streak: 8, maxStreak: 8, lastPuzzle: 205 },
  });
  assert.strictEqual(viva.rachaViva, true, "Una racha que llegó al 205 sigue viva el 207");
  assert.strictEqual(viva.rachaImportada, 8);

  const enExcluido = store.importarProgresoLocal({
    playerId: "nuevo2", puzzleActual: 207,
    stats: { played: 4, wins: 4, streak: 4, maxStreak: 4, lastPuzzle: 206 },
  });
  assert.strictEqual(enExcluido.rachaViva, true, "Y una cuyo último día anotado fue el 206, también");
  store.clearSaveTimer();
  console.log("  ✓ La racha que se importa del navegador también saltea el 206");
}

// 8. El intento devuelve las estadísticas al terminar
{
  /**
   * Es lo que le llega a la página para mostrar la racha reparada. Sin esto un
   * anónimo —que no tiene sesión y no puede pedir sus récords— seguiría viendo
   * la racha en cero que le dejó el 206 en su navegador.
   */
  const store = await silenciar(() => abrir(dirNuevo(), { diasExcluidos: DIAS_EXCLUIDOS_PELARDLE }));
  for (let d = 201; d <= 205; d++) jugar(store, d, "anon", true);

  const aMedias = store.registerAttempt({ puzzle: 207, playerId: "anon", playerName: "anon", guess: "PELAS", solved: false });
  assert.ok(!("estadisticas" in aMedias), "A mitad de la partida no se mandan: todavía no cambiaron");

  const fin = jugar(store, 207, "anon", true);
  assert.deepStrictEqual(fin.estadisticas, { played: 6, wins: 6, currentStreak: 6, maxStreak: 6, lastPuzzle: 207 });

  const otraVez = store.registerAttempt({ puzzle: 207, playerId: "anon", playerName: "anon", guess: "PELAS", solved: true });
  assert.ok(otraVez.alreadyFinished && otraVez.estadisticas, "Volver a la página después de terminar también las trae");
  store.clearSaveTimer();
  console.log("  ✓ Al terminar la partida se devuelven las estadísticas del servidor");
}

fs.rmSync(raiz, { recursive: true, force: true });
console.log("\n¡Todos los tests del incidente del 4 de noviembre pasaron exitosamente!");
