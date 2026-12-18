"use client";

import type { ColumnaOrden, OrdenColumna } from "../../lib/orden-variante";

/** Encabezado de columna ordenable de las tablas de envíos: un clic ordena A-Z y otro Z-A. */
export function ThOrdenEnvio({ etiqueta, col, orden, onOrden, num, minWidth }: { etiqueta: string; col: ColumnaOrden; orden: OrdenColumna; onOrden: (o: OrdenColumna) => void; num?: boolean; minWidth?: number }) {
  const activa = orden.col === col;
  return (
    <th className={num ? "num" : undefined} style={minWidth ? { minWidth } : undefined} aria-sort={activa ? (orden.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" className={`th-orden${activa ? " on" : ""}`} onClick={() => onOrden({ col, dir: activa && orden.dir === "asc" ? "desc" : "asc" })}>
        {etiqueta}
        <span className="th-orden-flechas" aria-hidden="true">
          <span className={activa && orden.dir === "asc" ? "on" : undefined}>▲</span>
          <span className={activa && orden.dir === "desc" ? "on" : undefined}>▼</span>
        </span>
      </button>
    </th>
  );
}
