import type { CSSProperties } from "react";
import type { CampanaActiva } from "../../lib/campana";
import type { TemaCampana } from "../../lib/types";
import { NieveCampana } from "./NieveCampana";

/**
 * Adornos y fondo animado de una campaña con tema (detrás de la cabecera de la campaña en el home y en su página). Solo adorno:
 * no recibe clics y se queda quieto si el visitante pidió «reducir movimiento» (ver .ctd en globals.css). El tema «Noche de invierno»
 * tiene su propio componente (NieveCampana); los demás salen de acá. Las partículas se generan con una semilla fija para que el
 * servidor y el navegador dibujen exactamente lo mismo.
 */

/** Tipografía propia de cada tema: se pide a Google Fonts solo cuando hay una campaña con ese tema (no pesa en el resto del sitio). */
const FUENTES: Partial<Record<TemaCampana, string>> = {
  ANO_NUEVO: "Cinzel:wght@600;700",
  DIA_DE_LA_MADRE: "Cormorant+Garamond:ital,wght@0,600;0,700;1,600",
  DIA_DE_LA_MUJER: "DM+Serif+Display",
  DIA_DEL_PADRE: "Oswald:wght@500;700",
  BLACK_FRIDAY: "Space+Grotesk:wght@600;700",
  HALLOWEEN: "Cinzel+Decorative:wght@700",
  CARNAVAL: "Fredoka:wght@500;700",
};

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type Particula = { clase: string; x: number; y?: number; s: number; dur: number; delay: number; c?: string };

function generar(n: number, seed: number, clase: string, tam: [number, number], dur: [number, number], colores: string[]): Particula[] {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => ({
    clase,
    x: 2 + r() * 96,
    y: 4 + r() * 80,
    s: tam[0] + r() * (tam[1] - tam[0]),
    dur: dur[0] + r() * (dur[1] - dur[0]),
    delay: r() * dur[1],
    c: colores[i % colores.length],
  }));
}

function Particulas({ lista }: { lista: Particula[] }) {
  return (
    <>
      {lista.map((p, i) => (
        <span
          key={`${p.clase}${i}`}
          className={`ctd ctd-${p.clase}${i % 2 ? " ctd--extra" : ""}`}
          style={{ left: `${p.x}%`, top: p.clase === "fuego" || p.clase === "brillo" || p.clase === "barra" || p.clase === "niebla" ? `${p.y}%` : undefined, ["--s" as string]: `${p.s}px`, ["--dur" as string]: `${p.dur}s`, ["--delay" as string]: `-${p.delay}s`, ["--c" as string]: p.c } as CSSProperties}
        />
      ))}
    </>
  );
}

function Peonia({ className }: { className: string }) {
  const petalos: [number, number, number, string][] = [
    [0, 22, 30, "#e98aa3"], [72, 22, 30, "#e98aa3"], [144, 22, 30, "#e98aa3"], [216, 22, 30, "#e98aa3"], [288, 22, 30, "#e98aa3"],
    [36, 14, 22, "#f2a9bb"], [108, 14, 22, "#f2a9bb"], [180, 14, 22, "#f2a9bb"], [252, 14, 22, "#f2a9bb"], [324, 14, 22, "#f2a9bb"],
    [0, 6, 14, "#fbd0da"], [90, 6, 14, "#fbd0da"], [180, 6, 14, "#fbd0da"], [270, 6, 14, "#fbd0da"],
  ];
  return (
    <svg className={`ctd-flor ${className}`} viewBox="0 0 100 100" aria-hidden="true">
      <path d="M50 60 C 20 80 10 100 0 110" stroke="#7b9a7e" strokeWidth="3" fill="none" />
      {petalos.map(([a, t, ry, f], i) => (
        <ellipse key={i} cx="50" cy="50" rx={ry === 30 ? 18 : ry === 22 ? 14 : 10} ry={ry} transform={`rotate(${a} 50 50) translate(0 -${t})`} fill={f} opacity=".95" />
      ))}
      <circle cx="50" cy="50" r="5" fill="#e2b04a" />
    </svg>
  );
}

function Mariposa({ color, className }: { color: string; className: string }) {
  return (
    <span className={`ctd ctd-vuelo ${className}`}>
      <svg className="ctd-ala" viewBox="0 0 40 40" aria-hidden="true">
        <ellipse cx="12" cy="14" rx="11" ry="13" fill={color} transform="rotate(-20 12 14)" />
        <ellipse cx="28" cy="14" rx="11" ry="13" fill={color} transform="rotate(20 28 14)" />
        <ellipse cx="13" cy="28" rx="8" ry="9" fill={color} opacity=".8" />
        <ellipse cx="27" cy="28" rx="8" ry="9" fill={color} opacity=".8" />
        <rect x="19" y="8" width="2" height="26" rx="1" fill="#2f1f55" />
      </svg>
    </span>
  );
}

function Murcielago({ className }: { className: string }) {
  return (
    <span className={`ctd ctd-vuelo ${className}`}>
      <svg className="ctd-ala ctd-ala--v" viewBox="0 0 60 30" aria-hidden="true">
        <path d="M30 8 C 26 2 18 0 8 4 C 14 6 14 12 18 16 C 20 12 24 12 26 16 L30 22 L34 16 C 36 12 40 12 42 16 C 46 12 46 6 52 4 C 42 0 34 2 30 8Z" fill="#0a0612" />
      </svg>
    </span>
  );
}

function Mascara({ className }: { className: string }) {
  const pluma = (a: number, sc: number, col: string) => (
    <g transform={`translate(100 96) rotate(${a}) scale(${sc})`}>
      <path d="M0 0 C 15 -26 16 -66 0 -100 C -16 -66 -15 -26 0 0Z" fill={col} />
      <path d="M0 -6 V -82" stroke="rgba(255,255,255,.35)" strokeWidth="1.5" />
    </g>
  );
  return (
    <svg className={`ctd-mascara ${className}`} viewBox="0 0 200 190" aria-hidden="true">
      {pluma(-82, 0.78, "#2e3a9a")}
      {pluma(82, 0.78, "#2e3a9a")}
      {pluma(-60, 0.92, "#f5a21b")}
      {pluma(60, 0.92, "#f5a21b")}
      {pluma(-34, 1.02, "#4a6fd8")}
      {pluma(34, 1.02, "#4a6fd8")}
      {pluma(0, 1.1, "#e8346f")}
      <path fillRule="evenodd" fill="#f5c21b" stroke="#e8346f" strokeWidth="3" d="M16 112 C 18 92 60 88 100 102 C 140 88 182 92 184 112 C 186 138 150 164 120 152 C 108 147 104 140 100 140 C 96 140 92 147 80 152 C 50 164 14 138 16 112Z M40 118 C 50 104 78 106 91 120 C 85 135 58 140 40 118Z M160 118 C 150 104 122 106 109 120 C 115 135 142 140 160 118Z" />
      <g stroke="#1c1f5a" strokeWidth="2" fill="none" strokeLinecap="round">
        <path d="M30 106 c 6 -9 18 -8 16 0 s -9 5 -7 -1" />
        <path d="M170 106 c -6 -9 -18 -8 -16 0 s 9 5 7 -1" />
        <path d="M50 134 c 8 6 20 4 26 -4 M150 134 c -8 6 -20 4 -26 -4" />
        <path d="M64 100 c 8 -4 16 -2 22 4 M136 100 c -8 -4 -16 -2 -22 4" />
      </g>
      <path d="M100 96 L108 108 L100 122 L92 108Z" fill="#e8346f" stroke="#1c1f5a" strokeWidth="1.5" />
      <circle cx="100" cy="108" r="2.5" fill="#fff" />
    </svg>
  );
}

const VENUS = (
  <>
    <circle cx="40" cy="40" r="26" />
    <path d="M40 66 V108 M22 88 H58" />
  </>
);

function contenido(tema: TemaCampana, anio: number) {
  switch (tema) {
    case "ANO_NUEVO":
      return (
        <>
          <span className="ctd-anio">{anio}</span>
          <Particulas
            lista={[
              { clase: "fuego", x: 14, y: 14, s: 150, dur: 3.6, delay: 0, c: "#d8b866" },
              { clase: "fuego", x: 84, y: 10, s: 170, dur: 3.6, delay: 1.2, c: "#c9d2e6" },
              { clase: "fuego", x: 50, y: 40, s: 120, dur: 3.6, delay: 2.1, c: "#d8b866" },
              { clase: "fuego", x: 70, y: 66, s: 110, dur: 3.6, delay: 0.6, c: "#c9d2e6" },
              ...generar(24, 11, "confeti", [5, 9], [5, 9], ["#d8b866", "#c9d2e6", "#f6efe0", "#b08a3e"]),
              ...generar(10, 12, "brillo", [10, 20], [2, 4], ["#d8b866"]),
            ]}
          />
        </>
      );
    case "DIA_DE_LA_MADRE":
      return (
        <>
          <Peonia className="ctd-flor--a" />
          <Peonia className="ctd-flor--b" />
          <Peonia className="ctd-flor--c" />
          <Peonia className="ctd-flor--d" />
          <Particulas lista={generar(16, 21, "petalo", [10, 18], [8, 13], ["#f2a9bb", "#e98aa3", "#fbd0da", "#d97690"])} />
        </>
      );
    case "SAN_VALENTIN":
      return (
        <>
          <span className="ctd-marco" />
          <Particulas lista={generar(18, 31, "corazon", [12, 30], [7, 12], ["#ff6f8e", "#e5b86b", "#ff9bb0", "#d4294f"])} />
        </>
      );
    case "DIA_DE_LA_MUJER":
      return (
        <>
          <span className="ctd-curvas" />
          <svg className="ctd-venus ctd-venus--a" viewBox="0 0 80 112" fill="none" stroke="currentColor" strokeWidth="4" aria-hidden="true">{VENUS}</svg>
          <svg className="ctd-venus ctd-venus--b" viewBox="0 0 80 112" fill="none" stroke="currentColor" strokeWidth="4" aria-hidden="true">{VENUS}</svg>
          <Mariposa color="#9b6fe0" className="ctd-vuelo--1" />
          <Mariposa color="#e0b25a" className="ctd-vuelo--2" />
          <Mariposa color="#c7a2f2" className="ctd-vuelo--3" />
          <Mariposa color="#6a3fc4" className="ctd-vuelo--4" />
        </>
      );
    case "DIA_DEL_PADRE":
      return (
        <>
          <span className="ctd-costura" />
          <svg className="ctd-corbata" viewBox="0 0 70 170" aria-hidden="true">
            <path d="M22 0 H48 L44 24 H26Z" fill="#c4783a" />
            <path d="M26 24 H44 L58 150 L35 170 L12 150Z" fill="#8f4f1d" />
            <path d="M35 40 V160" stroke="rgba(242,230,212,.35)" strokeWidth="2" />
          </svg>
          <Particulas lista={generar(9, 41, "humo", [90, 160], [10, 16], ["#f2e6d4"])} />
        </>
      );
    case "BLACK_FRIDAY":
      return (
        <>
          <span className="ctd-rejilla" />
          <span className="ctd-esquina ctd-esquina--a" />
          <span className="ctd-esquina ctd-esquina--b" />
          {[
            { y: 6, c: "#ff2fa0" }, { y: 18, c: "#19e3ff" }, { y: 34, c: "#ff2fa0" }, { y: 52, c: "#19e3ff" }, { y: 70, c: "#ff2fa0" }, { y: 86, c: "#19e3ff" },
          ].map((b, i) => (
            <Particulas key={i} lista={[{ clase: "barra", x: -40, y: b.y, s: 260 + i * 40, dur: 5 + (i % 3) * 1.4, delay: i * 1.7, c: b.c }]} />
          ))}
        </>
      );
    case "HALLOWEEN":
      return (
        <>
          <span className="ctd-luna" />
          <svg className="ctd-rama" viewBox="0 0 360 260" aria-hidden="true">
            <path d="M0 40 C 80 50 120 80 200 70 M90 62 C 100 110 130 130 150 170 M200 70 C 240 60 270 30 320 20 M140 72 C 160 40 190 30 210 10" stroke="#0a0612" strokeWidth="7" fill="none" strokeLinecap="round" />
          </svg>
          <Particulas lista={generar(4, 51, "niebla", [380, 620], [26, 38], ["#be96e6"])} />
          <Murcielago className="ctd-vuelo--1" />
          <Murcielago className="ctd-vuelo--2" />
          <Murcielago className="ctd-vuelo--3" />
          <Murcielago className="ctd-vuelo--4" />
        </>
      );
    case "CARNAVAL":
      return (
        <>
          <svg className="ctd-serpentina" viewBox="0 0 1280 120" preserveAspectRatio="none" aria-hidden="true">
            <path className="ctd-serp-a" d="M-10 40 C 120 120 200 -20 330 60 S 520 140 640 40 S 900 -10 1020 70 S 1200 110 1290 30" stroke="#ffd23f" strokeWidth="5" fill="none" strokeLinecap="round" strokeDasharray="26 16" />
          </svg>
          <Mascara className="ctd-mascara--a" />
          <Mascara className="ctd-mascara--b" />
          <Particulas lista={generar(30, 61, "confeti", [6, 10], [4, 8], ["#ffd23f", "#2ee6c5", "#ffffff", "#ff6fa8", "#6fd0ff"])} />
        </>
      );
    default:
      return null;
  }
}

export function DecoracionCampana({ campana }: { campana: Pick<CampanaActiva, "tema" | "fin"> }) {
  if (campana.tema === "NOCHE_DE_INVIERNO") return <NieveCampana />;
  if (campana.tema === "ESTANDAR") return null;
  const fin = new Date(campana.fin);
  // El año que se estrena: una campaña de Año Nuevo que termina en enero muestra ese año; si termina en diciembre, el siguiente.
  const anio = fin.getMonth() === 11 ? fin.getFullYear() + 1 : fin.getFullYear();
  const fuente = FUENTES[campana.tema];
  return (
    <>
      {fuente && <link rel="stylesheet" href={`https://fonts.googleapis.com/css2?family=${fuente}&display=swap`} precedence="default" />}
      <div className={`ctd-wrap ctd-wrap--${campana.tema.toLowerCase()}`} aria-hidden="true">
        {contenido(campana.tema, anio)}
      </div>
    </>
  );
}
