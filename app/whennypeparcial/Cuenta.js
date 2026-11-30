'use client';

import { useEffect, useState } from 'react';

// Fecha del parcial (hora argentina). La hora es un supuesto: cambiarla acá.
const PARCIAL = new Date('2026-12-09T09:00:00-03:00');
const DURACION_MS = 3 * 60 * 60 * 1000; // cuánto dura "is NOW"
const HORA = 60 * 60 * 1000;

// Días de calendario en hora argentina, como se venían contando a mano en el meme.
function diaAR(fecha) {
  const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(fecha);
  return Date.UTC(...s.split('-').map((n, i) => (i === 1 ? n - 1 : +n))) / 86400000;
}

// Estilos de texto del editor de WhatsApp; rota uno por día, como si lo reeditaran a mano.
const ESTILOS = [
  { fondo: '#fff', color: '#b36bff', fuente: '"Brush Script MT", "Segoe Script", cursive', italica: true, giro: -1.5 },
  { fondo: '#1d8c86', color: '#fff', fuente: 'Georgia, "Times New Roman", serif', giro: 1 },
  { fondo: '#fff', color: '#111', fuente: '"Times New Roman", Times, serif', italica: true, giro: 0 },
  { fondo: '#4f6f12', color: '#e8ff9a', fuente: '"Courier New", monospace', negrita: true, giro: -2.5 },
  { fondo: '#2f7bf5', color: '#fff', fuente: 'Impact, "Arial Black", sans-serif', giro: 2 },
];

const plural = (n, palabra) => `${n} ${palabra}${n === 1 ? '' : 's'}`;

function texto(ahora) {
  const diff = PARCIAL - ahora;
  if (diff > 0) {
    if (diff < 24 * HORA) return `in ${plural(Math.ceil(diff / HORA), 'hour')}`;
    return `in ${plural(diaAR(PARCIAL) - diaAR(ahora), 'day')}`;
  }
  if (-diff < DURACION_MS) return 'NOW';
  if (-diff < 24 * HORA) return `was ${plural(Math.floor(-diff / HORA), 'hour')} ago`;
  return `was ${plural(diaAR(ahora) - diaAR(PARCIAL), 'day')} ago`;
}

export default function Cuenta() {
  const [ahora, setAhora] = useState(null);

  useEffect(() => {
    setAhora(new Date());
    const id = setInterval(() => setAhora(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  const cuando = ahora ? texto(ahora) : null;
  const frase = cuando && (cuando === 'NOW' ? 'is NOW' : cuando.startsWith('was') ? cuando : `is ${cuando}`);
  const estilo = ESTILOS[ahora ? diaAR(ahora) % ESTILOS.length : 0];

  return (
    <div style={{
      position: 'fixed', inset: 0, background: '#000',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{
        position: 'relative', width: 'min(100vw, calc(100vh * 1320 / 992))',
        aspectRatio: '1320 / 992', containerType: 'inline-size',
      }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/imgs/nype/grinch.webp"
          alt="That feeling when"
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
        {frase && (
          // El cartelito "editado con WhatsApp", pegado encima de los de días anteriores.
          <div style={{
            position: 'absolute', left: '67%', top: '90.4%',
            transform: `translate(-50%, -50%) rotate(${estilo.giro}deg)`,
            whiteSpace: 'nowrap', minWidth: '28.5cqw', minHeight: '7.4cqw',
            boxSizing: 'border-box', padding: '0.6cqw 1.8cqw', borderRadius: '1.3cqw',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: '4.3cqw', background: estilo.fondo, color: estilo.color,
            fontFamily: estilo.fuente, fontStyle: estilo.italica ? 'italic' : 'normal',
            fontWeight: estilo.negrita ? 700 : 400,
          }}>
            {frase}
          </div>
        )}
      </div>
    </div>
  );
}
