import Link from "next/link";

export type OrdenSeguimiento = { col: "fecha" | "marca" | "producto" | "cantidad"; dir: "asc" | "desc" };

/**
 * Encabezado ordenable del Seguimiento: es un enlace que recarga la lista con `?orden=&dir=` (el orden lo hace la API, porque la
 * lista está paginada). Un clic ordena de menor a mayor (A-Z, más antiguo primero) y otro de mayor a menor; cambiar de orden vuelve a la página 1.
 */
export function ThOrdenLink({
  etiqueta,
  col,
  orden,
  baseQuery,
  num,
  minWidth,
}: {
  etiqueta: string;
  col: OrdenSeguimiento["col"];
  orden: OrdenSeguimiento;
  /** Filtros actuales (vista, estado, búsqueda…) sin orden, dir ni página. */
  baseQuery: string;
  num?: boolean;
  minWidth?: number;
}) {
  const activa = orden.col === col;
  const params = new URLSearchParams(baseQuery);
  params.set("orden", col);
  params.set("dir", activa && orden.dir === "asc" ? "desc" : "asc");
  return (
    <th className={num ? "num" : undefined} style={minWidth ? { minWidth } : undefined} aria-sort={activa ? (orden.dir === "asc" ? "ascending" : "descending") : "none"}>
      <Link href={`/dashboard/seguimiento?${params.toString()}`} className={`th-orden${activa ? " on" : ""}`} scroll={false}>
        {etiqueta}
        <span className="th-orden-flechas" aria-hidden="true">
          <span className={activa && orden.dir === "asc" ? "on" : undefined}>▲</span>
          <span className={activa && orden.dir === "desc" ? "on" : undefined}>▼</span>
        </span>
      </Link>
    </th>
  );
}
