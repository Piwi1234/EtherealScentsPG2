"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  API_ORIGIN,
  ApiError,
  apiDelete,
  apiGet,
  apiPatch,
  downloadProductsExport,
  downloadProductsImportTemplate,
  downloadProductVariantsImportTemplate,
  getProductsStockSummary,
  type ProductStock,
  importProductImagesFromFiles,
  importProductsFromFile,
  importProductVariantsFromFile,
} from "../../../lib/api";
import { consumeFlashMessage, setProductsListQuery } from "../../../lib/flash";
import type {
  AttributeType,
  AttributeVariantMode,
  Brand,
  Category,
  EstadoVariante,
  Page,
  Product,
  ProductImageImportReport,
  ProductImportReport,
  ProductVariant,
  ProductVariantImportReport,
} from "../../../lib/types";
import { Modal } from "../../../components/Modal";
import { StockCell } from "../../../components/StockCell";
import { ordenarVariantes } from "../../../lib/variant-order";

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

function productAttributeCell(product: Product, attributeIds: string[]): string {
  // Los atributos con variante (MULTI_VALUE/PRICED_VARIANT) no guardan ProductAttributeValue: sus
  // valores propios del producto viven en variantOptionValues.
  const fromValues = product.attributeValues.filter((pv) => attributeIds.includes(pv.attributeId)).map(attributeValueLabel);
  const fromVariantValues = product.variantOptionValues
    .filter((v) => attributeIds.includes(v.attributeId))
    .map((v) => v.value);
  const values = Array.from(new Set([...fromValues, ...fromVariantValues]));
  return values.length > 0 ? values.join(", ") : "—";
}

// Los atributos son por-categoría (Attribute.categoryId): "Tamaño" en una subcategoría y "Tamaño" en
// otra son dos registros distintos con id propio. Acá se agrupan por nombre para que compartan una
// sola columna — attributeIds guarda todos los id reales a buscar en cada producto (cada producto
// solo va a tener valor bajo uno de ellos, el de su propia categoría).
type ExtraColumn = { key: string; name: string; type: AttributeType; variantMode: AttributeVariantMode; attributeIds: string[] };

// Una fila de la tabla: un producto sin variantes con precio propio ocupa una sola; uno con varias (ej. "Tamaño" 50 ML y
// 100 ML) ocupa una por variante, cada una con su stock, precio y estado.
type FilaProducto = {
  key: string;
  product: Product;
  variant: ProductVariant | undefined;
  /** Primera fila del producto: lleva el nombre completo y el menú de acciones del producto. */
  esPrimera: boolean;
  /** Cantidad total de variantes del producto (aunque algún filtro oculte algunas filas). */
  totalVariantes: number;
  /** Posición del producto en el grupo, para alternar el sombreado por producto y no por fila. */
  indice: number;
};

// A pedido: el desplegable de Estado colorea su propio texto según el valor elegido — no solo el
// de la lista desplegada (que ya toman el color de cada <option>), también el del select cerrado,
// que si no se fija a mano queda con el color de texto por default sin importar la opción activa.
function estadoLabelColor(estado: EstadoVariante): string {
  if (estado === "DISPONIBLE") return "#66d17a";
  if (estado === "NO_DISPONIBLE") return "#ff6b6b";
  return "#ffffff";
}

const PAGE_SIZE = 15;

export default function ProductsPage() {
  const router = useRouter();
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [rootCategoryFilter, setRootCategoryFilter] = useState("");
  const [subCategoryFilter, setSubCategoryFilter] = useState("");
  const [brandFilter, setBrandFilter] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [offerFilter, setOfferFilter] = useState<"" | "discount" | "flash">("");
  // Revisión rápida: productos con alguna variante en Preventa y/o No disponible.
  const [estadoFilter, setEstadoFilter] = useState<"" | "preventa" | "nodisponible" | "ambos">("");
  const [productCodeInput, setProductCodeInput] = useState("");
  const [debouncedProductCode, setDebouncedProductCode] = useState("");
  // "" = Recientes (orden por defecto del backend, más nuevo primero).
  const [sortFilter, setSortFilter] = useState<"" | "nombre-asc" | "nombre-desc">("");
  // true recién después de leer los filtros iniciales desde la URL (ver el efecto más abajo) —
  // evita que el efecto que sincroniza los filtros A la URL corra una vez de más, con los filtros
  // todavía en blanco, y borre justo lo que se acaba de leer.
  const [hydratedFromUrl, setHydratedFromUrl] = useState(false);
  const [page, setPage] = useState<Page<Product> | null>(null);
  // /catalog/products (público) no trae cantidades de stock — se piden aparte, autenticado, y se
  // mergean acá por id (ver getProductsStockSummary).
  const [stockByProduct, setStockByProduct] = useState<Record<string, ProductStock>>({});
  const [pageNumber, setPageNumber] = useState(1);
  const [error, setError] = useState("");
  const [flashMessage, setFlashMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [importReport, setImportReport] = useState<ProductImportReport | null>(null);
  const [importReportError, setImportReportError] = useState("");
  const importVariantInputRef = useRef<HTMLInputElement>(null);
  const [importingVariants, setImportingVariants] = useState(false);
  const [downloadingVariantTemplate, setDownloadingVariantTemplate] = useState(false);
  const [importVariantReport, setImportVariantReport] = useState<ProductVariantImportReport | null>(null);
  const [importVariantReportError, setImportVariantReportError] = useState("");
  const importImagesInputRef = useRef<HTMLInputElement>(null);
  const [importingImages, setImportingImages] = useState(false);
  const [importImagesReport, setImportImagesReport] = useState<ProductImageImportReport | null>(null);
  const [importImagesReportError, setImportImagesReportError] = useState("");
  // Selección de valor múltiple (por celda), para los desplegables de la tabla. Es puramente de vista: no se
  // guarda en el backend.
  const [selectedMultiValueByCell, setSelectedMultiValueByCell] = useState<Record<string, string>>({});

  // Preview de la imagen de un producto al centro de la pantalla — se abre con un click en la
  // miniatura de la tabla, nada más que la URL ya resuelta (ver productImageSrc).
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!previewImageUrl) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setPreviewImageUrl(null);
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [previewImageUrl]);

  const rootCategoryOptions = categories.filter((cat) => cat.parentId === null);
  const subCategoryOptions = categories.filter((cat) => cat.parentId === rootCategoryFilter);
  const effectiveCategoryFilter = subCategoryFilter || rootCategoryFilter;
  // No se cargan productos hasta que se elija al menos un filtro (evita traer la tabla completa,
  // con sus columnas variables, apenas se entra a la página).
  const hasAnyFilter = Boolean(
    effectiveCategoryFilter || brandFilter || debouncedSearch.trim() || offerFilter || estadoFilter || debouncedProductCode.trim(),
  );

  // Las marcas solo se asignan a subcategorías (nunca a categorías raíz), así que si todavía no
  // se eligió una subcategoría puntual, se consideran válidas las de cualquier subcategoría de la
  // categoría raíz elegida.
  const relevantCategoryIdsForBrands = subCategoryFilter ? [subCategoryFilter] : subCategoryOptions.map((cat) => cat.id);
  const availableBrands = effectiveCategoryFilter
    ? brands.filter((brand) => brand.categories.some((bc) => relevantCategoryIdsForBrands.includes(bc.categoryId)))
    : [];

  function handleRootCategoryFilterChange(id: string) {
    setRootCategoryFilter(id);
    setSubCategoryFilter("");
    setBrandFilter("");
    setPageNumber(1);
  }

  function handleSubCategoryFilterChange(id: string) {
    setSubCategoryFilter(id);
    setBrandFilter("");
    setPageNumber(1);
  }

  function handleClearFilters() {
    setRootCategoryFilter("");
    setSubCategoryFilter("");
    setBrandFilter("");
    setSearchInput("");
    setDebouncedSearch("");
    setOfferFilter("");
    setEstadoFilter("");
    setProductCodeInput("");
    setDebouncedProductCode("");
    setSortFilter("");
    setPageNumber(1);
  }

  function loadProducts() {
    if (!hasAnyFilter) {
      setPage(null);
      return;
    }
    const params = new URLSearchParams();
    if (effectiveCategoryFilter) params.set("categoryId", effectiveCategoryFilter);
    if (brandFilter) params.set("brandId", brandFilter);
    if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
    if (offerFilter === "discount") params.set("onlyDiscounted", "true");
    else if (offerFilter === "flash") params.set("onlyFlash", "true");
    if (estadoFilter === "preventa") params.set("onlyAny", "preventa");
    else if (estadoFilter === "nodisponible") params.set("onlyAny", "nodisponible");
    else if (estadoFilter === "ambos") params.set("onlyAny", "preventa,nodisponible");
    if (debouncedProductCode.trim()) params.set("productCode", debouncedProductCode.trim());
    if (sortFilter) params.set("sortBy", sortFilter);
    params.set("page", String(pageNumber));
    params.set("pageSize", String(PAGE_SIZE));
    apiGet<Page<Product>>(`/catalog/products?${params.toString()}`)
      .then((result) => {
        setPage(result);
        return getProductsStockSummary(result.items.map((item) => item.id));
      })
      .then(setStockByProduct)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }

  useEffect(() => {
    apiGet<Category[]>("/categories").then(setCategories).catch(() => {});
    apiGet<Brand[]>("/brands").then(setBrands).catch(() => {});
  }, []);

  // Los filtros vivían solo en memoria (useState) — al entrar a editar un producto y volver, el
  // remount releía la URL (que nunca se había actualizado) y los perdía todos. Esto lee el estado
  // inicial desde la URL una sola vez al montar (ver el efecto de más abajo, que hace el camino
  // inverso: mantiene la URL sincronizada con los filtros activos, página incluida).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setRootCategoryFilter(params.get("categoryId") ?? "");
    setSubCategoryFilter(params.get("subcategoryId") ?? "");
    setBrandFilter(params.get("brandId") ?? "");
    const searchFromUrl = params.get("search") ?? "";
    setSearchInput(searchFromUrl);
    setDebouncedSearch(searchFromUrl);
    const offerFromUrl = params.get("oferta");
    setOfferFilter(offerFromUrl === "discount" || offerFromUrl === "flash" ? offerFromUrl : "");
    const estadoFromUrl = params.get("estado");
    setEstadoFilter(
      estadoFromUrl === "preventa" || estadoFromUrl === "nodisponible" || estadoFromUrl === "ambos" ? estadoFromUrl : "",
    );
    const productCodeFromUrl = params.get("productCode") ?? "";
    setProductCodeInput(productCodeFromUrl);
    setDebouncedProductCode(productCodeFromUrl);
    const sortFromUrl = params.get("sortBy");
    setSortFilter(sortFromUrl === "nombre-asc" || sortFromUrl === "nombre-desc" ? sortFromUrl : "");
    const pageFromUrl = Math.floor(Number(params.get("page") ?? "1"));
    setPageNumber(Number.isFinite(pageFromUrl) && pageFromUrl > 0 ? pageFromUrl : 1);
    setHydratedFromUrl(true);
  }, []);

  // Mantiene la URL sincronizada con los filtros y la página activos (router.replace, no agrega
  // historial propio) — así "Volver"/"Cancelar" desde Nuevo/Editar producto (router.back()) y
  // "Guardar" (ver getProductsListQuery más abajo) restauran esta página tal como había quedado,
  // incluida la página puntual del paginado. Página 1 no se escribe (default implícito) para no
  // ensuciar la URL salvo que efectivamente se esté parado en otra página.
  useEffect(() => {
    if (!hydratedFromUrl) return;
    const params = new URLSearchParams(window.location.search);
    const setOrDelete = (key: string, value: string | null) => {
      if (value) params.set(key, value);
      else params.delete(key);
    };
    setOrDelete("categoryId", rootCategoryFilter || null);
    setOrDelete("subcategoryId", subCategoryFilter || null);
    setOrDelete("brandId", brandFilter || null);
    setOrDelete("search", debouncedSearch.trim() || null);
    setOrDelete("oferta", offerFilter || null);
    setOrDelete("estado", estadoFilter || null);
    setOrDelete("productCode", debouncedProductCode.trim() || null);
    setOrDelete("sortBy", sortFilter || null);
    setOrDelete("page", pageNumber > 1 ? String(pageNumber) : null);
    const query = params.toString();
    router.replace(query ? `${window.location.pathname}?${query}` : window.location.pathname, { scroll: false });
    // Para que "Guardar" en Nuevo/Editar producto pueda volver a estos mismos filtros (ver
    // ProductForm.tsx) sin depender de router.back()/el historial.
    setProductsListQuery(query);
  }, [
    hydratedFromUrl,
    rootCategoryFilter,
    subCategoryFilter,
    brandFilter,
    debouncedSearch,
    offerFilter,
    estadoFilter,
    debouncedProductCode,
    sortFilter,
    pageNumber,
    router,
  ]);

  async function handleExport() {
    setExporting(true);
    try {
      await downloadProductsExport();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  }

  async function handleDownloadImportTemplate() {
    setDownloadingTemplate(true);
    try {
      await downloadProductsImportTemplate();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleImportFile(file: File) {
    setImporting(true);
    setImportReportError("");
    setImportReport(null);
    try {
      const report = await importProductsFromFile(file);
      setImportReport(report);
      if (report.errors.length === 0) loadProducts();
    } catch (e) {
      setImportReportError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  }

  async function handleDownloadVariantImportTemplate() {
    setDownloadingVariantTemplate(true);
    try {
      await downloadProductVariantsImportTemplate();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloadingVariantTemplate(false);
    }
  }

  async function handleImportVariantFile(file: File) {
    setImportingVariants(true);
    setImportVariantReportError("");
    setImportVariantReport(null);
    try {
      const report = await importProductVariantsFromFile(file);
      setImportVariantReport(report);
      if (report.errors.length === 0) loadProducts();
    } catch (e) {
      setImportVariantReportError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setImportingVariants(false);
    }
  }

  async function handleImportImageFiles(files: File[]) {
    setImportingImages(true);
    setImportImagesReportError("");
    setImportImagesReport(null);
    try {
      const report = await importProductImagesFromFiles(files);
      setImportImagesReport(report);
      if (report.updated > 0) loadProducts();
    } catch (e) {
      setImportImagesReportError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setImportingImages(false);
    }
  }

  // Mensaje de éxito pendiente de la página de crear/editar (sobrevivió al router.push).
  useEffect(() => {
    const message = consumeFlashMessage();
    if (!message) return;
    setFlashMessage(message);
    const timeout = setTimeout(() => setFlashMessage(null), 4000);
    return () => clearTimeout(timeout);
  }, []);

  // Búsqueda con debounce: espera a que el usuario deje de tipear antes de disparar el pedido.
  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(searchInput), 300);
    return () => clearTimeout(timeout);
  }, [searchInput]);

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedProductCode(productCodeInput), 300);
    return () => clearTimeout(timeout);
  }, [productCodeInput]);

  useEffect(loadProducts, [
    effectiveCategoryFilter,
    brandFilter,
    debouncedSearch,
    offerFilter,
    estadoFilter,
    debouncedProductCode,
    sortFilter,
    pageNumber,
  ]);

  async function handleDelete(product: Product) {
    const variantes = product.variants.length > 1 ? ` y sus ${product.variants.length} variantes` : "";
    if (!confirm(`¿Eliminar el producto "${product.name}"${variantes}?`)) return;
    try {
      await apiDelete(`/products/${product.id}`);
      loadProducts();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  /** Control de catálogo de la variante representativa de la fila (la misma que ya se usa para
   * mostrar precio) — para granularidad por variante en productos con precio propio, se edita desde
   * el formulario de producto, no acá. */
  async function handleUpdateEstado(productId: string, variantId: string, estado: EstadoVariante) {
    try {
      await apiPatch(`/products/${productId}/variants/${variantId}`, { estado });
      loadProducts();
    } catch (e) {
      alert(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    }
  }

  // Un click en la fila abre editar, salvo que el click haya sido sobre un control interactivo de
  // la celda (el desplegable de variante, el menú de acciones, o la miniatura de imagen, que tiene
  // su propio click para la preview).
  function handleRowClick(e: React.MouseEvent<HTMLTableRowElement>, product: Product) {
    if ((e.target as HTMLElement).closest("select, button, a, input, img")) return;
    router.push(`/dashboard/products/${product.id}/edit`);
  }

  // Menú "⋯" de la fila — `position: fixed` anclado a la posición real del botón (no `absolute`
  // dentro de la celda) para que nunca quede recortado por el overflow-x:auto de .table-scroll,
  // pase lo que pase con el scroll horizontal o con cuán abajo esté la fila. Un solo panel
  // compartido (no uno por fila) para no tener que preocuparse de cerrar los demás al abrir uno.
  const [openActionsMenu, setOpenActionsMenu] = useState<{ product: Product; top?: number; bottom?: number; right: number } | null>(null);

  function handleToggleActionsMenu(e: React.MouseEvent<HTMLButtonElement>, product: Product) {
    if (openActionsMenu?.product.id === product.id) {
      setOpenActionsMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    // El panel se alinea por su borde derecho con el botón (su ancho depende del texto) y se abre hacia arriba si abajo no cabe.
    const right = Math.max(8, window.innerWidth - rect.right);
    const abajo = window.innerHeight - rect.bottom;
    setOpenActionsMenu(abajo < 90 ? { product, bottom: window.innerHeight - rect.top + 4, right } : { product, top: rect.bottom + 4, right });
  }

  // La posición se calcula una sola vez al abrir — si la página scrollea (incluido el scroll
  // horizontal de la tabla) el panel queda desalineado del botón, así que se cierra solo.
  useEffect(() => {
    if (!openActionsMenu) return;
    function close() {
      setOpenActionsMenu(null);
    }
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [openActionsMenu]);

  // Columnas extra: atributos marcados "Mostrar en tabla de productos", solo los que
  // efectivamente aparecen en los productos pasados (evita columnas vacías de otras categorías).
  // Agrupadas por nombre (ver comentario de ExtraColumn) — así "Tamaño" de dos subcategorías
  // distintas comparte una sola columna en vez de aparecer duplicada. Factoreada aparte (antes era
  // un solo cálculo sobre TODA la página) para poder aplicarla por separado a cada grupo de
  // productGroups, ver más abajo.
  function computeExtraColumns(products: Product[]): ExtraColumn[] {
    const map = new Map<string, ExtraColumn>();
    function addAttribute(
      attributeId: string,
      attribute: { name: string; type: AttributeType; variantMode: AttributeVariantMode; showInProductList: boolean },
    ) {
      if (!attribute.showInProductList) return;
      const existing = map.get(attribute.name);
      if (existing) {
        if (!existing.attributeIds.includes(attributeId)) existing.attributeIds.push(attributeId);
      } else {
        map.set(attribute.name, {
          key: attribute.name,
          name: attribute.name,
          type: attribute.type,
          variantMode: attribute.variantMode,
          attributeIds: [attributeId],
        });
      }
    }
    for (const product of products) {
      for (const pv of product.attributeValues) addAttribute(pv.attributeId, pv.attribute);
      // Atributos con variante (MULTI_VALUE/PRICED_VARIANT): sus valores propios del producto viven
      // en variantOptionValues, no en attributeValues.
      for (const v of product.variantOptionValues) addAttribute(v.attributeId, v.attribute);
    }
    return Array.from(map.values());
  }

  // Si los resultados filtrados mezclan categorías (ej. una búsqueda por texto sin categoría elegida
  // puede traer tanto Perfumes como otra raíz, o incluso dos subcategorías distintas de la MISMA
  // raíz con sus propios atributos propios), agruparlos evita que las columnas de atributos de una
  // se mezclen con las de la otra — antes se armaba una sola tabla con la UNIÓN de columnas de TODOS
  // los productos filtrados, y una categoría sin cierto atributo mostraba "—" en esa columna en vez
  // de no tenerla directamente. Se agrupa por la categoría EXACTA del producto (product.category,
  // la hoja real, ya la trae cada producto) y no solo por raíz — dos subcategorías de una misma raíz
  // pueden tener atributos distintos entre sí. Con un solo grupo (el caso normal, con categoría ya
  // filtrada) no cambia nada visualmente — ver el render más abajo, que solo muestra el encabezado
  // de categoría cuando hay más de un grupo.
  function resolveRootCategory(categoryId: string): Category | undefined {
    let current = categories.find((c) => c.id === categoryId);
    while (current?.parentId) {
      current = categories.find((c) => c.id === current!.parentId);
    }
    return current;
  }

  // "Raíz · Subcategoría" cuando la categoría tiene padre (para no confundir, ej., "Hombre" de
  // Perfumes con "Hombre" de otra raíz si ambas existieran) — solo el nombre cuando es una raíz.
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
      columns: computeExtraColumns(g.products),
    }));
  })();

  const totalPages = page ? Math.max(1, Math.ceil(page.total / PAGE_SIZE)) : 1;

  // Con el filtro de ofertas, el servidor devuelve productos que tienen AL MENOS una variante en oferta: acá se ocultan
  // las variantes que no tienen descuento ni temporizador, y se muestran TODAS las que sí (cualquiera sea su estado: en el
  // panel interesa ver cada variante con oferta, aunque esté en Preventa).
  function cumpleOferta(v: ProductVariant, ahora: number): boolean {
    if (offerFilter === "discount") return Number(v.discountBs) > 0;
    if (offerFilter === "flash") return Boolean(v.ofertaFlashHasta) && new Date(v.ofertaFlashHasta!).getTime() > ahora;
    return true;
  }

  // Una fila por variante con precio propio (en orden alfabético); los productos con una sola variante, o sin
  // ninguna, siguen ocupando una fila.
  function filasDe(products: Product[]): FilaProducto[] {
    const ahora = Date.now();
    const filas: FilaProducto[] = [];
    products.forEach((product, indice) => {
      const todas = ordenarVariantes(product.variants);
      let visibles: (ProductVariant | undefined)[] = todas.length > 0 ? todas : [undefined];
      if (offerFilter && todas.length > 1) {
        const enOferta = todas.filter((v) => cumpleOferta(v, ahora));
        if (enOferta.length > 0) visibles = enOferta;
      }
      visibles.forEach((variant, i) => {
        filas.push({ key: `${product.id}:${variant?.id ?? "base"}`, product, variant, esPrimera: i === 0, totalVariantes: todas.length, indice });
      });
    });
    return filas;
  }

  const totalFilas = productGroups.reduce((n, g) => n + filasDe(g.products).length, 0);

  // Decants: presentación elegida en cada variante en ml (por defecto la más chica).
  const [presentacionPorVariante, setPresentacionPorVariante] = useState<Record<string, string>>({});
  function presentacionElegida(variant: ProductVariant) {
    const lista = variant.presentaciones ?? [];
    return lista.find((p) => p.id === presentacionPorVariante[variant.id]) ?? lista[0];
  }

  // Columnas de atributo tipo "Lista" (SELECT) se muestran como desplegable: para las de precio
  // propio, eligiendo un valor elige la variante entera (y así también cambia Precio $).
  function renderAttributeCell(product: Product, column: ExtraColumn, variant: ProductVariant | undefined) {
    if (column.variantMode === "PRICED_VARIANT") {
      // Cada variante con precio propio es su propia fila: se muestra el valor de ESTA variante, sin desplegable.
      const label = variant?.options.find((o) => column.attributeIds.includes(o.optionValue.attributeId))?.optionValue.value;
      // Decants (ml): además se elige la presentación (5 ml, 10 ml...) y el Final Bs de la fila cambia con ella.
      if (variant?.unidad === "ML" && variant.presentaciones && variant.presentaciones.length > 0) {
        const elegida = presentacionElegida(variant);
        return (
          // El nombre del valor ("DECANTS") va junto al nombre del perfume (ver la columna Nombre), no acá.
          <select
            className="field"
            style={{ minWidth: 90 }}
            value={elegida?.id}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setPresentacionPorVariante((prev) => ({ ...prev, [variant.id]: e.target.value }))}
          >
            {variant.presentaciones.map((p) => (
              <option key={p.id} value={p.id}>{p.cantidadMl} ML</option>
            ))}
          </select>
        );
      }
      return label ?? "—";
    }

    if (column.variantMode === "MULTI_VALUE") {
      const matches = product.variantOptionValues.filter((v) => column.attributeIds.includes(v.attributeId));
      if (matches.length === 0) return "—";
      const cellKey = `${product.id}:${column.key}`;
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
      const matches = product.attributeValues.filter((pv) => column.attributeIds.includes(pv.attributeId) && pv.optionId);
      if (matches.length === 0) return "—";
      // Con un solo valor posible (ej. Concentración, que no admite elegir más de una opción) no
      // hace falta un desplegable — el select solo tiene sentido cuando hay algo entre qué elegir.
      if (matches.length === 1) return matches[0].option!.value;
      const cellKey = `${product.id}:${column.key}`;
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

    return productAttributeCell(product, column.attributeIds);
  }

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, gap: 12, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>Productos</h1>
        <div style={{ display: "flex", gap: 10 }}>
          <button type="button" className="action-btn" onClick={handleExport} disabled={exporting}>
            {exporting ? "Exportando..." : "Exportar (Código, Marca, Nombre, Atributos)"}
          </button>
          <button type="button" className="action-btn" onClick={handleDownloadImportTemplate} disabled={downloadingTemplate}>
            {downloadingTemplate ? "Descargando..." : "Descargar plantilla"}
          </button>
          <button type="button" className="action-btn" onClick={() => importInputRef.current?.click()} disabled={importing}>
            {importing ? "Importando..." : "Importar productos"}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) handleImportFile(file);
            }}
          />
          <button
            type="button"
            className="action-btn"
            onClick={handleDownloadVariantImportTemplate}
            disabled={downloadingVariantTemplate}
          >
            {downloadingVariantTemplate ? "Descargando..." : "Plantilla de variantes"}
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={() => importVariantInputRef.current?.click()}
            disabled={importingVariants}
          >
            {importingVariants ? "Importando..." : "Importar variantes"}
          </button>
          <input
            ref={importVariantInputRef}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) handleImportVariantFile(file);
            }}
          />
          <button
            type="button"
            className="action-btn"
            onClick={() => importImagesInputRef.current?.click()}
            disabled={importingImages}
          >
            {importingImages ? "Importando..." : "Importar imágenes"}
          </button>
          <input
            ref={importImagesInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/gif"
            style={{ display: "none" }}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length > 0) handleImportImageFiles(files);
            }}
          />
          <Link href="/dashboard/products/new" className="btn-cta">
            <span className="btn-cta-icon">+</span> Nuevo producto
          </Link>
        </div>
      </div>
      {importReportError && <p className="error-text">{importReportError}</p>}
      {importVariantReportError && <p className="error-text">{importVariantReportError}</p>}
      {importImagesReportError && <p className="error-text">{importImagesReportError}</p>}
      {flashMessage && (
        <div className="success-banner">
          <span>{flashMessage}</span>
          <button type="button" className="link-button" style={{ margin: 0 }} onClick={() => setFlashMessage(null)}>
            Cerrar
          </button>
        </div>
      )}
      {error && <p className="error-text">{error}</p>}

      <div className="filters-bar">
        <div className="filter-field" style={{ minWidth: 200 }}>
          <label className="filter-label">Categoría</label>
          <select className="field" value={rootCategoryFilter} onChange={(e) => handleRootCategoryFilterChange(e.target.value)}>
            <option value="">Seleccionar . . .</option>
            {rootCategoryOptions.map((cat) => (
              <option key={cat.id} value={cat.id}>{cat.name}</option>
            ))}
          </select>
        </div>
        <div className="filter-field" style={{ minWidth: 200 }}>
          <label className="filter-label">Subcategoría</label>
          <select
            className="field"
            value={subCategoryFilter}
            onChange={(e) => handleSubCategoryFilterChange(e.target.value)}
            disabled={!rootCategoryFilter}
          >
            <option value="">Todas</option>
            {subCategoryOptions.map((cat) => (
              <option key={cat.id} value={cat.id}>{cat.name}</option>
            ))}
          </select>
        </div>
        <div className="filter-field" style={{ minWidth: 200 }}>
          <label className="filter-label">Marca</label>
          <select
            className="field"
            value={brandFilter}
            onChange={(e) => {
              setBrandFilter(e.target.value);
              setPageNumber(1);
            }}
            disabled={!effectiveCategoryFilter}
          >
            <option value="">Todas</option>
            {availableBrands.map((brand) => (
              <option key={brand.id} value={brand.id}>{brand.name}</option>
            ))}
          </select>
        </div>
        <div className="filter-field" style={{ minWidth: 240, flex: 1 }}>
          <label className="filter-label">Realiza tu búsqueda aquí . . .</label>
          <input
            className="field"
            type="search"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setPageNumber(1);
            }}
            placeholder="Nombre o marca"
          />
        </div>
      </div>

      <div className="filters-bar" style={{ marginTop: -8 }}>
        <div className="filter-field" style={{ minWidth: 200 }}>
          <label className="filter-label">Ofertas</label>
          <select
            className="field"
            value={offerFilter}
            onChange={(e) => {
              setOfferFilter(e.target.value as typeof offerFilter);
              setPageNumber(1);
            }}
            disabled={!effectiveCategoryFilter}
          >
            <option value="">Todas</option>
            <option value="discount">Con Descuento</option>
            <option value="flash">Con Temporizador</option>
          </select>
        </div>
        <div className="filter-field" style={{ minWidth: 200 }}>
          <label className="filter-label">Estado</label>
          <select
            className="field"
            value={estadoFilter}
            onChange={(e) => {
              setEstadoFilter(e.target.value as typeof estadoFilter);
              setPageNumber(1);
            }}
          >
            <option value="">Todos</option>
            <option value="ambos">Preventa y No disponibles</option>
            <option value="preventa">Solo Preventa</option>
            <option value="nodisponible">Solo No disponibles</option>
          </select>
        </div>
        <div className="filter-field" style={{ minWidth: 200 }}>
          <label className="filter-label">ID Producto</label>
          <input
            className="field"
            type="search"
            value={productCodeInput}
            onChange={(e) => {
              setProductCodeInput(e.target.value);
              setPageNumber(1);
            }}
            placeholder="Código del producto"
            disabled={!effectiveCategoryFilter}
          />
        </div>
        <div className="filter-field" style={{ minWidth: 160 }}>
          <label className="filter-label">Ordenar por</label>
          <select
            className="field"
            value={sortFilter}
            onChange={(e) => {
              setSortFilter(e.target.value as typeof sortFilter);
              setPageNumber(1);
            }}
          >
            <option value="">Recientes</option>
            <option value="nombre-asc">A-Z</option>
            <option value="nombre-desc">Z-A</option>
          </select>
        </div>
        {hasAnyFilter && (
          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <button type="button" className="action-btn" onClick={handleClearFilters}>
              Limpiar filtros
            </button>
          </div>
        )}
      </div>

      {!hasAnyFilter && (
        <p style={{ color: "var(--muted)" }}>Elegí una categoría, marca, o buscá por nombre/marca para ver productos.</p>
      )}
      {hasAnyFilter && !page && !error && <p>Cargando...</p>}
      {hasAnyFilter && page && page.items.length === 0 && <p>No hay productos con esos filtros.</p>}
      {page && page.items.length > 0 && (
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
                <table className="table table-minimal products-table">
                  <thead>
                    <tr>
                      <th>Stock</th>
                      <th>Imagen</th>
                      <th>Marca</th>
                      <th style={{ minWidth: 260 }}>Nombre</th>
                      {group.columns.map((column) => (
                        <th key={column.key}>{column.name}</th>
                      ))}
                      <th className="num compra-col">Compra $</th>
                      <th className="num">Utilidad $</th>
                      <th className="num">Precio $</th>
                      <th className="num col-group-start may-bs-col">May Bs</th>
                      <th className="num">Desc. Bs</th>
                      <th className="num final-bs-col">Final Bs</th>
                      <th>Disponible</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filasDe(group.products).map(({ key, product, variant: selectedVariant, esPrimera, totalVariantes, indice }) => {
                      // Product y ProductVariant comparten la misma forma para estos campos de precio,
                      // así que alcanza con elegir la fuente (la variante de la fila o el producto base) una vez.
                      const priceSource = selectedVariant ?? product;
                      const multiple = totalVariantes > 1;
                      const esMl = selectedVariant?.unidad === "ML";
                      const presentacion = selectedVariant && esMl ? presentacionElegida(selectedVariant) : undefined;
                      return (
                        <tr
                          key={key}
                          onClick={(e) => handleRowClick(e, product)}
                          style={{ cursor: "pointer" }}
                          className={[indice % 2 === 1 ? "pt-alt" : "", multiple && esPrimera ? "pt-first" : "", multiple && !esPrimera ? "pt-cont" : ""].filter(Boolean).join(" ")}
                        >
                          <td>
                            {/* Con variantes, el stock es el de la variante elegida en la fila (no el total del producto). */}
                            <StockCell
                              disponible={(selectedVariant ? stockByProduct[product.id]?.variantes[selectedVariant.id]?.disponible : stockByProduct[product.id]?.disponible) ?? 0}
                              reservado={(selectedVariant ? stockByProduct[product.id]?.variantes[selectedVariant.id]?.reservado : stockByProduct[product.id]?.reservado) ?? 0}
                              transito={(selectedVariant ? stockByProduct[product.id]?.variantes[selectedVariant.id]?.disponibleTransito : stockByProduct[product.id]?.disponibleTransito) ?? 0}
                              sinTransito={esMl}
                            />
                          </td>
                          <td>
                            {productImageSrc(selectedVariant?.imageUrl ?? product.imageUrl) ? (
                              <img
                                src={productImageSrc(selectedVariant?.imageUrl ?? product.imageUrl)!}
                                alt={product.name}
                                onClick={() => setPreviewImageUrl(productImageSrc(selectedVariant?.imageUrl ?? product.imageUrl))}
                                style={{
                                  width: 36,
                                  height: 36,
                                  objectFit: "cover",
                                  borderRadius: 6,
                                  border: "1px solid var(--line)",
                                  cursor: "zoom-in",
                                }}
                              />
                            ) : (
                              <span className="cell-muted">—</span>
                            )}
                          </td>
                          <td className="cell-muted">{esPrimera ? (product.brand?.name ?? "—") : ""}</td>
                          <td className="cell-primary">
                            {product.name}
                            {/* Decants: el valor de la variante ("DECANTS") se suma al nombre del perfume. */}
                            {esMl && selectedVariant && selectedVariant.options.length > 0 ? ` ${selectedVariant.options.map((o) => o.optionValue.value).join(" ")}` : ""}
                          </td>
                          {group.columns.map((column) => (
                            <td key={column.key}>{renderAttributeCell(product, column, selectedVariant)}</td>
                          ))}
                          {esMl ? (
                            // Decants: sin precios propios (el costo sale de los frascos convertidos); el precio es el de la presentación elegida.
                            <>
                              <td className="num compra-col"><span className="cell-muted">—</span></td>
                              <td className="num"><span className="cell-muted">—</span></td>
                              <td className="num"><span className="cell-muted">—</span></td>
                              <td className="num col-group-start may-bs-col"><span className="cell-muted">—</span></td>
                              <td className="num"><span className="cell-muted">—</span></td>
                              <td className="num cell-primary final-bs-col">
                                {presentacion ? (
                                  <><span className="unit">Bs</span> {Number(presentacion.precioFinalBs ?? presentacion.precioVentaBs).toFixed(2)}</>
                                ) : (
                                  <span className="cell-muted">—</span>
                                )}
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="num compra-col"><span className="unit">$</span>{priceSource.purchasePrice}</td>
                              <td className="num"><span className="unit">$</span>{priceSource.utility}</td>
                              <td className="num">
                                <span className="unit">$</span>{priceSource.price.toFixed(2)}
                              </td>
                              <td className="num col-group-start may-bs-col"><span className="unit">Bs</span> {priceSource.wholesalePriceBs.toFixed(2)}</td>
                              <td className="num"><span className="unit">Bs</span> {priceSource.discountBs}</td>
                              <td className="num cell-primary final-bs-col">
                                <span className="unit">Bs</span> {priceSource.finalPriceBs.toFixed(2)}
                              </td>
                            </>
                          )}
                          <td>
                            {selectedVariant ? (
                              <select
                                className="field"
                                value={selectedVariant.estado}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => handleUpdateEstado(product.id, selectedVariant.id, e.target.value as EstadoVariante)}
                                style={{ width: 130, color: estadoLabelColor(selectedVariant.estado), fontWeight: 600 }}
                              >
                                <option value="DISPONIBLE" style={{ color: estadoLabelColor("DISPONIBLE") }}>Disponible</option>
                                <option value="NO_DISPONIBLE" style={{ color: estadoLabelColor("NO_DISPONIBLE") }}>No disponible</option>
                                <option value="PREVENTA" style={{ color: estadoLabelColor("PREVENTA") }}>Preventa</option>
                              </select>
                            ) : (
                              <span className="cell-muted">—</span>
                            )}
                          </td>
                          <td>
                            {/* Sin link "Editar" a propósito: un click en cualquier parte de la fila ya abre
                                editar (ver handleRowClick) — este menú queda solo para lo que no tiene su
                                propio gesto, por ahora nada más que Eliminar. */}
                            {/* Eliminar borra el producto COMPLETO (todas sus variantes): el menú vive solo en su primera fila. */}
                            {esPrimera && (
                              <div className="row-actions-menu">
                                <button
                                  type="button"
                                  className="row-actions-trigger"
                                  aria-label="Más acciones"
                                  onClick={(e) => handleToggleActionsMenu(e, product)}
                                >
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                    <circle cx="12" cy="5" r="1.8" />
                                    <circle cx="12" cy="12" r="1.8" />
                                    <circle cx="12" cy="19" r="1.8" />
                                  </svg>
                                </button>
                              </div>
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
          <p style={{ color: "var(--muted)", fontSize: 13, marginBottom: 0 }}>
            {page.total} producto{page.total === 1 ? "" : "s"} en total
            {totalFilas > page.items.length ? ` · ${totalFilas} filas en esta página (una por variante con precio propio)` : ""}.
          </p>
          {totalPages > 1 && (
            <div className="pagination">
              <button
                type="button"
                className={`pagination-btn${pageNumber <= 1 ? " disabled" : ""}`}
                disabled={pageNumber <= 1}
                onClick={() => setPageNumber((p) => p - 1)}
              >
                ← Anterior
              </button>
              <span className="pagination-info">
                Página {pageNumber} de {totalPages}
              </span>
              <button
                type="button"
                className={`pagination-btn${pageNumber >= totalPages ? " disabled" : ""}`}
                disabled={pageNumber >= totalPages}
                onClick={() => setPageNumber((p) => p + 1)}
              >
                Siguiente →
              </button>
            </div>
          )}
        </>
      )}

      {importReport && (
        <Modal title="Resultado de la importación" onClose={() => setImportReport(null)}>
          {importReport.errors.length === 0 ? (
            <p>
              Listo: {importReport.created} producto{importReport.created === 1 ? "" : "s"} creado
              {importReport.created === 1 ? "" : "s"}. Quedaron con precio de compra en $0 (y con los atributos
              de la columna Atributos, si se completó) — el resto se completa desde Editar.
            </p>
          ) : (
            <>
              <p className="error-text">
                No se importó nada — hay {importReport.errors.length} error{importReport.errors.length === 1 ? "" : "es"} en la
                planilla. Corregilos y volvé a subir el archivo.
              </p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {importReport.errors.map((err, i) => (
                  <li key={i}>
                    Fila {err.row}: {err.message}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="form-actions">
            <button type="button" className="button" onClick={() => setImportReport(null)}>
              Cerrar
            </button>
          </div>
        </Modal>
      )}

      {importVariantReport && (
        <Modal title="Resultado de la importación de variantes" onClose={() => setImportVariantReport(null)}>
          {importVariantReport.errors.length === 0 ? (
            <p>
              Listo: {importVariantReport.created} variante{importVariantReport.created === 1 ? "" : "s"} creada
              {importVariantReport.created === 1 ? "" : "s"}.
            </p>
          ) : (
            <>
              <p className="error-text">
                No se importó nada — hay {importVariantReport.errors.length} error
                {importVariantReport.errors.length === 1 ? "" : "es"} en la planilla. Corregilos y volvé a subir el archivo.
              </p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {importVariantReport.errors.map((err, i) => (
                  <li key={i}>
                    Fila {err.row}: {err.message}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="form-actions">
            <button type="button" className="button" onClick={() => setImportVariantReport(null)}>
              Cerrar
            </button>
          </div>
        </Modal>
      )}

      {importImagesReport && (
        <Modal title="Resultado de la importación de imágenes" onClose={() => setImportImagesReport(null)}>
          <p>
            {importImagesReport.updated} de {importImagesReport.total} imagen
            {importImagesReport.total === 1 ? "" : "es"} actualizada{importImagesReport.updated === 1 ? "" : "s"}.
          </p>
          {importImagesReport.unmatched.length > 0 && (
            <>
              <p className="error-text">
                No se encontró ningún producto con estos códigos — el nombre de archivo (sin extensión) debe ser
                exactamente el código del producto:
              </p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {importImagesReport.unmatched.map((u, i) => (
                  <li key={i}>
                    {u.fileName} (código: {u.code})
                  </li>
                ))}
              </ul>
            </>
          )}
          {importImagesReport.errors.length > 0 && (
            <>
              <p className="error-text">Errores:</p>
              <ul style={{ margin: 0, paddingLeft: 20 }}>
                {importImagesReport.errors.map((err, i) => (
                  <li key={i}>
                    {err.fileName}: {err.message}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="form-actions">
            <button type="button" className="button" onClick={() => setImportImagesReport(null)}>
              Cerrar
            </button>
          </div>
        </Modal>
      )}

      {previewImageUrl && (
        <div className="image-lightbox-overlay" onClick={() => setPreviewImageUrl(null)}>
          <button
            type="button"
            className="image-lightbox-close"
            aria-label="Cerrar"
            onClick={() => setPreviewImageUrl(null)}
          >
            ×
          </button>
          <img className="image-lightbox-img" src={previewImageUrl} alt="" onClick={(e) => e.stopPropagation()} />
        </div>
      )}

      {openActionsMenu && (
        <>
          <div className="row-actions-overlay" onClick={() => setOpenActionsMenu(null)} />
          <div className="row-actions-panel" style={{ top: openActionsMenu.top, bottom: openActionsMenu.bottom, right: openActionsMenu.right }}>
            <button
              type="button"
              className="action-btn danger"
              style={{ width: "100%", justifyContent: "flex-start" }}
              onClick={() => {
                const product = openActionsMenu.product;
                setOpenActionsMenu(null);
                handleDelete(product);
              }}
            >
              {openActionsMenu.product.variants.length > 1
                ? `Eliminar producto (${openActionsMenu.product.variants.length} variantes)`
                : "Eliminar"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
