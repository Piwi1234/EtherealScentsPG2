"use client";

export type Orden = { col: "producto" | "ml"; dir: "asc" | "desc" };

/** Encabezado de columna ordenable: un clic ordena de menor a mayor (A-Z) y otro de mayor a menor (Z-A). */
export function ThOrden({ etiqueta, col, orden, onOrden, num, minWidth }: { etiqueta: string; col: Orden["col"]; orden: Orden; onOrden: (o: Orden) => void; num?: boolean; minWidth?: number }) {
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
