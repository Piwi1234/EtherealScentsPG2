/** Copos de nieve que caen despacio detrás de la cabecera de una campaña de invierno. Solo adorno: no recibe clics y se queda quieta si el
 * visitante pidió «reducir movimiento» (ver .campana-copo en globals.css). */
const COPOS = [
  { x: 5, t: 6, s: 6, d: 16, r: 0, y: 12 },
  { x: 12, t: 4, s: 4, d: 21, r: 6, y: 52 },
  { x: 19, t: 5, s: 5, d: 18, r: 3, y: 30 },
  { x: 27, t: 4, s: 4, d: 24, r: 9, y: 70 },
  { x: 36, t: 6, s: 6, d: 17, r: 2, y: 22 },
  { x: 44, t: 4, s: 4, d: 22, r: 11, y: 60 },
  { x: 55, t: 5, s: 5, d: 19, r: 5, y: 40 },
  { x: 63, t: 7, s: 7, d: 15, r: 8, y: 8 },
  { x: 71, t: 4, s: 4, d: 23, r: 1, y: 66 },
  { x: 80, t: 6, s: 6, d: 18, r: 7, y: 34 },
  { x: 88, t: 4, s: 4, d: 25, r: 4, y: 74 },
  { x: 95, t: 5, s: 5, d: 20, r: 10, y: 18 },
];

/** Estrellas que titilan: posición (% del ancho y del alto), tamaño (px), color y ritmo. */
const ESTRELLAS = [
  { x: 4, y: 22, s: 14, c: "#c9a96e", d: 4.2, r: 0 },
  { x: 11, y: 58, s: 9, c: "#dfe6f2", d: 3.4, r: 1.1 },
  { x: 21, y: 12, s: 11, c: "#dfe6f2", d: 5, r: 2.3 },
  { x: 33, y: 40, s: 16, c: "#c9a96e", d: 4.6, r: 0.6 },
  { x: 41, y: 70, s: 9, c: "#dfe6f2", d: 3.8, r: 1.8 },
  { x: 52, y: 16, s: 12, c: "#c9a96e", d: 5.2, r: 2.9 },
  { x: 61, y: 52, s: 10, c: "#dfe6f2", d: 3.6, r: 0.3 },
  { x: 69, y: 28, s: 18, c: "#c9a96e", d: 4.4, r: 1.5 },
  { x: 77, y: 76, s: 11, c: "#dfe6f2", d: 4.8, r: 2.4 },
  { x: 84, y: 14, s: 10, c: "#c9a96e", d: 3.9, r: 0.9 },
  { x: 90, y: 46, s: 15, c: "#dfe6f2", d: 5.4, r: 2 },
  { x: 96, y: 66, s: 9, c: "#c9a96e", d: 3.5, r: 1.3 },
];

export function NieveCampana() {
  return (
    <div className="campana-nieve" aria-hidden="true">
      <div className="campana-guirnalda" />
      {ESTRELLAS.map((e, i) => (
        <svg
          key={`e${i}`}
          className="campana-brillo"
          width={e.s}
          height={e.s}
          viewBox="0 0 24 24"
          fill={e.c}
          style={{ left: `${e.x}%`, top: `${e.y}%`, ["--dur" as string]: `${e.d}s`, ["--delay" as string]: `-${e.r}s` }}
        >
          <path d="M12 1l2.2 6.8L21 10l-6.8 2.2L12 19l-2.2-6.8L3 10l6.8-2.2z" />
        </svg>
      ))}
      {COPOS.map((c, i) => (
        <span
          key={i}
          className="campana-copo"
          style={{ left: `${c.x}%`, width: c.s, height: c.s, ["--dur" as string]: `${c.d}s`, ["--delay" as string]: `-${c.r}s`, ["--y" as string]: `${c.y}%`, ["--deriva" as string]: `${(i % 2 ? 1 : -1) * (10 + c.t * 3)}px` }}
        />
      ))}
    </div>
  );
}

/** Nieve para la cabecera (navbar) del tema de invierno: copos chicos que caen despacio por detrás del menú y se recortan en el borde
 * de la cabecera (el recorte lo hace este contenedor, no el header, para no cortar los menús desplegables). Posiciones fijas calculadas
 * de forma determinística (nada aleatorio: el HTML de servidor y de cliente coinciden). */
const COPOS_NAVBAR = Array.from({ length: 22 }, (_, i) => ({
  x: (i * 37 + 11) % 100,
  s: 3 + (i % 3),
  dur: 7 + ((i * 5) % 6),
  delay: (i * 1.7) % 11,
  deriva: (i % 2 ? 1 : -1) * (8 + ((i * 3) % 14)),
}));

export function NieveNavbar() {
  return (
    <div className="campana-nieve campana-nieve--navbar" aria-hidden="true">
      {COPOS_NAVBAR.map((c, i) => (
        <span
          key={i}
          className="campana-copo"
          style={{ left: `${c.x}%`, width: c.s, height: c.s, ["--dur" as string]: `${c.dur}s`, ["--delay" as string]: `-${c.delay}s`, ["--y" as string]: `${(i * 13) % 80}%`, ["--deriva" as string]: `${c.deriva}px` }}
        />
      ))}
    </div>
  );
}

/** Estrella dorada con una línea fina: el remate de la cabecera del tema de invierno. */
export function EstrellaCampana() {
  return (
    <div className="campana-estrella" aria-hidden="true">
      <svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 1l2.2 6.8L21 10l-6.8 2.2L12 19l-2.2-6.8L3 10l6.8-2.2z" />
      </svg>
      <i />
    </div>
  );
}

/** El nombre de la campaña; en el tema de invierno la última palabra va en dorado («Noche de <Invierno>»). */
export function NombreCampana({ nombre, invierno }: { nombre: string; invierno: boolean }) {
  const partes = nombre.trim().split(/\s+/);
  if (!invierno || partes.length < 2) return <>{nombre}</>;
  return (
    <>
      {partes.slice(0, -1).join(" ")} <span className="campana-titulo-acento">{partes[partes.length - 1]}</span>
    </>
  );
}
