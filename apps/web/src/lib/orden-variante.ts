type ConVariante = { product: { name: string; brand?: { name: string } | null }; options: { optionValue: { value: string } }[] };

const collator = new Intl.Collator("es", { sensitivity: "base", numeric: true });

/** Orden alfabético por marca y, dentro de la marca, por producto (y sus opciones); lo que no tiene marca va al final. */
export function compararMarcaProducto(a: ConVariante, b: ConVariante): number {
  const ma = a.product.brand?.name ?? "";
  const mb = b.product.brand?.name ?? "";
  if (ma !== mb) {
    if (!ma) return 1;
    if (!mb) return -1;
    return collator.compare(ma, mb);
  }
  const porNombre = collator.compare(a.product.name, b.product.name);
  if (porNombre !== 0) return porNombre;
  return collator.compare(a.options.map((o) => o.optionValue.value).join(","), b.options.map((o) => o.optionValue.value).join(","));
}

/** Copia ordenada por marca y producto; `variante` dice de dónde sacar la variante de cada elemento. */
export function ordenarPorMarcaProducto<T>(items: T[], variante: (item: T) => ConVariante): T[] {
  return [...items].sort((x, y) => compararMarcaProducto(variante(x), variante(y)));
}

export type ColumnaOrden = "compra" | "proveedor" | "marca" | "producto" | "cantidad" | "llegaron" | "faltan";
export type OrdenColumna = { col: ColumnaOrden; dir: "asc" | "desc" };
/** Orden de arranque: por marca y luego por producto, de la A a la Z. */
export const ORDEN_INICIAL: OrdenColumna = { col: "marca", dir: "asc" };

type Lectores<T> = { compra: (t: T) => string; proveedor: (t: T) => string; variante: (t: T) => ConVariante; cantidad: (t: T) => number; llegaron?: (t: T) => number; faltan?: (t: T) => number };

/** Ordena por la columna elegida; los empates se resuelven por marca y producto para que la lista quede siempre estable. */
export function ordenarPorColumna<T>(items: T[], orden: OrdenColumna, leer: Lectores<T>): T[] {
  const signo = orden.dir === "asc" ? 1 : -1;
  const principal = (a: T, b: T): number => {
    switch (orden.col) {
      case "compra":
        return collator.compare(leer.compra(a), leer.compra(b));
      case "proveedor": {
        const pa = leer.proveedor(a);
        const pb = leer.proveedor(b);
        return pa === pb ? 0 : collator.compare(pa, pb);
      }
      case "cantidad":
        return leer.cantidad(a) - leer.cantidad(b);
      case "faltan":
        return (leer.faltan?.(a) ?? 0) - (leer.faltan?.(b) ?? 0);
      case "llegaron":
        return (leer.llegaron?.(a) ?? 0) - (leer.llegaron?.(b) ?? 0);
      case "producto":
        return collator.compare(leer.variante(a).product.name, leer.variante(b).product.name);
      default:
        return compararMarcaProducto(leer.variante(a), leer.variante(b));
    }
  };
  return [...items].sort((a, b) => signo * principal(a, b) || compararMarcaProducto(leer.variante(a), leer.variante(b)));
}
