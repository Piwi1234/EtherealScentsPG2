"use client";

import { useEffect, useRef, useState } from "react";
import { addLineaSolicitud, API_ORIGIN, ApiError, addDetalleCompra, addDetalleVenta, apiGet, getPresentaciones, getProductsStockSummary, type ProductStock } from "../../lib/api";
import type {
  AttributeType,
  AttributeVariantMode,
  Brand,
  Category,
  Page,
  PresentacionVenta,
  Product,
  ProductVariant,
  TipoProforma,
} from "../../lib/types";
import { precioFinalPresentacion } from "../../lib/catalog-display";
import { ordenarVariantes } from "../../lib/variant-order";
import { StockCell } from "../StockCell";
import { Selector } from "../stock/ExistenciasLista";

const DEBOUNCE_MS = 300;
const PAGE_SIZE = 24;
const FLASH_MS = 2000;

// Imágenes subidas antes de la migración a R2 tienen imageUrl relativo ("/uploads/..."); las nuevas
// ya vienen con la URL pública completa.
function productImageSrc(imageUrl: string | null): string | null {
  if (!imageUrl) return null;
  return imageUrl.startsWith("http") ? imageUrl : `${API_ORIGIN}${imageUrl}`;
}

function attributeValueLabel(pv: Product["attributeValues"][number]): string {
  if (pv.option) return pv.option.value;
  if (pv.valueText !== null) return pv.valueText;
  if (pv.valueNumber !== null) return pv.valueNumber;
  if (pv.valueBoolean !== null) return pv.valueBoolean ? "Sí" : "No";
  return "—";
}

function productAttributeCell(product: Product, attributeId: string): string {
  const fromValues = product.attributeValues.filter((pv) => pv.attributeId === attributeId).map(attributeValueLabel);
  const fromVariantValues = product.variantOptionValues
    .filter((v) => v.attributeId === attributeId)
    .map((v) => v.value);
  const values = Array.from(new Set([...fromValues, ...fromVariantValues]));
  return values.length > 0 ? values.join(", ") : "—";
}

type ExtraColumn = { id: string; name: string; type: AttributeType; variantMode: AttributeVariantMode };

// Una fila de la tabla: un producto sin variantes con precio propio ocupa una sola; uno con varias (ej. "Tamaño" 50 ML y
// 100 ML) ocupa una por variante, y cada una se agrega por separado.
type FilaProducto = {
  /** Identifica la fila (la variante, o el producto si no tiene variantes) para el estado por fila. */
  rowKey: string;
  product: Product;
  variant: ProductVariant | undefined;
  /** Primera fila del producto: lleva el código, la marca y el nombre completos. */
  esPrimera: boolean;
  totalVariantes: number;
  /** Posición del producto en el grupo, para alternar el sombreado por producto y no por fila. */
  indice: number;
};

function filasDe(products: Product[], mostrarVariante: (variant: ProductVariant) => boolean = () => true): FilaProducto[] {
  const filas: FilaProducto[] = [];
  products.forEach((product, indice) => {
    const visibles = product.variants.filter(mostrarVariante);
    // Un producto cuyas variantes quedaron todas ocultas (decant sin presentaciones) no aparece.
    if (product.variants.length > 0 && visibles.length === 0) return;
    const variantes: (ProductVariant | undefined)[] = visibles.length > 0 ? ordenarVariantes(visibles) : [undefined];
    variantes.forEach((variant, i) => {
      filas.push({ rowKey: variant?.id ?? product.id, product, variant, esPrimera: i === 0, totalVariantes: visibles.length, indice });
    });
  });
  return filas;
}

/**
 * Página completa (no modal, no inline) para elegir qué producto agregar a una proforma — tabla
 * acotada a lo que hace falta para decidir qué agregar: imagen, código, marca, nombre, los
 * atributos marcados `mostrarEnProforma` (cada variante con precio propio es su propia fila, igual que
 * en `/dashboard/products`, así que su valor se muestra como texto), descuento y precio final Bs. Más una columna de Cantidad y un botón "Agregar"
 * por fila, que suma la línea sin salir de la página — así se pueden cargar varios productos
 * seguidos. Mismos filtros en cascada que Productos (categoría → subcategoría → marca → búsqueda);
 * no se cargan productos hasta elegir al menos uno (2000+ productos en catálogo, no tiene sentido
 * traer todo de una).
 */
export function AgregarProductoBrowser({
  proformaId,
  tipo,
  modo,
  cantidadesIniciales = {},
  onAgregado,
}: {
  /** Id de la proforma, o de la solicitud de stock cuando `modo` es "SOLICITUD". */
  proformaId: string;
  tipo: TipoProforma;
  /** "SOLICITUD": agrega productos a una solicitud de stock (solo producto y cantidad, sin costos ni precios). */
  modo?: "SOLICITUD";
  /** Piezas que la proforma ya tiene por variante (varianteId → cantidad), para no duplicar líneas. */
  cantidadesIniciales?: Record<string, number>;
  /** Se llama después de cada producto agregado (la página de ventas refresca con eso el total de la nota). */
  onAgregado?: () => void;
}) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [rootCategoryId, setRootCategoryId] = useState("");
  const [subCategoryId, setSubCategoryId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [page, setPage] = useState<Page<Product> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Lo disponible en tránsito por variante (no viene en /products): se pide aparte, igual que en la tabla de Productos.
  const [stockByProduct, setStockByProduct] = useState<Record<string, ProductStock>>({});
  const [selectedMultiValueByCell, setSelectedMultiValueByCell] = useState<Record<string, string>>({});
  const [enProforma, setEnProforma] = useState<Record<string, number>>(cantidadesIniciales);
  const [cantidadByProduct, setCantidadByProduct] = useState<Record<string, number>>({});
  // Tras agregar, el foco vuelve al buscador para escribir el siguiente producto sin tocar el mouse.
  const buscadorRef = useRef<HTMLInputElement>(null);
  // Venta de variantes unidad=ML: se elige una presentación (subvariante) en vez de cantidad+precio
  // libres — ver AgregarProductoBrowser.tsx en el plan de "Variantes fraccionadas por ml".
  const [presentacionesByVariant, setPresentacionesByVariant] = useState<Record<string, PresentacionVenta[]>>({});
  const [presentacionIdByProduct, setPresentacionIdByProduct] = useState<Record<string, string>>({});
  const [numPresentacionesByProduct, setNumPresentacionesByProduct] = useState<Record<string, number>>({});
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [addedFlash, setAddedFlash] = useState<Record<string, boolean>>({});
  const [rowError, setRowError] = useState<Record<string, string>>({});
  // Solo aplica a VENTA: qué precio del catálogo se manda como precioUnitario de la línea.
  const [precioTipo, setPrecioTipo] = useState<"MAY" | "FINAL">("FINAL");

  const rootCategoryOptions = categories.filter((c) => c.parentId === null);
  const subCategoryOptions = categories.filter((c) => c.parentId === rootCategoryId);
  const effectiveCategoryId = subCategoryId || rootCategoryId;
  const relevantCategoryIdsForBrands = subCategoryId ? [subCategoryId] : subCategoryOptions.map((c) => c.id);
  const availableBrands = effectiveCategoryId
    ? brands.filter((b) => b.categories.some((bc) => relevantCategoryIdsForBrands.includes(bc.categoryId)))
    : [];
  const hasAnyFilter = Boolean(effectiveCategoryId || brandId || debouncedSearch.trim());

  useEffect(() => {
    apiGet<Category[]>("/categories").then(setCategories).catch(() => {});
    apiGet<Brand[]>("/brands").then(setBrands).catch(() => {});
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(searchInput), DEBOUNCE_MS);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  useEffect(() => {
    setCurrentPage(1);
  }, [effectiveCategoryId, brandId, debouncedSearch]);

  useEffect(() => {
    if (!hasAnyFilter) {
      setPage(null);
      return;
    }
    setLoading(true);
    setError("");
    const params = new URLSearchParams({ page: String(currentPage), pageSize: String(PAGE_SIZE), orden: "nombre" });
    if (effectiveCategoryId) params.set("categoryId", effectiveCategoryId);
    if (brandId) params.set("brandId", brandId);
    if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
    apiGet<Page<Product>>(`/products?${params.toString()}`)
      .then((result) => {
        setPage(result);
        return getProductsStockSummary(result.items.map((item) => item.id)).then(setStockByProduct);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCategoryId, brandId, debouncedSearch, currentPage]);

  function handleRootCategoryChange(id: string) {
    setRootCategoryId(id);
    setSubCategoryId("");
    setBrandId("");
  }

  function handleSubCategoryChange(id: string) {
    setSubCategoryId(id);
    setBrandId("");
  }

  // Trae las presentaciones de cualquier variante unidad=ML de la página actual que todavía no esté en
  // caché (lazy — no todas las filas son ML).
  useEffect(() => {
    if (!page || tipo !== "VENTA") return;
    const toFetch = new Set<string>();
    for (const product of page.items) {
      for (const variant of product.variants) {
        if (variant.unidad === "ML" && !presentacionesByVariant[variant.id]) toFetch.add(variant.id);
      }
    }
    toFetch.forEach((varianteId) => {
      getPresentaciones(varianteId).then((list) =>
        setPresentacionesByVariant((prev) => ({ ...prev, [varianteId]: list })),
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, tipo]);

  /** Presentación de una variante en ml: la que se eligió en su fila o, si no, la primera activa. */
  function presentacionEfectiva(rowKey: string, varianteId: string | undefined): PresentacionVenta | undefined {
    const activas = (varianteId ? presentacionesByVariant[varianteId] ?? [] : []).filter((p) => p.activo);
    return activas.find((p) => p.id === presentacionIdByProduct[rowKey]) ?? activas[0];
  }

  /** Desplegable de presentaciones (5 ML, 10 ML…) de una variante en ml; el precio de la fila cambia con la elegida. */
  function selectorPresentacion(rowKey: string, variant: ProductVariant) {
    const activas = (presentacionesByVariant[variant.id] ?? []).filter((p) => p.activo);
    if (activas.length === 0) return <span className="cell-muted">…</span>;
    return (
      <select
        className="field"
        style={{ minWidth: 90 }}
        aria-label="Presentación"
        value={presentacionEfectiva(rowKey, variant.id)?.id}
        onChange={(e) => setPresentacionIdByProduct((prev) => ({ ...prev, [rowKey]: e.target.value }))}
      >
        {activas.map((p) => (
          <option key={p.id} value={p.id}>{p.cantidadMl} ML</option>
        ))}
      </select>
    );
  }

  function renderAttributeCell(product: Product, column: ExtraColumn, variant: ProductVariant | undefined, rowKey: string) {
    if (column.variantMode === "PRICED_VARIANT") {
      // Decants (ml) en una venta: en lugar del valor de la variante ("DECANT") se elige la presentación, igual que en Productos.
      if (tipo === "VENTA" && variant?.unidad === "ML") return selectorPresentacion(rowKey, variant);
      // Cada variante con precio propio es su propia fila: se muestra el valor de ESTA variante, sin desplegable.
      return variant?.options.find((o) => o.optionValue.attributeId === column.id)?.optionValue.value ?? "—";
    }

    if (column.variantMode === "MULTI_VALUE") {
      const matches = product.variantOptionValues.filter((v) => v.attributeId === column.id);
      if (matches.length === 0) return "—";
      // Con un solo valor posible no hace falta un desplegable: el select solo tiene sentido si hay algo entre qué elegir.
      if (matches.length === 1) return matches[0].value;
      const cellKey = `${variant?.id ?? product.id}:${column.id}`;
      const selectedValueId = selectedMultiValueByCell[cellKey] ?? matches[0].id;
      return (
        <select
          className="field"
          style={{ minWidth: 110 }}
          value={selectedValueId}
          onChange={(e) => setSelectedMultiValueByCell((prev) => ({ ...prev, [cellKey]: e.target.value }))}
        >
          {matches.map((v) => (
            <option key={v.id} value={v.id}>{v.value}</option>
          ))}
        </select>
      );
    }

    if (column.type === "SELECT") {
      const matches = product.attributeValues.filter((pv) => pv.attributeId === column.id && pv.optionId);
      if (matches.length === 0) return "—";
      if (matches.length === 1) return matches[0].option!.value;
      const cellKey = `${variant?.id ?? product.id}:${column.id}`;
      const selectedOptionId = selectedMultiValueByCell[cellKey] ?? matches[0].optionId!;
      return (
        <select
          className="field"
          style={{ minWidth: 110 }}
          value={selectedOptionId}
          onChange={(e) => setSelectedMultiValueByCell((prev) => ({ ...prev, [cellKey]: e.target.value }))}
        >
          {matches.map((pv) => (
            <option key={pv.optionId} value={pv.optionId!}>{pv.option!.value}</option>
          ))}
        </select>
      );
    }

    return productAttributeCell(product, column.id);
  }

  // Columnas de atributos: solo los marcados `mostrarEnProforma`, y solo los que efectivamente
  // aparecen en los productos pasados (evita columnas vacías de otras categorías). El de tipo
  // PRICED_VARIANT (si está marcado) muestra el valor de la variante de cada fila. Factoreada aparte (antes era un solo cálculo sobre TODA la página) para
  // poder aplicarla por separado a cada grupo de productGroups, ver más abajo.
  function computeAtributosColumns(products: Product[]): ExtraColumn[] {
    const map = new Map<string, ExtraColumn>();
    for (const product of products) {
      for (const pv of product.attributeValues) {
        if (pv.attribute.mostrarEnProforma) {
          map.set(pv.attributeId, { id: pv.attributeId, name: pv.attribute.name, type: pv.attribute.type, variantMode: pv.attribute.variantMode });
        }
      }
      for (const v of product.variantOptionValues) {
        if (v.attribute.mostrarEnProforma) {
          map.set(v.attributeId, { id: v.attributeId, name: v.attribute.name, type: v.attribute.type, variantMode: v.attribute.variantMode });
        }
      }
    }
    return Array.from(map.values());
  }

  // Mismo criterio que /dashboard/products (ver su comentario): si los resultados filtrados mezclan
  // categorías (ej. "Todas" + búsqueda libre puede traer categorías raíz distintas, o dos
  // subcategorías de una misma raíz con atributos propios distintos entre sí), agruparlos evita que
  // las columnas de atributo de una se mezclen con las de la otra. Se agrupa por la categoría EXACTA
  // del producto (product.category, la hoja real) y no solo por raíz. Con un solo grupo (el caso
  // normal, con categoría ya filtrada) no cambia nada visualmente.
  function resolveRootCategory(categoryId: string): Category | undefined {
    let current = categories.find((c) => c.id === categoryId);
    while (current?.parentId) {
      current = categories.find((c) => c.id === current!.parentId);
    }
    return current;
  }

  function categoryGroupLabel(category: Category): string {
    const root = resolveRootCategory(category.id);
    if (root && root.id !== category.id) return `${root.name} · ${category.name}`;
    return category.name;
  }

  const productGroups: { key: string; category: Category; label: string; products: Product[]; columns: ExtraColumn[] }[] = (() => {
    const map = new Map<string, { category: Category; products: Product[] }>();
    for (const product of page?.items ?? []) {
      const key = product.categoryId;
      const existing = map.get(key);
      if (existing) existing.products.push(product);
      else map.set(key, { category: product.category, products: [product] });
    }
    return Array.from(map.entries()).map(([key, g]) => ({
      key,
      ...g,
      label: categoryGroupLabel(g.category),
      columns: computeAtributosColumns(g.products),
    }));
  })();

  async function handleAgregar(product: Product, variant: ProductVariant | undefined, rowKey: string) {
    if (!variant) return;
    setSubmittingId(rowKey);
    setRowError((prev) => ({ ...prev, [rowKey]: "" }));
    try {
      if (modo === "SOLICITUD") {
        const cantidad = cantidadByProduct[rowKey] ?? 1;
        await addLineaSolicitud(proformaId, { varianteId: variant.id, cantidad });
        setEnProforma((prev) => ({ ...prev, [variant.id]: (prev[variant.id] ?? 0) + cantidad }));
      } else if (tipo === "VENTA" && variant.unidad === "ML") {
        const presentacionVentaId = presentacionEfectiva(rowKey, variant.id)?.id;
        const numPresentaciones = numPresentacionesByProduct[rowKey] ?? 1;
        if (!presentacionVentaId) {
          setRowError((prev) => ({ ...prev, [rowKey]: "Elegí una presentación." }));
          setSubmittingId(null);
          return;
        }
        await addDetalleVenta(proformaId, { varianteId: variant.id, presentacionVentaId, numPresentaciones });
      } else if (tipo === "VENTA") {
        const cantidad = cantidadByProduct[rowKey] ?? 1;
        const precioUnitario = precioTipo === "MAY" ? variant.wholesalePriceBs : variant.finalPriceBs;
        await addDetalleVenta(proformaId, { varianteId: variant.id, cantidad, precioUnitario });
        setEnProforma((prev) => ({ ...prev, [variant.id]: (prev[variant.id] ?? 0) + cantidad }));
      } else {
        // Sin proveedor acá a propósito — se elige después, directo en la proforma ya creada (ver
        // ProformaDetalleTable), para no interrumpir el flujo rápido de cargar varios productos.
        const cantidad = cantidadByProduct[rowKey] ?? 1;
        await addDetalleCompra(proformaId, {
          varianteId: variant.id,
          cantidad,
          precioCompra: Number(variant.purchasePrice),
          costoEnvio: Number(product.category.shippingCost ?? 0),
          costoSeguridad: Number(product.category.securityCost ?? 0),
          costoLogistica: Number(product.category.logisticsCost ?? 0),
        });
        setEnProforma((prev) => ({ ...prev, [variant.id]: (prev[variant.id] ?? 0) + cantidad }));
      }
      onAgregado?.();
      setAddedFlash((prev) => ({ ...prev, [rowKey]: true }));
      setTimeout(() => setAddedFlash((prev) => ({ ...prev, [rowKey]: false })), FLASH_MS);
      setCantidadByProduct((prev) => ({ ...prev, [rowKey]: 1 }));
      buscadorRef.current?.focus();
      buscadorRef.current?.select();
      setNumPresentacionesByProduct((prev) => ({ ...prev, [rowKey]: 1 }));
    } catch (e) {
      setRowError((prev) => ({ ...prev, [rowKey]: e instanceof ApiError ? e.message : String(e) }));
    } finally {
      setSubmittingId(null);
    }
  }

  const totalPages = page ? Math.max(1, Math.ceil(page.total / page.pageSize)) : 1;

  return (
    <div>
      <div className="ex-toolbar">
        <label className="ex-search">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input ref={buscadorRef} type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Buscar por nombre, código o marca…" aria-label="Buscar productos" />
        </label>
        <Selector etiqueta="Categoría" texto={rootCategoryOptions.find((c) => c.id === rootCategoryId)?.name ?? "Todas"} activo={Boolean(rootCategoryId)} valor={rootCategoryId} onChange={handleRootCategoryChange}>
          <option value="">Todas</option>
          {rootCategoryOptions.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Selector>
        <Selector
          etiqueta="Subcategoría"
          texto={subCategoryOptions.find((c) => c.id === subCategoryId)?.name ?? "Todas"}
          activo={Boolean(subCategoryId)}
          valor={subCategoryId}
          onChange={handleSubCategoryChange}
          disabled={!rootCategoryId}
        >
          <option value="">Todas</option>
          {subCategoryOptions.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Selector>
        <Selector etiqueta="Marca" texto={availableBrands.find((b) => b.id === brandId)?.name ?? "Todas"} activo={Boolean(brandId)} valor={brandId} onChange={setBrandId} disabled={!effectiveCategoryId}>
          <option value="">Todas</option>
          {availableBrands.map((b) => (
            <option key={b.id} value={b.id}>{b.name}</option>
          ))}
        </Selector>
        {tipo === "VENTA" && (
          <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span className="cell-muted" style={{ fontSize: 12.5 }}>Precio a la nota</span>
            <div className="seg" role="group" aria-label="Precio a enviar a la proforma">
              <button type="button" className={precioTipo === "FINAL" ? "on" : undefined} onClick={() => setPrecioTipo("FINAL")}>
                Final Bs
              </button>
              <button type="button" className={precioTipo === "MAY" ? "on" : undefined} onClick={() => setPrecioTipo("MAY")}>
                May Bs
              </button>
            </div>
          </div>
        )}
      </div>

      {error && <p className="error-text">{error}</p>}
      {!hasAnyFilter && (
        <p className="cell-muted">Elegí una categoría, marca, o buscá por nombre/código para ver productos.</p>
      )}
      {hasAnyFilter && loading && <p className="cell-muted">Buscando...</p>}
      {hasAnyFilter && !loading && page && page.items.length === 0 && (
        <p className="cell-muted">No hay productos con esos filtros.</p>
      )}

      {hasAnyFilter && !loading && page && page.items.length > 0 && (
        <>
          {productGroups.map((group) => (
            <div key={group.key} style={{ marginBottom: 24 }}>
              {/* Encabezado de categoría solo cuando hay más de un grupo — con un único grupo (el
                  caso normal, con categoría ya filtrada) se ve exactamente igual que antes. */}
              {productGroups.length > 1 && (
                <h3 style={{ margin: "0 0 8px", fontSize: 14, fontWeight: 700, color: "var(--color-text)" }}>
                  {group.label}
                  <span className="cell-muted" style={{ fontWeight: 400, marginLeft: 6 }}>
                    ({group.products.length})
                  </span>
                </h3>
              )}
              <div className="table-scroll">
                <table className="table table-minimal table-compact table-por-producto">
                  <thead>
                    <tr>
                      <th>Stock</th>
                      <th>Imagen</th>
                      <th>ID Producto</th>
                      <th>Marca</th>
                      <th>Nombre</th>
                      {group.columns.map((column) => (
                        <th key={column.id}>{column.name}</th>
                      ))}
                      <th className="num">Descuento Bs</th>
                      <th className="num">{tipo === "VENTA" && precioTipo === "MAY" ? "▸ " : ""}May Bs</th>
                      <th className="num">{tipo === "VENTA" && precioTipo === "FINAL" ? "▸ " : ""}Precio Final Bs</th>
                      <th className="num">Cantidad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filasDe(group.products, (v) => v.unidad !== "ML" || modo === "SOLICITUD" || (tipo === "VENTA" && (presentacionesByVariant[v.id] ?? []).some((p) => p.activo))).map(({ rowKey, product, variant: selectedVariant, esPrimera, totalVariantes, indice }) => {
                  const multiple = totalVariantes > 1;
                  const priceSource = selectedVariant ?? product;
                  const esVentaMl = tipo === "VENTA" && selectedVariant?.unidad === "ML";
                  const esCompraMl = tipo === "COMPRA" && selectedVariant?.unidad === "ML";
                  const presentacionesDeVariante = selectedVariant ? presentacionesByVariant[selectedVariant.id] ?? [] : [];
                  const presentacionActiva = presentacionesDeVariante.filter((p) => p.activo);
                  const presentacionSeleccionada = esVentaMl ? presentacionEfectiva(rowKey, selectedVariant?.id) : undefined;
                  // Si la categoría no muestra la columna del tamaño, el desplegable de presentaciones va junto al nombre.
                  const sinColumnaTamano = !group.columns.some((c) => c.variantMode === "PRICED_VARIANT");
                  return (
                    <tr
                      key={rowKey}
                      className={[indice % 2 === 1 ? "pt-alt" : "", multiple && esPrimera ? "pt-first" : "", multiple && !esPrimera ? "pt-cont" : ""].filter(Boolean).join(" ")}
                    >
                      <td>
                        <StockCell
                          disponible={selectedVariant?.stockDisponible ?? product.stockDisponible}
                          reservado={selectedVariant?.stockReservado ?? product.stockReservado}
                          sinTransito={selectedVariant?.unidad === "ML"}
                          transito={(selectedVariant ? stockByProduct[product.id]?.variantes[selectedVariant.id]?.disponibleTransito : stockByProduct[product.id]?.disponibleTransito) ?? 0}
                        />
                      </td>
                      <td>
                        {productImageSrc(selectedVariant?.imageUrl ?? product.imageUrl) ? (
                          <img
                            src={productImageSrc(selectedVariant?.imageUrl ?? product.imageUrl)!}
                            alt={product.name}
                            style={{ width: 36, height: 36, objectFit: "cover", borderRadius: 6, border: "1px solid var(--line)" }}
                          />
                        ) : (
                          <span className="cell-muted">—</span>
                        )}
                      </td>
                      <td className="cell-code">{esPrimera ? product.productCode : ""}</td>
                      <td className="cell-muted">{esPrimera ? (product.brand?.name ?? "—") : ""}</td>
                      <td className="cell-primary">
                        {product.name}
                        {esVentaMl && sinColumnaTamano && selectedVariant && <div style={{ marginTop: 4 }}>{selectorPresentacion(rowKey, selectedVariant)}</div>}
                      </td>
                      {group.columns.map((column) => (
                        <td key={column.id}>{renderAttributeCell(product, column, selectedVariant, rowKey)}</td>
                      ))}
                      <td className="num"><span className="unit">Bs</span> {priceSource.discountBs}</td>
                      <td className={`num${tipo === "VENTA" && precioTipo === "MAY" ? " cell-primary" : ""}`}>
                        {esVentaMl ? "—" : (
                          <>
                            <span className="unit">Bs</span> {priceSource.wholesalePriceBs.toFixed(2)}
                          </>
                        )}
                      </td>
                      <td className={`num${tipo !== "VENTA" || precioTipo === "FINAL" ? " cell-primary" : ""}`}>
                        {esVentaMl ? (
                          presentacionSeleccionada ? (
                            <>
                              <span className="unit">Bs</span> {precioFinalPresentacion(presentacionSeleccionada).toFixed(2)} c/u
                            </>
                          ) : (
                            "—"
                          )
                        ) : (
                          <>
                            <span className="unit">Bs</span> {priceSource.finalPriceBs.toFixed(2)}
                          </>
                        )}
                      </td>
                      <td className="num">
                        {(() => {
                          const cantidadActual = (esVentaMl ? numPresentacionesByProduct[rowKey] : cantidadByProduct[rowKey]) ?? 1;
                          const fijar = (n: number) => {
                            if (esVentaMl) setNumPresentacionesByProduct((prev) => ({ ...prev, [rowKey]: n }));
                            else setCantidadByProduct((prev) => ({ ...prev, [rowKey]: n }));
                          };
                          const agregando = submittingId === rowKey;
                          return (
                            <span className="av-agregar">
                              <span className="qty-stepper">
                                <button type="button" aria-label="Menos" disabled={cantidadActual <= 1 || agregando} onClick={() => fijar(cantidadActual - 1)}>
                                  −
                                </button>
                                <input
                                  type="number"
                                  min={1}
                                  value={cantidadActual}
                                  aria-label={`Cantidad de ${product.name}`}
                                  onChange={(e) => fijar(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      if (!agregando) handleAgregar(product, selectedVariant, rowKey);
                                    }
                                  }}
                                />
                                <button type="button" aria-label="Más" disabled={agregando} onClick={() => fijar(cantidadActual + 1)}>
                                  +
                                </button>
                              </span>
                              <button
                                type="button"
                                className={addedFlash[rowKey] ? "button av-agregar-ok" : "button"}
                                disabled={agregando}
                                onClick={() => handleAgregar(product, selectedVariant, rowKey)}
                              >
                                {agregando ? "Agregando..." : addedFlash[rowKey] ? "✓ Agregado" : "+ Agregar"}
                              </button>
                            </span>
                          );
                        })()}
                        {esCompraMl && (
                          <span className="cell-muted" style={{ display: "block", fontSize: 11, marginTop: 2 }}>ml</span>
                        )}
                        {rowError[rowKey] && (
                          <p className="error-text" style={{ fontSize: 12, margin: "4px 0 0" }}>{rowError[rowKey]}</p>
                        )}
                        {!esVentaMl && selectedVariant && (enProforma[selectedVariant.id] ?? 0) > 0 && (
                          <span className="av-en-nota">
                            ✓ Ya en {modo === "SOLICITUD" ? "la solicitud" : "proforma"}: {enProforma[selectedVariant.id]}
                          </span>
                        )}
                      </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}

          {totalPages > 1 && (
            <div className="pagination">
              <button
                type="button"
                className={`pagination-btn${currentPage <= 1 ? " disabled" : ""}`}
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                ← Anterior
              </button>
              <span className="pagination-info">Página {currentPage} de {totalPages}</span>
              <button
                type="button"
                className={`pagination-btn${currentPage >= totalPages ? " disabled" : ""}`}
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                Siguiente →
              </button>
            </div>
          )}

          <p style={{ color: "var(--muted)", fontSize: 13 }}>{page.total} producto{page.total === 1 ? "" : "s"} en total.</p>
        </>
      )}
    </div>
  );
}
