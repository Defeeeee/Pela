"use client"

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useSocialCredit } from "../SocialCreditContext";
import { quienSoy, entrarConGoogle } from "../lib/sesionCliente";
import { sincronizarRecords } from "../lib/recordsCliente";
// El mismo archivo que usa el servicio: si la lista de días excluidos viviera en
// dos lados, alcanzaría con actualizar uno para que la racha del navegador y la
// del servidor dejaran de coincidir.
import { esExcluido, diaAnterior, ultimoContable } from "../../multiplayer-server/pelardle-excluidos.js";

const KEY_ROWS = [
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L", "Ñ"],
  ["ENTER", "Z", "X", "C", "V", "B", "N", "M", "BORRAR"]
];

const STATE_KEY = "pelardle_state_v1";
const STATS_KEY = "pelardle_stats_v1";
const PLAYER_ID_KEY = "pela_player_id";
const PLAYER_NAME_KEY = "pela_player_name";
const DEFAULT_STATS = { played: 0, wins: 0, streak: 0, maxStreak: 0, lastPuzzle: null, dist: [0, 0, 0, 0, 0, 0] };

const TILE_DELAY = 0.26;
const REVEAL_MS = 4 * TILE_DELAY * 1000 + 650;

// Economía de la Reserva de Pala: como el resto del sitio, jugar tiene que
// salir plata. El premio queda por debajo del peaje a propósito, así ganar
// amortigua la visita pero nunca la vuelve gratis.
const ENTRY_COST = 15;
const WIN_REWARD = 5;
const FAIL_COST = 2;

const ACCENTS = { "Á": "A", "É": "E", "Í": "I", "Ó": "O", "Ú": "U", "Ü": "U" };
const EMOJI = { correct: "🟩", present: "🟨", absent: "⬛" };

export default function PelardlePage() {
  const [meta, setMeta] = useState(null);
  const [failed, setFailed] = useState(false);
  const [guesses, setGuesses] = useState([]);
  const [current, setCurrent] = useState("");
  const [status, setStatus] = useState("playing");
  const [answer, setAnswer] = useState(null);
  const [resolucion, setResolucion] = useState(null);
  const [stats, setStats] = useState(DEFAULT_STATS);
  const [toast, setToast] = useState("");
  const [shake, setShake] = useState(false);
  const [revealRow, setRevealRow] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [showEnd, setShowEnd] = useState(false);
  const [copied, setCopied] = useState(false);

  // Leaderboard & Identidad
  const [playerId, setPlayerId] = useState("");
  const [playerName, setPlayerName] = useState("");
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [activeTab, setActiveTab] = useState("stats"); // 'stats' | 'daily' | 'history'
  const [boardData, setBoardData] = useState({ daily: [], history: [] });
  const [sesion, setSesion] = useState(null);
  const [loadingBoard, setLoadingBoard] = useState(false);

  const toastTimer = useRef(null);
  const hasCharged = useRef(false);
  const { addCredit, deductCredit } = useSocialCredit();

  // Peaje de entrada, mismo patrón que /today, /escapa y /autista.
  // El eventId evita que el StrictMode cobre dos veces.
  useEffect(() => {
    if (!hasCharged.current) {
      deductCredit(ENTRY_COST, "visit-/pelardle");
      hasCharged.current = true;
    }
  }, [deductCredit]);

  const maxAttempts = meta?.attempts || 6;
  const wordLength = meta?.length || 5;

  useEffect(() => {
    let pid = localStorage.getItem(PLAYER_ID_KEY);
    if (!pid) {
      pid = typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `pela_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      localStorage.setItem(PLAYER_ID_KEY, pid);
    }
    setPlayerId(pid);

    const pname = localStorage.getItem(PLAYER_NAME_KEY) || "";
    setPlayerName(pname);
    setNameDraft(pname);

    // Con sesión abierta manda la identidad de la cuenta, no la del navegador.
    // Normalmente coinciden (la cuenta adopta el id anónimo al vincularse),
    // pero no cuando ese id ya era de otra cuenta: dos personas en la misma
    // computadora. Sin esto, la segunda jugaría bajo el id de la primera y sus
    // partidas no contarían nunca para su propia cuenta.
    quienSoy().then((yo) => {
      setSesion(yo);
      if (yo.autenticado && yo.playerId) {
        if (yo.playerId !== pid) {
          try { localStorage.setItem(PLAYER_ID_KEY, yo.playerId); } catch (e) {}
          setPlayerId(yo.playerId);
        }
        if (yo.nombre) {
          setPlayerName(yo.nombre);
          setNameDraft(yo.nombre);
        }
        sincronizarRecords().then((res) => {
          if (res?.records?.pelardle) {
            setStats((prev) => ({
              ...prev,
              // Jugadas y victorias también son del servidor, igual que la racha:
              // tomar el máximo contra lo local mantenía contada la partida del
              // incidente del 4 de noviembre, que el servidor ya sacó. Un
              // historial vacío no cuenta como respuesta (ver `finish`).
              played: Number(res.records.pelardle.played) > 0 ? Number(res.records.pelardle.played) : prev.played,
              wins: Number(res.records.pelardle.played) > 0 ? Number(res.records.pelardle.wins) || 0 : prev.wins,
              // La racha en curso la decide el servidor, no el máximo contra lo local.
              streak: Number(res.records.pelardle.currentStreak !== undefined ? res.records.pelardle.currentStreak : res.records.pelardle.streak) || 0,
              maxStreak: Math.max(prev.maxStreak, Number(res.records.pelardle.maxStreak) || 0),
              lastPuzzle: res.records.pelardle.lastPuzzle !== null && res.records.pelardle.lastPuzzle !== undefined ? Number(res.records.pelardle.lastPuzzle) : prev.lastPuzzle,
            }));
          }
        });
      }
    });

    const handleSync = (e) => {
      if (e?.detail?.pelardle) {
        setStats((prev) => ({
          ...prev,
          // Del servidor, con el mismo criterio que arriba.
          played: Number(e.detail.pelardle.played) > 0 ? Number(e.detail.pelardle.played) : prev.played,
          wins: Number(e.detail.pelardle.played) > 0 ? Number(e.detail.pelardle.wins) || 0 : prev.wins,
          // La racha en curso la decide el servidor, no el máximo contra lo local.
          streak: Number(e.detail.pelardle.currentStreak !== undefined ? e.detail.pelardle.currentStreak : e.detail.pelardle.streak) || 0,
          maxStreak: Math.max(prev.maxStreak, Number(e.detail.pelardle.maxStreak) || 0),
          lastPuzzle: e.detail.pelardle.lastPuzzle !== null && e.detail.pelardle.lastPuzzle !== undefined ? Number(e.detail.pelardle.lastPuzzle) : prev.lastPuzzle,
        }));
      }
    };
    window.addEventListener("pela_records_sync", handleSync);
    return () => window.removeEventListener("pela_records_sync", handleSync);
  }, []);

  const fetchBoard = useCallback(async (pz) => {
    const targetPz = pz !== undefined ? pz : meta?.puzzle;
    if (targetPz === undefined || targetPz === null) return;
    setLoadingBoard(true);
    try {
      const res = await fetch(`/api/pelardle/leaderboard?puzzle=${targetPz}`);
      const data = await res.json();
      if (data) {
        setBoardData({ daily: data.daily || [], history: data.history || [] });
      }
    } catch (_e) {
      // Offline fallback
    } finally {
      setLoadingBoard(false);
    }
  }, [meta?.puzzle]);

  useEffect(() => {
    if (showEnd && (activeTab === "daily" || activeTab === "history")) {
      fetchBoard();
    }
  }, [showEnd, activeTab, fetchBoard]);

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        const res = await fetch("/api/pelardle");
        const data = await res.json();
        if (!alive) return;

        setMeta(data);

        try {
          const rawStats = localStorage.getItem(STATS_KEY);
          if (rawStats) setStats({ ...DEFAULT_STATS, ...JSON.parse(rawStats) });

          const rawState = localStorage.getItem(STATE_KEY);
          if (rawState) {
            const saved = JSON.parse(rawState);
            // Sólo restauramos si es el mismo puzzle: si cambió el día, tablero limpio.
            if (saved.puzzle === data.puzzle) {
              setGuesses(saved.guesses || []);
              setStatus(saved.status || "playing");
              setAnswer(saved.answer || null);
              setResolucion(saved.resolucion || null);
              if (saved.status && saved.status !== "playing") setShowEnd(true);
            }
          }
        } catch (e) {
          // localStorage corrupto: arrancamos de cero sin romper la página
        }
      } catch (e) {
        if (alive) setFailed(true);
      }
    })();

    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!meta) return;
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify({ puzzle: meta.puzzle, guesses, status, answer, resolucion }));
    } catch (e) { /* storage lleno o bloqueado */ }
  }, [meta, guesses, status, answer, resolucion]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2600);
  }, []);

  const handleUpdateName = useCallback(async (e) => {
    e?.preventDefault?.();
    const clean = (nameDraft || "").trim().slice(0, 16);
    const finalName = clean || "Pelado Anónimo";

    setPlayerName(finalName);
    setNameDraft(finalName);
    try {
      localStorage.setItem(PLAYER_NAME_KEY, finalName);
      localStorage.setItem("pela_player_name", finalName);
    } catch (_err) {}

    setSavingName(true);
    try {
      const res = await fetch("/api/pelardle/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playerId,
          playerName: finalName,
        }),
      });
      const data = await res.json();
      if (data && data.ok) {
        showToast("Nombre de legajo actualizado.");
      } else {
        showToast("Nombre guardado.");
      }
    } catch (_err) {
      showToast("Nombre guardado localmente.");
    } finally {
      setSavingName(false);
      fetchBoard();
    }
  }, [nameDraft, playerId, showToast, fetchBoard]);

  const doShake = useCallback(() => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  }, []);

  const finish = useCallback((outcome, played, word, res, servidor) => {
    setStatus(outcome);
    setAnswer(word);
    setResolucion(res || null);

    setStats((prev) => {
      // Un día excluido —el incidente del 4 de noviembre— no cuenta para nada:
      // ni jugada, ni racha, ni distribución. Hoy ya no se puede jugar ese día,
      // pero la regla está acá igual que en el servidor para que nunca difieran.
      const excluido = esExcluido(meta.puzzle);

      const dist = [...prev.dist];
      if (outcome === "won" && !excluido) dist[played.length - 1] = (dist[played.length - 1] || 0) + 1;

      let next;
      if (servidor && Number(servidor.played) > 0) {
        /**
         * Si el servidor contestó, se muestran SUS números. Las estadísticas de
         * Pelardle las lleva el servidor —es quien cuenta los intentos— y además
         * es el único que pudo reparar la racha del incidente: después de una
         * derrota, lo que había antes ya no está en el navegador.
         *
         * Se exige `played > 0` porque un historial vacío no es una respuesta,
         * es la ausencia de una (un jugador podado del histórico, o un servicio
         * recién levantado), y adoptarlo borraría lo que el navegador sí tiene.
         * La distribución sí es local: el servidor no la lleva.
         */
        next = {
          played: Number(servidor.played) || 0,
          wins: Number(servidor.wins) || 0,
          streak: Number(servidor.currentStreak) || 0,
          maxStreak: Math.max(prev.maxStreak, Number(servidor.maxStreak) || 0),
          lastPuzzle: servidor.lastPuzzle !== null && servidor.lastPuzzle !== undefined
            ? Number(servidor.lastPuzzle) : prev.lastPuzzle,
          dist,
        };
      } else if (excluido) {
        next = { ...prev, dist };
      } else {
        // Sin servidor: la misma cuenta que hace él, salteando los excluidos.
        const ultimo = prev.lastPuzzle === null || prev.lastPuzzle === undefined
          ? null : ultimoContable(prev.lastPuzzle);
        const consecutive = ultimo === diaAnterior(meta.puzzle);
        const streak = outcome === "won" ? (consecutive ? prev.streak + 1 : 1) : 0;
        next = {
          played: prev.played + 1,
          wins: prev.wins + (outcome === "won" ? 1 : 0),
          streak,
          maxStreak: Math.max(prev.maxStreak, streak),
          lastPuzzle: meta.puzzle,
          dist
        };
      }

      try { localStorage.setItem(STATS_KEY, JSON.stringify(next)); } catch (e) { /* noop */ }
      sincronizarRecords({ pelardle: next });
      return next;
    });

    if (outcome === "won") addCredit(WIN_REWARD);
    else deductCredit(FAIL_COST, `pelardle-${meta.puzzle}-fail-${played.length}`);

    setTimeout(() => setShowEnd(true), 450);
  }, [meta, addCredit, deductCredit]);

  const submit = useCallback(async () => {
    if (busy || status !== "playing" || !meta) return;

    if (current.length !== wordLength) {
      showToast(`Faltan letras: el formulario exige ${wordLength}.`);
      doShake();
      return;
    }

    setBusy(true);
    try {
      const attempt = guesses.length + 1;
      const res = await fetch("/api/pelardle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guess: current,
          attempt,
          playerId,
          playerName: (playerName || "").trim() || "Pelado Anónimo",
        })
      });
      const data = await res.json();

      if (data.status !== "ok") {
        showToast(data.message || "Intento rechazado por Mesa de Entradas.");
        doShake();
        setBusy(false);
        return;
      }

      const next = [...guesses, { word: data.guess, result: data.result }];
      setGuesses(next);
      setCurrent("");
      setRevealRow(next.length - 1);

      // Esperamos a que termine el flip antes de cantar el resultado.
      setTimeout(() => {
        setRevealRow(-1);
        if (data.solved) {
          finish("won", next, data.answer, null, data.estadisticas);
          fetchBoard(meta.puzzle);
        } else if (data.answer) {
          finish("lost", next, data.answer, data.resolucion, data.estadisticas);
          fetchBoard(meta.puzzle);
        } else {
          deductCredit(FAIL_COST, `pelardle-${meta.puzzle}-fail-${next.length}`);
        }
        setBusy(false);
      }, REVEAL_MS);
    } catch (e) {
      showToast("Mesa de entradas no responde. Reintente.");
      setBusy(false);
    }
  }, [busy, status, meta, current, wordLength, guesses, playerId, playerName, showToast, doShake, finish, deductCredit, fetchBoard]);

  const onKey = useCallback((key) => {
    if (status !== "playing" || busy) return;
    if (key === "ENTER") { submit(); return; }
    if (key === "BORRAR") { setCurrent((c) => c.slice(0, -1)); return; }
    setCurrent((c) => (c.length < wordLength ? c + key : c));
  }, [status, busy, submit, wordLength]);

  useEffect(() => {
    const handler = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter") { onKey("ENTER"); return; }
      if (e.key === "Backspace") { onKey("BORRAR"); return; }
      if (e.key.length !== 1) return;

      const up = e.key.toUpperCase();
      const letter = ACCENTS[up] || up;
      if (/^[A-ZÑ]$/.test(letter)) onKey(letter);
    };

    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onKey]);

  // La tecla se queda con su mejor estado: un verde nunca se degrada a gris.
  const keyStates = useMemo(() => {
    const rank = { absent: 1, present: 2, correct: 3 };
    const map = {};
    for (const g of guesses) {
      g.word.split("").forEach((ch, i) => {
        const s = g.result[i];
        if (!map[ch] || rank[s] > rank[map[ch]]) map[ch] = s;
      });
    }
    return map;
  }, [guesses]);

  const share = async () => {
    const head = `Pelardle #${meta.puzzle} ${status === "won" ? guesses.length : "X"}/${maxAttempts}`;
    const grid = guesses.map((g) => g.result.map((r) => EMOJI[r]).join("")).join("\n");
    const text = `${head}\n${grid}\n${window.location.origin}/pelardle`;

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch (e) {
      showToast("No se pudo copiar. Copialo a mano, como en 1997.");
    }
  };

  if (failed) {
    return (
      <div className="pel-container">
        <PelardleStyles />
        <div className="pel-card">
          <p className="pel-error">
            El Comité de Redacción Folicular no responde. Intentá de nuevo en un rato.
          </p>
          <Link href="/menu" className="pel-back">← Volver al menú</Link>
        </div>
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="pel-container">
        <PelardleStyles />
        <div className="pel-loading">Consultando el Padrón Folicular…</div>
      </div>
    );
  }

  const rows = Array.from({ length: maxAttempts }, (_, r) => {
    if (r < guesses.length) return { letters: guesses[r].word.split(""), result: guesses[r].result, done: true };
    if (r === guesses.length && status === "playing") {
      return {
        letters: Array.from({ length: wordLength }, (_, i) => current[i] || ""),
        result: null,
        done: false
      };
    }
    return { letters: Array(wordLength).fill(""), result: null, done: false };
  });

  const winRate = stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;
  const maxDist = Math.max(1, ...stats.dist);

  return (
    <div className="pel-container">
      <PelardleStyles />

      <div className="pel-card">
        <header className="pel-header">
          <span className="pel-badge">Comité de Redacción Folicular</span>
          <h1 className="pel-title">PELARDLE</h1>
          <p className="pel-subtitle">
            Edición N° {meta.puzzle} · {wordLength} letras · {maxAttempts} intentos reglamentarios
          </p>
        </header>

        {!meta.open && <div className="pel-alert">{meta.aviso}</div>}

        <div className="pel-grid" style={{ gridTemplateRows: `repeat(${maxAttempts}, 1fr)` }}>
          {rows.map((row, r) => (
            <div
              key={r}
              className={`pel-row ${shake && r === guesses.length ? "shake" : ""}`}
              style={{ gridTemplateColumns: `repeat(${wordLength}, 1fr)` }}
            >
              {row.letters.map((letter, i) => {
                const state = row.result ? row.result[i] : null;
                const revealing = revealRow === r;
                return (
                  <div
                    key={i}
                    className={[
                      "pel-tile",
                      letter && !state ? "filled" : "",
                      state || "",
                      revealing ? "reveal" : ""
                    ].filter(Boolean).join(" ")}
                    style={revealing ? { animationDelay: `${i * TILE_DELAY}s` } : undefined}
                  >
                    {letter}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        <div className="pel-keyboard">
          {KEY_ROWS.map((row, r) => (
            <div key={r} className="pel-krow">
              {row.map((key) => {
                const wide = key === "ENTER" || key === "BORRAR";
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onKey(key)}
                    className={`pel-key ${wide ? "wide" : ""} ${keyStates[key] || ""}`}
                    disabled={status !== "playing" || busy}
                  >
                    {key === "BORRAR" ? "⌫" : key}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <footer className="pel-footer">
          <Link href="/menu" className="pel-back">← Volver al menú</Link>
          <button
            type="button"
            className="pel-linkbtn"
            onClick={() => {
              setActiveTab("daily");
              setShowEnd(true);
              fetchBoard();
            }}
          >
            🏆 Ver Ranking
          </button>
          {status !== "playing" && (
            <button
              type="button"
              className="pel-linkbtn"
              onClick={() => {
                setActiveTab("stats");
                setShowEnd(true);
              }}
            >
              Ver resultado
            </button>
          )}
        </footer>
      </div>

      {toast && <div className="pel-toast">{toast}</div>}

      {showEnd && (
        <div className="pel-overlay" onClick={() => setShowEnd(false)}>
          <div className="pel-modal" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="pel-close" onClick={() => setShowEnd(false)}>✕</button>

            {/* Pestañas del Modal */}
            <div className="pel-tabs">
              <button
                type="button"
                className={`pel-tab ${activeTab === "stats" ? "active" : ""}`}
                onClick={() => setActiveTab("stats")}
              >
                📊 Mis Estadísticas
              </button>
              <button
                type="button"
                className={`pel-tab ${activeTab === "daily" ? "active" : ""}`}
                onClick={() => {
                  setActiveTab("daily");
                  fetchBoard();
                }}
              >
                🏆 Hoy
              </button>
              <button
                type="button"
                className={`pel-tab ${activeTab === "history" ? "active" : ""}`}
                onClick={() => {
                  setActiveTab("history");
                  fetchBoard();
                }}
              >
                🎖️ Histórico
              </button>
            </div>

            {/* Configuración de Nombre de Jugador. Con sesión abierta el nombre
                es el apodo reservado, que se cambia desde la cuenta y no por
                acá: el servidor rechaza este camino para quien tiene apodo, así
                que mostrar el formulario sería ofrecer algo que no funciona. */}
            {sesion?.autenticado ? (
              <div className="pel-name-box pel-name-cuenta">
                Jugás como <strong>{sesion.nombre || playerName}</strong>
              </div>
            ) : (
            <form className="pel-name-box" onSubmit={handleUpdateName}>
              <label className="pel-namelabel" htmlFor="pnameInput">Tu nombre de legajo:</label>
              <input
                id="pnameInput"
                type="text"
                className="pel-nameinput"
                maxLength={16}
                value={nameDraft}
                placeholder="Pelado Anónimo"
                onChange={(e) => setNameDraft(e.target.value)}
              />
              <button
                type="submit"
                className="pel-namebtn"
                disabled={savingName}
              >
                {savingName ? "..." : "Actualizar"}
              </button>
            </form>
            )}

            {/* Pestaña 1: Estadísticas Personales */}
            {activeTab === "stats" && (
              <div className="pel-tab-content">
                {status !== "playing" ? (
                  <>
                    <h2 className={`pel-outcome ${status}`}>
                      {status === "won" ? "TRÁMITE APROBADO" : "EXPEDIENTE ARCHIVADO"}
                    </h2>

                    <div className="pel-answer">
                      La palabra era <strong>{answer}</strong>
                    </div>

                    {resolucion && <p className="pel-resolucion">{resolucion}</p>}

                    <p className="pel-credit">
                      {status === "won"
                        ? `+${WIN_REWARD} de Reserva de Pala acreditados por idoneidad capilar. El trámite igual se cobra.`
                        : "Se descontó Reserva de Pala por la visita y por cada intento fallido."}
                    </p>
                  </>
                ) : (
                  <p className="pel-ongoing-hint">
                    Estás jugando el expediente de hoy. ¡Adiviná la palabra para registrar tu marca!
                  </p>
                )}

                <div className="pel-stats">
                  <Stat label="Jugadas" value={stats.played} />
                  <Stat label="% Éxito" value={winRate} />
                  <Stat label="Racha" value={stats.streak} />
                  <Stat label="Mejor" value={stats.maxStreak} />
                </div>

                <p className="pel-incidente">Estadísticas excluyendo el incidente del 4 de Noviembre</p>

                <p className="pel-streaknote">
                  La racha tiene tolerancia sindical: los días que el sitio está cerrado no la cortan.
                </p>

                <div className="pel-dist">
                  {stats.dist.map((n, i) => (
                    <div key={i} className="pel-distrow">
                      <span className="pel-distlabel">{i + 1}</span>
                      <div
                        className={`pel-distbar ${status === "won" && guesses.length === i + 1 ? "hot" : ""}`}
                        style={{ width: `${Math.max(8, (n / maxDist) * 100)}%` }}
                      >
                        {n}
                      </div>
                    </div>
                  ))}
                </div>

                {status !== "playing" && (
                  <button type="button" className="pel-share" onClick={share}>
                    {copied ? "¡Copiado!" : "Compartir resultado"}
                  </button>
                )}
              </div>
            )}

            {/* Pestaña 2: Ranking de Hoy */}
            {activeTab === "daily" && (
              <div className="pel-tab-content">
                <h3 className="pel-board-title">Expediente #{meta?.puzzle || ""} — Día {meta?.fecha || ""}</h3>
                {sesion && !sesion.autenticado && sesion.loginDisponible && (
                  <div className="pel-board-aviso">
                    Mirá el ranking todo lo que quieras. Para <strong>entrar</strong> en él hace
                    falta una cuenta: es lo que hace que el puesto sea tuyo y no de un navegador.
                    <button className="pel-board-login" onClick={() => entrarConGoogle("/pelardle")}>
                      Entrar con Google
                    </button>
                  </div>
                )}
                {loadingBoard ? (
                  <div className="pel-board-loading">Consultando legajos...</div>
                ) : boardData.daily.length === 0 ? (
                  <div className="pel-board-empty">Todavía no hay trámites completados hoy. ¡Sé el primero!</div>
                ) : (
                  <div className="pel-board-table">
                    <div className="pel-board-head">
                      <span className="col-rank">#</span>
                      <span className="col-name">Pelado</span>
                      <span className="col-att">Intentos</span>
                      <span className="col-status">Resultado</span>
                    </div>
                    {boardData.daily.map((row) => {
                      const isMe = row.playerId === playerId;
                      return (
                        <div key={row.playerId} className={`pel-board-row ${isMe ? "me" : ""}`}>
                          <span className="col-rank">{row.rank}</span>
                          <span className="col-name">
                            {/* El apodo es la identidad pública: desde el ranking
                                se llega al legajo de cada uno. */}
                            <a className="pel-board-perfil" href={`/p/${encodeURIComponent(row.playerName || "")}`}>
                              {row.playerName}
                            </a>
                          </span>
                          <span className="col-att">{row.solved ? `${row.attempts}/6` : "X/6"}</span>
                          <span className="col-status">{row.solved ? "✅ Aprobado" : "❌ Archivado"}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Pestaña 3: Histórico General */}
            {activeTab === "history" && (
              <div className="pel-tab-content">
                <h3 className="pel-board-title">Cuadro de Honor Folicular</h3>
                {sesion && !sesion.autenticado && sesion.loginDisponible && (
                  <div className="pel-board-aviso">
                    Mirá el ranking todo lo que quieras. Para <strong>entrar</strong> en él hace
                    falta una cuenta: es lo que hace que el puesto sea tuyo y no de un navegador.
                    <button className="pel-board-login" onClick={() => entrarConGoogle("/pelardle")}>
                      Entrar con Google
                    </button>
                  </div>
                )}
                {loadingBoard ? (
                  <div className="pel-board-loading">Consultando legajos...</div>
                ) : boardData.history.length === 0 ? (
                  <div className="pel-board-empty">Sin expedientes históricos aún.</div>
                ) : (
                  <div className="pel-board-table">
                    <div className="pel-board-head">
                      <span className="col-rank">#</span>
                      <span className="col-name">Pelado</span>
                      <span className="col-att">Victorias</span>
                      <span className="col-status">Mejor Racha</span>
                    </div>
                    {boardData.history.map((row) => {
                      const isMe = row.playerId === playerId;
                      return (
                        <div key={row.playerId} className={`pel-board-row ${isMe ? "me" : ""}`}>
                          <span className="col-rank">{row.rank}</span>
                          <span className="col-name">
                            {/* El apodo es la identidad pública: desde el ranking
                                se llega al legajo de cada uno. */}
                            <a className="pel-board-perfil" href={`/p/${encodeURIComponent(row.playerName || "")}`}>
                              {row.playerName}
                            </a>
                          </span>
                          <span className="col-att">{row.gamesWon}</span>
                          <span className="col-status">🔥 {row.maxStreak}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="pel-stat">
      <div className="pel-statvalue">{value}</div>
      <div className="pel-statlabel">{label}</div>
    </div>
  );
}

function PelardleStyles() {
  return (
    <style>{`
      .pel-container {
        min-height: 100vh;
        background: radial-gradient(circle at 50% 0%, #101418 0%, #060708 60%, #000000 100%);
        color: #ffffff;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
        display: flex;
        align-items: flex-start;
        justify-content: center;
        padding: 16px 16px 24px;
      }
      .pel-loading {
        margin-top: 40vh;
        color: rgba(255,255,255,0.55);
        font-size: 0.9rem;
        letter-spacing: 0.04em;
      }
      .pel-card {
        width: 100%;
        max-width: 460px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      /* padding-top deja libre la barra de Reserva de Pala, que es fixed */
      .pel-header { text-align: center; padding-top: 44px; }
      .pel-badge {
        background: #43a047;
        color: #04170a;
        font-size: 0.62rem;
        font-weight: 800;
        padding: 4px 10px;
        border-radius: 20px;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        display: inline-block;
      }
      .pel-title {
        font-size: 2.1rem;
        font-weight: 900;
        letter-spacing: 0.18em;
        margin: 10px 0 4px;
      }
      .pel-subtitle {
        font-size: 0.78rem;
        color: rgba(255,255,255,0.5);
        margin: 0;
      }
      .pel-alert {
        background: rgba(255, 193, 7, 0.07);
        border: 1px solid rgba(255, 193, 7, 0.22);
        border-radius: 12px;
        padding: 10px 14px;
        font-size: 0.76rem;
        line-height: 1.45;
        color: #ffc107;
      }
      /* El alto manda: el tablero se achica para que la grilla y el teclado
         entren juntos en pantalla sin scroll. El aspect-ratio 5/6 sale de las
         5 columnas por 6 filas, así las celdas quedan cuadradas. */
      .pel-grid {
        display: grid;
        gap: 6px;
        aspect-ratio: 5 / 6;
        height: min(44vh, 380px);
        max-width: 100%;
        align-self: center;
      }
      .pel-row { display: grid; gap: 6px; }
      .pel-row.shake { animation: pel-shake 0.5s ease; }

      .pel-tile {
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: clamp(1.3rem, 6.5vw, 1.9rem);
        font-weight: 900;
        border: 2px solid rgba(255,255,255,0.12);
        border-radius: 10px;
        background: transparent;
        user-select: none;
      }
      .pel-tile.filled { border-color: rgba(255,255,255,0.4); animation: pel-pop 0.12s ease; }
      .pel-tile.correct { --tile-bg: #43a047; background: var(--tile-bg); border-color: var(--tile-bg); }
      .pel-tile.present { --tile-bg: #c9a227; background: var(--tile-bg); border-color: var(--tile-bg); }
      .pel-tile.absent  { --tile-bg: #2b2f36; background: var(--tile-bg); border-color: var(--tile-bg); }
      .pel-tile.reveal  { animation: pel-flip 0.6s ease backwards; }

      .pel-keyboard { display: flex; flex-direction: column; gap: 6px; margin-top: 4px; }
      .pel-krow { display: flex; gap: 5px; justify-content: center; }
      .pel-key {
        flex: 1 1 auto;
        min-width: 0;
        height: 52px;
        border: none;
        border-radius: 8px;
        background: #4a4f58;
        color: #fff;
        font-size: 0.85rem;
        font-weight: 700;
        cursor: pointer;
        transition: background 0.15s ease, transform 0.08s ease;
      }
      .pel-key.wide { flex: 1.6 1 auto; font-size: 0.68rem; letter-spacing: 0.03em; }
      .pel-key:hover:not(:disabled) { background: #5b6069; }
      .pel-key:active:not(:disabled) { transform: scale(0.94); }
      .pel-key:disabled { opacity: 0.55; cursor: default; }
      .pel-key.correct { background: #43a047; }
      .pel-key.present { background: #c9a227; }
      .pel-key.absent  { background: #22252a; color: rgba(255,255,255,0.4); }

      .pel-footer { display: flex; justify-content: space-between; align-items: center; }
      .pel-back, .pel-linkbtn {
        color: rgba(255,255,255,0.5);
        font-size: 0.78rem;
        text-decoration: none;
        background: none;
        border: none;
        cursor: pointer;
        font-family: inherit;
        padding: 0;
      }
      .pel-back:hover, .pel-linkbtn:hover { color: #fff; }
      .pel-error { color: #ff8a80; font-size: 0.9rem; line-height: 1.5; text-align: center; }

      .pel-toast {
        position: fixed;
        top: 90px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(15,17,20,0.95);
        border: 1px solid rgba(255,255,255,0.14);
        color: #fff;
        padding: 10px 18px;
        border-radius: 10px;
        font-size: 0.8rem;
        z-index: 200;
        max-width: 90vw;
        text-align: center;
        animation: pel-toastin 0.2s ease;
        box-shadow: 0 10px 30px rgba(0,0,0,0.5);
      }

      .pel-overlay {
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,0.72);
        backdrop-filter: blur(6px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        z-index: 300;
        animation: pel-fade 0.25s ease;
      }
      .pel-modal {
        width: 100%;
        max-width: 400px;
        max-height: 88vh;
        overflow-y: auto;
        background: rgba(24,27,33,0.96);
        border: 1px solid rgba(255,255,255,0.1);
        border-radius: 20px;
        padding: 28px 24px;
        text-align: center;
        position: relative;
        box-shadow: 0 24px 60px rgba(0,0,0,0.6);
      }
      .pel-close {
        position: absolute; top: 12px; right: 14px;
        background: none; border: none; color: rgba(255,255,255,0.4);
        font-size: 1rem; cursor: pointer;
      }
      .pel-outcome { font-size: 1.15rem; font-weight: 900; letter-spacing: 0.06em; margin: 0 0 12px; }
      .pel-outcome.won { color: #66bb6a; }
      .pel-outcome.lost { color: #ef5350; }
      .pel-answer { font-size: 0.9rem; color: rgba(255,255,255,0.75); }
      .pel-answer strong { color: #fff; letter-spacing: 0.14em; font-size: 1.1rem; }
      .pel-resolucion {
        font-size: 0.74rem; line-height: 1.5;
        color: rgba(255,255,255,0.5);
        font-style: italic;
        margin: 12px 0 0;
      }
      .pel-credit { font-size: 0.72rem; color: #c9a227; margin: 14px 0 0; }

      .pel-stats { display: flex; gap: 8px; margin: 20px 0 6px; }
      .pel-stat { flex: 1; }
      .pel-statvalue { font-size: 1.5rem; font-weight: 900; }
      .pel-statlabel { font-size: 0.6rem; color: rgba(255,255,255,0.45); text-transform: uppercase; letter-spacing: 0.06em; }
      .pel-streaknote { font-size: 0.66rem; color: rgba(255,255,255,0.35); margin: 0 0 16px; line-height: 1.4; }
      /* Va pegada a la grilla y en el tono de una nota al pie oficial: la gracia
         es que lo diga con la seriedad de una resolución. */
      .pel-incidente {
        font-size: 0.68rem; font-style: italic; letter-spacing: 0.02em;
        color: rgba(255, 196, 0, 0.75); margin: -4px 0 6px; line-height: 1.4; text-align: center;
      }

      .pel-dist { display: flex; flex-direction: column; gap: 4px; margin-bottom: 20px; }
      .pel-distrow { display: flex; align-items: center; gap: 8px; }
      .pel-distlabel { font-size: 0.7rem; color: rgba(255,255,255,0.45); width: 10px; }
      .pel-distbar {
        background: #3a3f47;
        border-radius: 4px;
        font-size: 0.66rem;
        font-weight: 700;
        padding: 2px 6px;
        text-align: right;
        transition: width 0.4s ease;
      }
      .pel-distbar.hot { background: #43a047; }

      .pel-share {
        width: 100%;
        background: #43a047;
        color: #04170a;
        border: none;
        border-radius: 10px;
        padding: 13px;
        font-size: 0.85rem;
        font-weight: 800;
        cursor: pointer;
        font-family: inherit;
        transition: background 0.15s ease;
      }
      .pel-share:hover { background: #4caf50; }

      /* Tabs & Leaderboard */
      .pel-tabs {
        display: flex;
        gap: 6px;
        background: rgba(0,0,0,0.35);
        padding: 4px;
        border-radius: 10px;
        margin-bottom: 16px;
      }
      .pel-tab {
        flex: 1;
        background: none;
        border: none;
        color: rgba(255,255,255,0.6);
        font-size: 0.75rem;
        font-weight: 700;
        padding: 8px 4px;
        border-radius: 6px;
        cursor: pointer;
        font-family: inherit;
        transition: background 0.2s, color 0.2s;
      }
      .pel-tab.active {
        background: rgba(255,255,255,0.12);
        color: #ffeb3b;
      }
      .pel-name-box {
        display: flex;
        align-items: center;
        gap: 8px;
        background: rgba(255,255,255,0.04);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 8px;
        padding: 6px 10px;
        margin-bottom: 16px;
        text-align: left;
      }
      .pel-namelabel {
        font-size: 0.7rem;
        color: rgba(255,255,255,0.5);
        white-space: nowrap;
      }
      .pel-nameinput {
        flex: 1;
        min-width: 0;
        background: none;
        border: none;
        color: #fff;
        font-size: 0.8rem;
        font-weight: 700;
        outline: none;
      }
      .pel-namebtn {
        background: #ffeb3b;
        color: #000;
        border: none;
        border-radius: 6px;
        padding: 5px 10px;
        font-size: 0.72rem;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
        font-family: inherit;
        transition: transform 0.1s ease, background 0.15s ease;
      }
      .pel-namebtn:hover:not(:disabled) {
        background: #ffff72;
      }
      .pel-namebtn:active:not(:disabled) {
        transform: scale(0.95);
      }
      .pel-namebtn:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .pel-board-title {
        font-size: 0.85rem;
        color: rgba(255,255,255,0.7);
        margin: 0 0 12px;
        font-weight: 800;
      }
      .pel-name-cuenta {
        font-size: 0.78rem;
        color: rgba(255,255,255,0.6);
      }
      .pel-name-cuenta strong { color: #ffeb3b; }
      .pel-board-perfil {
        color: inherit;
        text-decoration: none;
        border-bottom: 1px dotted rgba(255,255,255,0.25);
      }
      .pel-board-perfil:hover { color: #ffeb3b; }
      .pel-board-aviso {
        font-size: 0.75rem;
        color: rgba(255,255,255,0.6);
        line-height: 1.5;
        text-align: left;
        background: rgba(255,235,59,0.06);
        border: 1px solid rgba(255,235,59,0.25);
        border-radius: 8px;
        padding: 10px 12px;
        margin-bottom: 12px;
      }
      .pel-board-aviso strong { color: #ffeb3b; }
      .pel-board-login {
        display: block;
        margin-top: 8px;
        background: #fff;
        color: #1f1f1f;
        border: none;
        border-radius: 6px;
        padding: 7px 12px;
        font-size: 0.75rem;
        font-weight: 700;
        cursor: pointer;
      }
      .pel-board-loading, .pel-board-empty, .pel-ongoing-hint {
        font-size: 0.78rem;
        color: rgba(255,255,255,0.5);
        padding: 16px 0;
        line-height: 1.4;
      }
      .pel-board-table {
        display: flex;
        flex-direction: column;
        gap: 4px;
        text-align: left;
      }
      .pel-board-head {
        display: flex;
        font-size: 0.65rem;
        color: rgba(255,255,255,0.4);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        padding: 4px 6px;
        border-bottom: 1px solid rgba(255,255,255,0.08);
      }
      .pel-board-row {
        display: flex;
        align-items: center;
        font-size: 0.78rem;
        padding: 6px;
        border-radius: 6px;
        background: rgba(255,255,255,0.02);
      }
      .pel-board-row.me {
        background: rgba(255,235,59,0.12);
        color: #ffeb3b;
        font-weight: 800;
      }
      .col-rank { width: 24px; color: rgba(255,255,255,0.4); font-weight: 800; }
      .pel-board-row.me .col-rank { color: #ffeb3b; }
      .col-name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-right: 6px; }
      .col-att { width: 55px; text-align: center; }
      .col-status { width: 80px; text-align: right; }

      @keyframes pel-flip {
        0%   { transform: rotateX(0deg);  background: transparent; border-color: rgba(255,255,255,0.4); }
        49%  { transform: rotateX(90deg); background: transparent; border-color: rgba(255,255,255,0.4); }
        50%  { transform: rotateX(90deg); background: var(--tile-bg); border-color: var(--tile-bg); }
        100% { transform: rotateX(0deg);  background: var(--tile-bg); border-color: var(--tile-bg); }
      }
      @keyframes pel-pop {
        from { transform: scale(0.9); }
        to   { transform: scale(1); }
      }
      @keyframes pel-shake {
        10%, 90% { transform: translateX(-2px); }
        20%, 80% { transform: translateX(4px); }
        30%, 50%, 70% { transform: translateX(-8px); }
        40%, 60% { transform: translateX(8px); }
      }
      @keyframes pel-fade {
        from { opacity: 0; transform: translateY(-6px); }
        to   { opacity: 1; transform: translateY(0); }
      }
      /* El toast ya está centrado con translateX(-50%): la animación tiene que conservarlo. */
      @keyframes pel-toastin {
        from { opacity: 0; transform: translate(-50%, -6px); }
        to   { opacity: 1; transform: translate(-50%, 0); }
      }

      @media (max-width: 420px) {
        .pel-key { height: 46px; font-size: 0.78rem; }
        .pel-title { font-size: 2rem; }
      }
    `}</style>
  );
}
