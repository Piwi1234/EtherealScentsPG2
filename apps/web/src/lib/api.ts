import { clearSession } from "./auth";
import type {
  Almacen,
  AprobarProformaInput,
  EntregarVentaInput,
  Brand,
  BrandImportReport,
  BrandNormalizeCasePreviewRow,
  Cartera,
  CarteraInput,
  CarouselImage,
  Category,
  Ciudad,
  Cliente,
  ClienteImportReport,
  Combo,
  ComboInput,
  ComboVentas,
  ClienteInput,
  CompletarProformaInput,
  CuentaPorCobrarConProforma,
  CuentaPorCobrarGrupo,
  Campana,
  CampanaInput,
  TemaCampana,
  CampanaPublica,
  CampanaVistaPrevia,
  DecantDetalle,
  DecantResumenRespuesta,
  MovimientosDecantRespuesta,
  DecantItem,
  DecantFiltros,
  CuentasPorCobrarPorCliente,
  DetalleCompraInput,
  CreateEnvioInput,
  CreateRecepcionInput,
  EnvioDisponible,
  DetalleVentaInput,
  Empresa,
  EmpresaInput,
  Envio,
  EnvioResumen,
  EnviosResumenTarjetas,
  EstadoCuentaPorCobrar,
  EstadoSeguimientoProcura,
  HistoriaBloque,
  HistoriaCategoria,
  HistoriaDetalle,
  HistoriaResumen,
  HistoriaSugerenciaTipo,
  LoteCompraConDetalle,
  MonedaCartera,
  MovimientoCartera,
  MovimientoInput,
  NaturalezaMovimiento,
  Page,
  PagoCliente,
  PaisProcedencia,
  EmpaqueDecant,
  PresentacionVenta,
  PresentacionVentaInput,
  Product,
  ProductImageImportReport,
  ProductImportReport,
  ProductVariantImportReport,
  Proforma,
  ProformaInput,
  Proveedor,
  ProveedorInput,
  CompraCreada,
  CrearComprasInput,
  PagosVenta,
  DevolucionesVenta,
  PendientesPorVariante,
  RecojosCompra,
  StockDetalle,
  StockOrden,
  StockResumen,
  SolicitudLinea,
  SolicitudLineaParaCompra,
  SolicitudStock,
  RegistroLinea,
  RegistroResumen,
  SeguimientoLinea,
  SeguimientoStockLinea,
  CompraCandidata,
  ProcuraCandidata,
  StockRow,
  TipoMovimiento,
  TipoMovimientoConCartera,
  TipoMovimientoInput,
  Traspaso,
  TraspasoAlmacen,
  TraspasoAlmacenInput,
  MovimientoProbador,
  MovimientoDecant,
  DecantCandidato,
  DecantCatalogoRespuesta,
  DecantResumen,
  ProbadorVariante,
  ProbadorResumen,
  ProbadoresRespuesta,
  TraspasoInput,
  UpdateDetalleInput,
} from "./types";

const DEFAULT_API_HOST = "http://localhost:4100";
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_API_HOST;
// Exportado para lib/customer-api.ts (mismo criterio de base, para respetar el mismo esquema
// relativo/absoluto según haya o no reverse proxy en producción).
export const API_BASE = typeof window !== "undefined" && !process.env.NEXT_PUBLIC_API_URL ? "/api" : `${API_URL}/api`;

/** Origen del backend (sin /api), para construir URLs de archivos estáticos como /uploads/... */
export const API_ORIGIN = API_URL;

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(path: string, init: RequestInit): Promise<T> {
  const url = `${API_BASE}${path}`;

  let hadToken = false;
  if (typeof window !== "undefined") {
    init.headers = init.headers ?? {};
    const token = localStorage.getItem("app_token");
    if (token) {
      hadToken = true;
      (init.headers as Record<string, string>)["Authorization"] = `Bearer ${token}`;
      // Con sesión de gestión las lecturas nunca salen del caché del navegador: el catálogo público responde con
      // Cache-Control (max-age=15, stale-while-revalidate=45) y, sin esto, la tabla de Productos releía la lista
      // vieja justo después de guardar (el estado "volvía" al anterior y el cambio tardaba hasta ~1 min en verse).
      if (!init.cache && (init.method ?? "GET") === "GET") init.cache = "no-store";
    }
  }

  // Render en el servidor (páginas públicas: categorías, productos...): las lecturas se guardan 30 s en el caché de datos de Next
  // en vez de ir a la API en cada visita (el documento de /categoria/perfumes tardaba ~3 s esperando 2-3 pedidos seguidos).
  // Mismo margen de frescura que ya tiene el catálogo para el navegador (Cache-Control max-age=15 + stale-while-revalidate=45).
  if (typeof window === "undefined" && (init.method ?? "GET") === "GET" && !init.cache && !init.next) {
    init.next = { revalidate: 30 };
  }

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new Error(`API request failed: ${url} — ${String(error)}`);
  }

  // Un 401 solo significa "se venció la sesión" si la request llevaba un token (había sesión
  // para empezar). Sin token — ej. el propio POST /auth/login con contraseña incorrecta — un 401
  // es un error normal (credenciales inválidas) y debe mostrar el mensaje real de la API, no
  // redirigir como si hubiera expirado algo que nunca existió.
  if (response.status === 401 && hadToken && typeof window !== "undefined") {
    clearSession();
    window.location.href = "/login";
    // La navegación va a desmontar todo; esto solo evita que el código que llamó siga ejecutando.
    throw new ApiError(401, "Sesión expirada.");
  }

  const text = await response.text();

  if (!response.ok) {
    let message = "Ocurrió un error, intenta nuevamente";
    if (text) {
      try {
        const body = JSON.parse(text) as { message?: string | string[] };
        if (Array.isArray(body.message)) message = body.message.join(", ");
        else if (body.message) message = body.message;
      } catch {
        message = text;
      }
    }
    throw new ApiError(response.status, message);
  }

  return (text ? JSON.parse(text) : undefined) as T;
}

// Lecturas públicas idénticas que salen a la vez desde el navegador (el navbar y el pie de página piden las mismas
// categorías al montar) comparten un solo pedido en vez de repetirlo. Solo sin sesión y sin opciones propias, y solo
// mientras el pedido está en vuelo: nunca sirve datos viejos. Cada quien recibe su propia copia del resultado.
const lecturasEnVuelo = new Map<string, Promise<unknown>>();

export function apiGet<T>(path: string, init?: RequestInit): Promise<T> {
  const compartible = typeof window !== "undefined" && !init && !localStorage.getItem("app_token");
  if (!compartible) return apiRequest<T>(path, { ...init, method: "GET" });
  let enVuelo = lecturasEnVuelo.get(path) as Promise<T> | undefined;
  if (!enVuelo) {
    enVuelo = apiRequest<T>(path, { method: "GET" }).finally(() => lecturasEnVuelo.delete(path));
    lecturasEnVuelo.set(path, enVuelo);
  }
  return enVuelo.then((datos) => (datos === undefined ? datos : structuredClone(datos)));
}

export function apiPost<T>(path: string, data: unknown): Promise<T> {
  return apiRequest<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
}

export function apiPatch<T>(path: string, data: unknown): Promise<T> {
  return apiRequest<T>(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
}

export function apiPut<T>(path: string, data: unknown): Promise<T> {
  return apiRequest<T>(path, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
}

export function apiDelete<T>(path: string): Promise<T> {
  return apiRequest<T>(path, { method: "DELETE" });
}

/** Para respuestas binarias (ej. PDF) — apiRequest asume texto/JSON, esto dispara la descarga en el
 * navegador directamente en vez de devolver el body parseado. */
export async function apiDownload(path: string, filename: string): Promise<void> {
  const url = `${API_BASE}${path}`;
  const headers: Record<string, string> = {};
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("app_token");
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(url, { headers });
  } catch (error) {
    throw new Error(`API request failed: ${url} — ${String(error)}`);
  }

  if (response.status === 401 && typeof window !== "undefined") {
    clearSession();
    window.location.href = "/login";
    throw new ApiError(401, "Sesión expirada.");
  }
  if (!response.ok) {
    const text = await response.text();
    throw new ApiError(response.status, text || "No se pudo descargar el archivo.");
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export function apiUpload<T>(path: string, file: File): Promise<T> {
  const formData = new FormData();
  formData.append("file", file);
  // Sin Content-Type manual: el browser arma el boundary multipart correcto.
  return apiRequest<T>(path, { method: "POST", body: formData });
}

export function apiUploadMultiple<T>(path: string, files: File[]): Promise<T> {
  const formData = new FormData();
  for (const file of files) formData.append("files", file);
  return apiRequest<T>(path, { method: "POST", body: formData });
}

// --- Clientes ---

export function getClientes(query: { search?: string; activo?: string; page?: number; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.activo) params.set("activo", query.activo);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<Cliente>>(`/clientes${qs ? `?${qs}` : ""}`);
}

export function getCliente(id: string) {
  return apiGet<Cliente>(`/clientes/${id}`);
}

export function createCliente(data: ClienteInput) {
  return apiPost<Cliente>("/clientes", data);
}

export function updateCliente(id: string, data: Partial<ClienteInput>) {
  return apiPatch<Cliente>(`/clientes/${id}`, data);
}

export function getPagosCliente(id: string, query: { page?: number; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<PagoCliente>>(`/clientes/${id}/pagos${qs ? `?${qs}` : ""}`);
}

export function deleteCliente(id: string) {
  return apiDelete<Cliente>(`/clientes/${id}`);
}

export function activarCliente(id: string) {
  return apiPatch<Cliente>(`/clientes/${id}/activar`, {});
}

export function downloadClientesImportTemplate() {
  return apiDownload("/clientes/import/template", "plantilla-importacion-clientes.xlsx");
}

export function importClientesFromFile(file: File) {
  return apiUpload<ClienteImportReport>("/clientes/import", file);
}

// --- Empresas ---

export function getEmpresas(query: { page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<Empresa>>(`/empresas${qs ? `?${qs}` : ""}`);
}

/** Público (sin auth) — nombre/logo de la casa matriz, para el navbar de la landing y el login. */
export function getCasaMatrizLogo(init?: RequestInit) {
  return apiGet<{ nombre: string | null; logoUrl: string | null }>("/empresas/casa-matriz-logo", init);
}

/** Público (sin auth) — ciudades activas para el select de "Mi cuenta" (cliente). */
export function getCiudadesPublicas() {
  return apiGet<{ id: string; nombre: string }[]>("/ciudades/publicas");
}

/** Público (sin auth) — carrusel del hero del home, del hero de /marcas, del banner de ofertas del
 * home y del banner de "Colección de la semana" (ordenados, con su `url` de redirección si tiene),
 * la marca elegida para ese bloque, e imágenes de "Propuesta de valor"/"Sobre nosotros" del home
 * (ver Grid Imágenes en Configuración). */
export function getLandingImages(init?: RequestInit) {
  return apiGet<{
    heroImages: CarouselImage[];
    marcasHeroImages: CarouselImage[];
    offersBannerImages: CarouselImage[];
    weeklyCollectionBannerImages: CarouselImage[];
    weeklyCollectionBrand: { id: string; name: string; slug: string; logoUrl: string | null } | null;
    valueImageUrl: string | null;
    aboutImageUrl: string | null;
  }>("/settings/landing-images", init);
}

/** Modal promocional del sitio público (Configuración → Grid Imágenes) — aparece con un delay al
 * entrar, una sola vez por imagen. enabled en false o sin imageUrl = el sitio no muestra nada. */
export function getPromoModal() {
  return apiGet<{ enabled: boolean; imageUrl: string | null; url: string | null }>("/settings/promo-modal");
}

export function setPromoModalEnabled(enabled: boolean) {
  return apiPut<{ enabled: boolean }>("/settings/promo-modal/enabled", { enabled });
}

export function setPromoModalUrl(url: string | null) {
  return apiPatch<{ url: string | null }>("/settings/promo-modal/url", { url });
}

export function setPromoModalImage(file: File) {
  return apiUpload<{ promoModalImageUrl: string | null }>("/settings/promo-modal/image", file);
}

export function removePromoModalImage() {
  return apiDelete<{ imageUrl: string | null }>("/settings/promo-modal/image");
}

/** Logo de WhatsApp (Configuración → Contacto) — uno solo, compartido por todos los números del
 * footer (ver ContactoInfo.whatsappLogoUrl). */
export function setWhatsappLogo(file: File) {
  return apiUpload<{ whatsappLogoUrl: string | null }>("/settings/whatsapp-logo", file);
}

export function removeWhatsappLogo() {
  return apiDelete<{ whatsappLogoUrl: string | null }>("/settings/whatsapp-logo");
}

// --- Carrusel de imágenes (Hero, "Producto destacado"/hero por categoría raíz, hero de /marcas) ---

export function getHeroCarouselImages() {
  return apiGet<CarouselImage[]>("/settings/landing-images/hero-carousel");
}

export function addHeroCarouselImage(file: File) {
  return apiUpload<CarouselImage>("/settings/landing-images/hero-carousel", file);
}

export function removeHeroCarouselImage(imageId: string) {
  return apiDelete<void>(`/settings/landing-images/hero-carousel/${imageId}`);
}

export function moveHeroCarouselImage(imageId: string, direction: "up" | "down") {
  return apiPatch<void>(`/settings/landing-images/hero-carousel/${imageId}/move`, { direction });
}

export function updateHeroCarouselImageUrl(imageId: string, url: string | null) {
  return apiPatch<void>(`/settings/landing-images/hero-carousel/${imageId}/url`, { url });
}

export function setHeroCarouselImageMobile(imageId: string, file: File) {
  return apiUpload<CarouselImage>(`/settings/landing-images/hero-carousel/${imageId}/mobile-image`, file);
}

export function removeHeroCarouselImageMobile(imageId: string) {
  return apiDelete<void>(`/settings/landing-images/hero-carousel/${imageId}/mobile-image`);
}

export function getMarcasHeroCarouselImages() {
  return apiGet<CarouselImage[]>("/settings/landing-images/marcas-hero-carousel");
}

export function addMarcasHeroCarouselImage(file: File) {
  return apiUpload<CarouselImage>("/settings/landing-images/marcas-hero-carousel", file);
}

export function removeMarcasHeroCarouselImage(imageId: string) {
  return apiDelete<void>(`/settings/landing-images/marcas-hero-carousel/${imageId}`);
}

export function moveMarcasHeroCarouselImage(imageId: string, direction: "up" | "down") {
  return apiPatch<void>(`/settings/landing-images/marcas-hero-carousel/${imageId}/move`, { direction });
}

export function updateMarcasHeroCarouselImageUrl(imageId: string, url: string | null) {
  return apiPatch<void>(`/settings/landing-images/marcas-hero-carousel/${imageId}/url`, { url });
}

export function getOffersBannerCarouselImages() {
  return apiGet<CarouselImage[]>("/settings/landing-images/offers-banner-carousel");
}

export function addOffersBannerCarouselImage(file: File) {
  return apiUpload<CarouselImage>("/settings/landing-images/offers-banner-carousel", file);
}

export function removeOffersBannerCarouselImage(imageId: string) {
  return apiDelete<void>(`/settings/landing-images/offers-banner-carousel/${imageId}`);
}

export function moveOffersBannerCarouselImage(imageId: string, direction: "up" | "down") {
  return apiPatch<void>(`/settings/landing-images/offers-banner-carousel/${imageId}/move`, { direction });
}

export function updateOffersBannerCarouselImageUrl(imageId: string, url: string | null) {
  return apiPatch<void>(`/settings/landing-images/offers-banner-carousel/${imageId}/url`, { url });
}

export function getWeeklyCollectionBannerCarouselImages() {
  return apiGet<CarouselImage[]>("/settings/landing-images/weekly-collection-carousel");
}

export function addWeeklyCollectionBannerCarouselImage(file: File) {
  return apiUpload<CarouselImage>("/settings/landing-images/weekly-collection-carousel", file);
}

export function removeWeeklyCollectionBannerCarouselImage(imageId: string) {
  return apiDelete<void>(`/settings/landing-images/weekly-collection-carousel/${imageId}`);
}

export function moveWeeklyCollectionBannerCarouselImage(imageId: string, direction: "up" | "down") {
  return apiPatch<void>(`/settings/landing-images/weekly-collection-carousel/${imageId}/move`, { direction });
}

export function updateWeeklyCollectionBannerCarouselImageUrl(imageId: string, url: string | null) {
  return apiPatch<void>(`/settings/landing-images/weekly-collection-carousel/${imageId}/url`, { url });
}

export function setWeeklyCollectionBannerCarouselImageMobile(imageId: string, file: File) {
  return apiUpload<CarouselImage>(`/settings/landing-images/weekly-collection-carousel/${imageId}/mobile-image`, file);
}

export function removeWeeklyCollectionBannerCarouselImageMobile(imageId: string) {
  return apiDelete<void>(`/settings/landing-images/weekly-collection-carousel/${imageId}/mobile-image`);
}

/** Marca elegida para el bloque "Colección de la semana" del home — se edita desde Marcas del panel
 * de gestión (una sola marca a la vez). */
export function getWeeklyCollectionBrand() {
  return apiGet<{ brandId: string | null }>("/settings/weekly-collection-brand");
}

export function setWeeklyCollectionBrand(brandId: string | null) {
  return apiPut<{ brandId: string | null }>("/settings/weekly-collection-brand", { brandId });
}

export function getCategoryCarouselImages(categoryId: string) {
  return apiGet<CarouselImage[]>(`/categories/${categoryId}/carousel-images`);
}

/** Imagen de la tarjeta de la categoría en "Explora por categoría" del home: una sola por categoría (subir otra la reemplaza). */
export function addCategoryCarouselImage(categoryId: string, file: File) {
  return apiUpload<CarouselImage>(`/categories/${categoryId}/carousel-images`, file);
}

export function removeCategoryCarouselImage(categoryId: string, imageId: string) {
  return apiDelete<void>(`/categories/${categoryId}/carousel-images/${imageId}`);
}

// Carrusel del hero de /categoria/[id] — independiente de la imagen de "Explora por categoría" de arriba.
export function getCategoryHeroCarouselImages(categoryId: string) {
  return apiGet<CarouselImage[]>(`/categories/${categoryId}/hero-carousel-images`);
}

export function addCategoryHeroCarouselImage(categoryId: string, file: File) {
  return apiUpload<CarouselImage>(`/categories/${categoryId}/hero-carousel-images`, file);
}

export function removeCategoryHeroCarouselImage(categoryId: string, imageId: string) {
  return apiDelete<void>(`/categories/${categoryId}/hero-carousel-images/${imageId}`);
}

export function moveCategoryHeroCarouselImage(categoryId: string, imageId: string, direction: "up" | "down") {
  return apiPatch<void>(`/categories/${categoryId}/hero-carousel-images/${imageId}/move`, { direction });
}

export function updateCategoryHeroCarouselImageUrl(categoryId: string, imageId: string, url: string | null) {
  return apiPatch<void>(`/categories/${categoryId}/hero-carousel-images/${imageId}/url`, { url });
}

export function createEmpresa(data: EmpresaInput) {
  return apiPost<Empresa>("/empresas", data);
}

export function updateEmpresa(id: string, data: Partial<EmpresaInput>) {
  return apiPatch<Empresa>(`/empresas/${id}`, data);
}

export function deleteEmpresa(id: string) {
  return apiDelete<Empresa>(`/empresas/${id}`);
}

// --- Ciudades ---

export function getCiudades(query: { page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<Ciudad>>(`/ciudades${qs ? `?${qs}` : ""}`);
}

export function createCiudad(nombre: string) {
  return apiPost<Ciudad>("/ciudades", { nombre });
}

export function deleteCiudad(id: string) {
  return apiDelete<Ciudad>(`/ciudades/${id}`);
}

// --- Países de procedencia ---

export function getPaisesProcedencia(query: { page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<PaisProcedencia>>(`/paises-procedencia${qs ? `?${qs}` : ""}`);
}

export function createPaisProcedencia(nombre: string) {
  return apiPost<PaisProcedencia>("/paises-procedencia", { nombre });
}

export function deactivatePaisProcedencia(id: string) {
  return apiDelete<PaisProcedencia>(`/paises-procedencia/${id}`);
}

// --- Proveedores ---

export function getProveedores(query: { page?: number; pageSize?: number; activo?: string; search?: string } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  if (query.activo) params.set("activo", query.activo);
  if (query.search) params.set("search", query.search);
  const qs = params.toString();
  return apiGet<Page<Proveedor>>(`/proveedores${qs ? `?${qs}` : ""}`);
}

export function createProveedor(data: ProveedorInput) {
  return apiPost<Proveedor>("/proveedores", data);
}

export function updateProveedor(id: string, data: Partial<ProveedorInput>) {
  return apiPatch<Proveedor>(`/proveedores/${id}`, data);
}

export function deleteProveedor(id: string) {
  return apiDelete<Proveedor>(`/proveedores/${id}`);
}

// --- Almacenes ---

export function getAlmacenes(query: { page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<Almacen>>(`/almacenes${qs ? `?${qs}` : ""}`);
}

export function createAlmacen(data: { nombre: string; predeterminado?: boolean }) {
  return apiPost<Almacen>("/almacenes", data);
}

export function updateAlmacen(id: string, data: { nombre?: string; activo?: boolean; predeterminado?: boolean }) {
  return apiPatch<Almacen>(`/almacenes/${id}`, data);
}

export function deleteAlmacen(id: string) {
  return apiDelete<Almacen>(`/almacenes/${id}`);
}

// --- Stock ---

export function getStockResumen(
  query: {
    almacenId?: string;
    search?: string;
    categoryId?: string;
    brandId?: string;
    estado?: "SIN_DISPONIBLE" | "CON_DISPONIBLE";
    sort?: StockOrden;
    dir?: "asc" | "desc";
    page?: number;
    pageSize?: number;
  } = {},
) {
  const params = new URLSearchParams();
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.search) params.set("search", query.search);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.estado) params.set("estado", query.estado);
  if (query.sort) params.set("sort", query.sort);
  if (query.dir) params.set("dir", query.dir);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<StockResumen>(`/stock/resumen${qs ? `?${qs}` : ""}`);
}

export function getStockDetalle(varianteId: string) {
  return apiGet<StockDetalle>(`/stock/variante/${varianteId}`);
}

export function getStock(
  query: {
    almacenId?: string;
    search?: string;
    categoryId?: string;
    brandId?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const params = new URLSearchParams();
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.search) params.set("search", query.search);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<StockRow>>(`/stock${qs ? `?${qs}` : ""}`);
}

/** Excel de la lista de Seguimiento de una vista, con los mismos filtros que la pantalla. */
export function downloadSeguimientoExcel(
  vista: "pedidos" | "solicitudes" | "stock",
  filtros: { estado?: string; categoryId?: string; empresaId?: string; clienteId?: string; search?: string } = {},
) {
  const params = new URLSearchParams({ vista });
  if (filtros.estado) params.set("estado", filtros.estado);
  if (filtros.categoryId) params.set("categoryId", filtros.categoryId);
  if (filtros.empresaId) params.set("empresaId", filtros.empresaId);
  if (vista === "pedidos" && filtros.clienteId) params.set("clienteId", filtros.clienteId);
  if (filtros.search) params.set("search", filtros.search);
  const nombre = vista === "pedidos" ? "seguimiento-pedidos-de-clientes" : vista === "solicitudes" ? "seguimiento-stock-solicitado" : "seguimiento-stock-en-compra";
  return apiDownload(`/proformas/seguimiento/export?${params.toString()}`, `${nombre}.xlsx`);
}

export function downloadStockExport() {
  return apiDownload("/stock/export", "existencias.xlsx");
}

export function downloadStockLotesExport() {
  return apiDownload("/stock/export/lotes", "existencias-por-lote.xlsx");
}

export function getCategories() {
  return apiGet<Category[]>("/categories");
}

export function getBrands() {
  return apiGet<Brand[]>("/brands");
}

export function downloadBrandsImportTemplate() {
  return apiDownload("/brands/import/template", "plantilla-importacion-marcas.xlsx");
}

export function importBrandsFromFile(file: File) {
  return apiUpload<BrandImportReport>("/brands/import", file);
}

export function previewBrandsNormalizeCase() {
  return apiGet<BrandNormalizeCasePreviewRow[]>("/brands/normalize-case/preview");
}

export function applyBrandsNormalizeCase() {
  return apiPost<{ updated: number }>("/brands/normalize-case/apply", {});
}

// --- Historias ---

export function getHistoriasAdmin() {
  return apiGet<HistoriaResumen[]>("/historias/admin");
}

export function getHistorias(query: { categoria?: HistoriaCategoria; search?: string } = {}) {
  const params = new URLSearchParams();
  if (query.categoria) params.set("categoria", query.categoria);
  if (query.search) params.set("search", query.search);
  const qs = params.toString();
  return apiGet<HistoriaResumen[]>(`/historias${qs ? `?${qs}` : ""}`);
}

export function getHistoriaDestacada() {
  return apiGet<HistoriaDetalle | null>("/historias/destacada");
}

export function getHistoriaBySlug(slug: string) {
  return apiGet<HistoriaDetalle>(`/historias/slug/${slug}`);
}

export function getHistoria(id: string) {
  return apiGet<HistoriaDetalle>(`/historias/${id}`);
}

export function createHistoria(data: { titulo: string; slug?: string; categorias: HistoriaCategoria[] }) {
  return apiPost<HistoriaDetalle>("/historias", data);
}

export function updateHistoria(
  id: string,
  data: Partial<{ titulo: string; slug: string; categorias: HistoriaCategoria[]; publicada: boolean }>,
) {
  return apiPatch<HistoriaDetalle>(`/historias/${id}`, data);
}

export function deleteHistoria(id: string) {
  return apiDelete<void>(`/historias/${id}`);
}

export function moveHistoria(id: string, direction: "up" | "down") {
  return apiPatch<void>(`/historias/${id}/move`, { direction });
}

export function setHistoriaDestacada(id: string) {
  return apiPatch<void>(`/historias/${id}/destacada`, {});
}

export function clearHistoriaDestacada() {
  return apiDelete<void>("/historias/destacada");
}

export function setHistoriaHomeImage(historiaId: string, file: File) {
  return apiUpload<HistoriaDetalle>(`/historias/${historiaId}/home-image`, file);
}

export function setHistoriaHomeMobileImage(historiaId: string, file: File) {
  return apiUpload<HistoriaDetalle>(`/historias/${historiaId}/home-mobile-image`, file);
}

export function removeHistoriaHomeMobileImage(historiaId: string) {
  return apiDelete<void>(`/historias/${historiaId}/home-mobile-image`);
}

export type HistoriaBloqueTextos = Partial<{ texto1: string; texto2: string; texto3: string; texto4: string }>;

export function addHistoriaBloque(historiaId: string, data: HistoriaBloqueTextos = {}) {
  return apiPost<HistoriaBloque>(`/historias/${historiaId}/bloques`, data);
}

export function duplicateHistoriaBloque(historiaId: string, bloqueId: string) {
  return apiPost<HistoriaBloque>(`/historias/${historiaId}/bloques/${bloqueId}/duplicate`, {});
}

export function updateHistoriaBloque(historiaId: string, bloqueId: string, data: HistoriaBloqueTextos) {
  return apiPatch<HistoriaBloque>(`/historias/${historiaId}/bloques/${bloqueId}`, data);
}

export function removeHistoriaBloque(historiaId: string, bloqueId: string) {
  return apiDelete<void>(`/historias/${historiaId}/bloques/${bloqueId}`);
}

export function moveHistoriaBloque(historiaId: string, bloqueId: string, direction: "up" | "down") {
  return apiPatch<void>(`/historias/${historiaId}/bloques/${bloqueId}/move`, { direction });
}

export function setHistoriaBloqueImage(historiaId: string, bloqueId: string, file: File) {
  return apiUpload<HistoriaBloque>(`/historias/${historiaId}/bloques/${bloqueId}/image`, file);
}

export function setHistoriaBloqueMobileImage(historiaId: string, bloqueId: string, file: File) {
  return apiUpload<HistoriaBloque>(`/historias/${historiaId}/bloques/${bloqueId}/mobile-image`, file);
}

export function removeHistoriaBloqueMobileImage(historiaId: string, bloqueId: string) {
  return apiDelete<void>(`/historias/${historiaId}/bloques/${bloqueId}/mobile-image`);
}

export function addHistoriaRelacionada(historiaId: string, relacionadaId: string) {
  return apiPost<void>(`/historias/${historiaId}/relacionadas`, { relacionadaId });
}

export function removeHistoriaRelacionada(historiaId: string, relacionadaId: string) {
  return apiDelete<void>(`/historias/${historiaId}/relacionadas/${relacionadaId}`);
}

export function setHistoriaSugerencia(
  historiaId: string,
  data: { tipo: HistoriaSugerenciaTipo | null; brandId?: string | null; attributeOptionId?: string | null },
) {
  return apiPatch<HistoriaDetalle>(`/historias/${historiaId}/sugerencia`, data);
}

export function addHistoriaSugerenciaProducto(historiaId: string, productId: string) {
  return apiPost<void>(`/historias/${historiaId}/sugerencia/productos`, { productId });
}

export function removeHistoriaSugerenciaProducto(historiaId: string, productId: string) {
  return apiDelete<void>(`/historias/${historiaId}/sugerencia/productos/${productId}`);
}

export function moveHistoriaSugerenciaProducto(historiaId: string, productId: string, direction: "up" | "down") {
  return apiPatch<void>(`/historias/${historiaId}/sugerencia/productos/${productId}/move`, { direction });
}

export function downloadProductsExport() {
  return apiDownload("/products/export", "productos.xlsx");
}

export function downloadProductsImportTemplate() {
  return apiDownload("/products/import/template", "plantilla-importacion-productos.xlsx");
}

export function importProductsFromFile(file: File) {
  return apiUpload<ProductImportReport>("/products/import", file);
}

export function downloadProductVariantsImportTemplate() {
  return apiDownload("/products/import-variants/template", "plantilla-importacion-variantes.xlsx");
}

export function importProductVariantsFromFile(file: File) {
  return apiUpload<ProductVariantImportReport>("/products/import-variants", file);
}

export function importProductImagesFromFiles(files: File[]) {
  return apiUploadMultiple<ProductImageImportReport>("/products/import-images", files);
}

/** categoryId ya expande a categoría padre + subcategorías del lado del backend (a diferencia de
 * /brands, que hace match exacto — ahí el cascade se resuelve del lado del cliente). */
export function getProducts(query: { categoryId?: string; brandId?: string; search?: string; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.page) params.set("page", String(query.page));
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.search) params.set("search", query.search);
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<Product>>(`/products${qs ? `?${qs}` : ""}`);
}

/** Stock de un producto (todas sus variantes) y desglose por variante. */
export type ProductStock = {
  disponible: number;
  reservado: number;
  /** Lo que viaja y todavía no está apartado ni ligado a una nota. */
  disponibleTransito: number;
  variantes: Record<string, { disponible: number; reservado: number; disponibleTransito: number }>;
};

/** La tabla de Productos lista vía /catalog/products (público, sin cantidades — ver Product.hasStock
 * en lib/types.ts), así que el stock real de esos productos se trae aparte, autenticado, acá. */
export function getProductsStockSummary(productIds: string[]) {
  if (productIds.length === 0) return Promise.resolve({} as Record<string, ProductStock>);
  return apiGet<Record<string, ProductStock>>(`/products/stock-summary?ids=${productIds.join(",")}`);
}

export function getLotesCompra(
  query: {
    varianteId?: string;
    almacenId?: string;
    estado?: "disponible" | "agotado";
    page?: number;
    pageSize?: number;
  } = {},
) {
  const params = new URLSearchParams();
  if (query.varianteId) params.set("varianteId", query.varianteId);
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.estado) params.set("estado", query.estado);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<LoteCompraConDetalle>>(`/stock/lotes${qs ? `?${qs}` : ""}`);
}

export function getTraspasosAlmacen(
  query: {
    varianteId?: string;
    almacenId?: string;
    categoryId?: string;
    brandId?: string;
    productId?: string;
    fechaDesde?: string;
    fechaHasta?: string;
    page?: number;
    pageSize?: number;
  } = {},
) {
  const params = new URLSearchParams();
  if (query.varianteId) params.set("varianteId", query.varianteId);
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.productId) params.set("productId", query.productId);
  if (query.fechaDesde) params.set("fechaDesde", query.fechaDesde);
  if (query.fechaHasta) params.set("fechaHasta", query.fechaHasta);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<TraspasoAlmacen>>(`/traspasos-almacen${qs ? `?${qs}` : ""}`);
}

export function getProbadores(query: { almacenId?: string; categoryId?: string; brandId?: string; search?: string; incluirAgotados?: boolean } = {}) {
  const params = new URLSearchParams();
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.search) params.set("search", query.search);
  if (query.incluirAgotados) params.set("incluirAgotados", "true");
  const qs = params.toString();
  return apiGet<ProbadoresRespuesta>(`/probadores${qs ? `?${qs}` : ""}`);
}

export function getMovimientosProbador(query: { almacenId?: string; tipo?: string; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.tipo) params.set("tipo", query.tipo);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<Page<MovimientoProbador>>(`/probadores/movimientos${qs ? `?${qs}` : ""}`);
}

export function convertirEnProbador(data: { varianteId: string; almacenId: string; lotes: { loteCompraId: string; cantidad: number }[]; nota?: string }) {
  return apiPost<MovimientoProbador>("/probadores/convertir", data);
}

/** Vierte probadores a la variante Decants (ml): hereda el costo del probador. */
export function probadorADecant(data: {
  varianteOrigenId: string;
  varianteId: string;
  almacenId: string;
  cantidadProbadores: number;
  mlPorFrasco: number;
  mlRescatados: number;
  nota?: string;
}) {
  return apiPost<MovimientoProbador>("/probadores/a-decant", data);
}

export function darBajaProbador(data: { varianteId: string; almacenId: string; cantidad: number; nota?: string }) {
  return apiPost<MovimientoProbador>("/probadores/baja", data);
}

export function getDecants(query: { almacenId?: string; search?: string; brandId?: string; estado?: string } = {}) {
  const params = new URLSearchParams();
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.search) params.set("search", query.search);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.estado) params.set("estado", query.estado);
  const qs = params.toString();
  return apiGet<DecantResumenRespuesta>(`/decants${qs ? `?${qs}` : ""}`);
}

export function getDecantCatalogo(query: { search?: string; brandId?: string; estado?: string; orden?: string; dir?: string; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams();
  if (query.search) params.set("search", query.search);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.estado) params.set("estado", query.estado);
  if (query.orden) params.set("orden", query.orden);
  if (query.dir) params.set("dir", query.dir);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<DecantCatalogoRespuesta>(`/decants/catalogo${qs ? `?${qs}` : ""}`);
}

export function getDecantDetalle(varianteId: string, almacenId: string) {
  return apiGet<DecantDetalle>(`/decants/detalle?varianteId=${varianteId}&almacenId=${almacenId}`);
}

export function getDecantUsuarios() {
  return apiGet<{ id: string; nombre: string }[]>("/decants/usuarios");
}

export function getDecantDestinos(varianteOrigenId: string) {
  return apiGet<ProbadorVariante[]>(`/decants/destinos?varianteOrigenId=${varianteOrigenId}`);
}

export function getDecantCostoMl(varianteId: string) {
  return apiGet<{ mlDisponibles: number; costoMlBs: number | null }>(`/decants/costo-ml?varianteId=${varianteId}`);
}

export function getMovimientosDecant(
  query: { almacenId?: string; tipo?: string; usuarioId?: string; search?: string; desde?: string; hasta?: string; page?: number; pageSize?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.tipo) params.set("tipo", query.tipo);
  if (query.usuarioId) params.set("usuarioId", query.usuarioId);
  if (query.search) params.set("search", query.search);
  if (query.desde) params.set("desde", query.desde);
  if (query.hasta) params.set("hasta", query.hasta);
  if (query.page) params.set("page", String(query.page));
  if (query.pageSize) params.set("pageSize", String(query.pageSize));
  const qs = params.toString();
  return apiGet<MovimientosDecantRespuesta>(`/decants/movimientos${qs ? `?${qs}` : ""}`);
}

/** Perfumes (variantes Decants) a los que se les puede ingresar ml por regularización. Solo Admin. */
export function getDecantCandidatos(search = "") {
  return apiGet<DecantCandidato[]>(`/decants/candidatos${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ""}`);
}

/** Ingreso excepcional de ml (regularización): perfume que ya existía físicamente y nunca se registró. Solo Admin. */
export function ingresarMlDecant(data: { varianteId: string; almacenId: string; cantidadMl: number; costoPorMlBs: number; nota: string }) {
  return apiPost<MovimientoDecant>("/decants/ingreso", data);
}

export function darBajaMl(data: { varianteId: string; almacenId: string; cantidadMl: number; nota?: string }) {
  return apiPost<MovimientoDecant>("/decants/baja", data);
}

export function deshacerConversionDecant(id: string) {
  return apiPost<MovimientoDecant>(`/decants/movimientos/${id}/deshacer`, {});
}

export function createTraspasoAlmacen(data: TraspasoAlmacenInput) {
  return apiPost<TraspasoAlmacen>("/traspasos-almacen", data);
}

// --- Proformas ---

export function getProformas(
  query: {
    tipo?: string;
    estado?: string;
    empresaId?: string;
    creadoPorId?: string;
    clienteId?: string;
    proveedorId?: string;
    fechaDesde?: string;
    fechaHasta?: string;
    page?: number;
    limit?: number;
  } = {},
) {
  const params = new URLSearchParams();
  if (query.tipo) params.set("tipo", query.tipo);
  if (query.estado) params.set("estado", query.estado);
  if (query.empresaId) params.set("empresaId", query.empresaId);
  if (query.creadoPorId) params.set("creadoPorId", query.creadoPorId);
  if (query.clienteId) params.set("clienteId", query.clienteId);
  if (query.proveedorId) params.set("proveedorId", query.proveedorId);
  if (query.fechaDesde) params.set("fechaDesde", query.fechaDesde);
  if (query.fechaHasta) params.set("fechaHasta", query.fechaHasta);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<Proforma>>(`/proformas${qs ? `?${qs}` : ""}`);
}

export function getProforma(id: string) {
  return apiGet<Proforma>(`/proformas/${id}`);
}

export function getVendedores() {
  return apiGet<{ id: string; nombre: string }[]>("/proformas/vendedores");
}

export function getPagosProforma(id: string) {
  return apiGet<PagosVenta>(`/proformas/${id}/pagos`);
}

export function registrarPagoProforma(id: string, data: { carteraId: string; monto: number; nota?: string }) {
  return apiPost<PagosVenta>(`/proformas/${id}/pagos`, data);
}

export function entregarVenta(id: string, data: EntregarVentaInput) {
  return apiPost<Proforma>(`/proformas/${id}/entregar`, data);
}

export function deshacerEntregaVenta(id: string, entregaId: string) {
  return apiDelete<Proforma>(`/proformas/${id}/entregas/${entregaId}`);
}

export function createProforma(data: ProformaInput) {
  return apiPost<Proforma>("/proformas", data);
}

export function updateProforma(id: string, data: Partial<ProformaInput>) {
  return apiPatch<Proforma>(`/proformas/${id}`, data);
}

export function cambiarAlmacenCompra(id: string, almacenId: string) {
  return apiPost<Proforma>(`/proformas/${id}/almacen-destino`, { almacenId });
}

export function addDetalleVenta(proformaId: string, data: DetalleVentaInput) {
  return apiPost<Proforma>(`/proformas/${proformaId}/detalles/venta`, data);
}

/** Agrega combos completos a una nota de venta en borrador: una línea por producto, con el descuento del combo repartido. */
export function addComboToProforma(proformaId: string, comboId: string, cantidad: number) {
  return apiPost<Proforma>(`/proformas/${proformaId}/detalles/combo`, { comboId, cantidad });
}

export function setComboCantidad(proformaId: string, comboId: string, cantidad: number) {
  return apiPatch<Proforma>(`/proformas/${proformaId}/combos/${comboId}`, { cantidad });
}

export function removeComboFromProforma(proformaId: string, comboId: string) {
  return apiDelete<void>(`/proformas/${proformaId}/combos/${comboId}`);
}

export function getPresentaciones(varianteId: string) {
  return apiGet<PresentacionVenta[]>(`/products/variants/${varianteId}/presentaciones`);
}

export function createPresentacion(varianteId: string, data: { cantidadMl: number; precioVentaBs: number; descuentoBs?: number; ofertaFlashHasta?: string | null; empaqueId?: string }) {
  return apiPost<PresentacionVenta>(`/products/variants/${varianteId}/presentaciones`, data);
}

/** Empaques por tamaño (ml) con su costo y cuántas presentaciones los usan. */
export function getEmpaquesDecant() {
  return apiGet<EmpaqueDecant[]>("/decants/empaques");
}

export function createEmpaqueDecant(data: { nombre: string; cantidadMl: number; costoBs: number }) {
  return apiPost<EmpaqueDecant>("/decants/empaques", data);
}

/** Cambia el costo (o nombre/activo) de un empaque: aplica a todas sus presentaciones (solo ADMIN). */
export function updateEmpaqueDecant(id: string, data: { nombre?: string; costoBs?: number; activo?: boolean }) {
  return apiPatch<EmpaqueDecant>(`/decants/empaques/${id}`, data);
}

export function updatePresentacion(id: string, data: PresentacionVentaInput) {
  return apiPatch<PresentacionVenta>(`/products/presentaciones/${id}`, data);
}

export function addDetalleCompra(proformaId: string, data: DetalleCompraInput) {
  return apiPost<Proforma>(`/proformas/${proformaId}/detalles/compra`, data);
}

export function updateDetalle(proformaId: string, detalleId: string, data: UpdateDetalleInput) {
  return apiPatch<Proforma>(`/proformas/${proformaId}/detalles/${detalleId}`, data);
}

export function removeDetalle(proformaId: string, detalleId: string) {
  return apiDelete<void>(`/proformas/${proformaId}/detalles/${detalleId}`);
}

export function deleteProforma(id: string) {
  return apiDelete<void>(`/proformas/${id}`);
}

export function aprobarProforma(id: string, data: AprobarProformaInput = {}) {
  return apiPost<Proforma>(`/proformas/${id}/aprobar`, data);
}

export function ajustarVenta(id: string, data: { lineas: { detalleId: string; cantidad: number }[]; carteraId?: string; motivo?: string }) {
  return apiPost<Proforma>(`/proformas/${id}/ajustar`, data);
}

/** Devuelve productos de una nota de venta completada: vuelven al stock y lo cobrado de más sale de la cartera elegida. */
export function devolverVenta(id: string, data: { lineas: { detalleId: string; cantidad: number }[]; carteraId?: string; motivo?: string }) {
  return apiPost<Proforma>(`/proformas/${id}/devolver`, data);
}

export function getDevolucionesProforma(id: string) {
  return apiGet<DevolucionesVenta>(`/proformas/${id}/devoluciones`);
}

/** Solo ADMIN: pasa unidades sueltas de una venta aprobada de stock a pedido de Seguimiento (o las devuelve a stock). */
export function cambiarOrigenVenta(id: string, data: { lineas: { detalleId: string; pasarAPedido?: number; volverAStock?: number }[]; motivo?: string }) {
  return apiPost<Proforma>(`/proformas/${id}/cambiar-origen`, data);
}

export function anularProforma(id: string, nota?: string) {
  return apiPost<Proforma>(`/proformas/${id}/anular`, { nota });
}

export function completarProforma(id: string, data: CompletarProformaInput) {
  return apiPost<Proforma>(`/proformas/${id}/completar`, data);
}

export function downloadProformaPdf(id: string, codigo: string) {
  return apiDownload(`/proformas/${id}/pdf`, `proforma-${codigo}.pdf`);
}

// --- Seguimiento (Procura pendiente) ---

export function getSeguimientoPendientes(
  query: { estado?: string; empresaId?: string; categoryId?: string; page?: number; limit?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.estado) params.set("estado", query.estado);
  if (query.empresaId) params.set("empresaId", query.empresaId);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<SeguimientoLinea>>(`/proformas/seguimiento${qs ? `?${qs}` : ""}`);
}

export function getSeguimientoStock(query: { estado?: string; empresaId?: string; categoryId?: string; page?: number; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (query.estado) params.set("estado", query.estado);
  if (query.empresaId) params.set("empresaId", query.empresaId);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<SeguimientoStockLinea>>(`/proformas/seguimiento/stock${qs ? `?${qs}` : ""}`);
}

export function getComprasCandidatas(asignacionId: string) {
  return apiGet<CompraCandidata[]>(`/proformas/seguimiento/${asignacionId}/compras-candidatas`);
}

export function getProcurasParaCompra(compraDetalleId: string) {
  return apiGet<ProcuraCandidata[]>(`/proformas/seguimiento/compra/${compraDetalleId}/procuras`);
}

/** `desplazarSolicitudes`: los pedidos tienen prioridad; si la compra no tiene cupo libre se le quitan unidades a las solicitudes de stock. */
export function vincularPedido(asignacionId: string, compraDetalleId: string, cantidad?: number, desplazarSolicitudes?: boolean) {
  return apiPost<SeguimientoLinea>(`/proformas/seguimiento/${asignacionId}/vincular`, {
    compraDetalleId,
    ...(cantidad ? { cantidad } : {}),
    ...(desplazarSolicitudes ? { desplazarSolicitudes: true } : {}),
  });
}

// --- Reserva manual de stock libre ---

export function reservarVenta(id: string) {
  return apiPost<{ unidadesReservadas: number; pasadasDeTransito: number }>(`/proformas/${id}/reservar`, {});
}

export function reservarTodoElStockLibre() {
  return apiPost<{ unidadesReservadas: number; pasadasDeTransito: number }>("/proformas/reservar-todo", {});
}

// --- Recojos ---

export function getRecojos(compraId: string) {
  return apiGet<RecojosCompra>(`/proformas/${compraId}/recojos`);
}

export function crearRecojo(compraId: string, data: { fecha?: string; nota?: string; lineas: { compraDetalleId: string; cantidad: number }[] }) {
  return apiPost<RecojosCompra>(`/proformas/${compraId}/recojos`, data);
}

export function anularRecojo(recojoId: string) {
  return apiDelete<RecojosCompra>(`/proformas/recojos/${recojoId}`);
}

// --- Solicitudes de stock ---

export function getSolicitudes(query: { estado?: string; search?: string; page?: number; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (query.estado) params.set("estado", query.estado);
  if (query.search) params.set("search", query.search);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<SolicitudStock>>(`/solicitudes-stock${qs ? `?${qs}` : ""}`);
}

export function getSolicitud(id: string) {
  return apiGet<SolicitudStock>(`/solicitudes-stock/${id}`);
}

export function createSolicitud(data: { nota?: string; lineas?: { varianteId: string; cantidad: number; nota?: string }[] } = {}) {
  return apiPost<SolicitudStock>("/solicitudes-stock", data);
}

export function updateSolicitud(id: string, data: { nota?: string }) {
  return apiPatch<SolicitudStock>(`/solicitudes-stock/${id}`, data);
}

export function cancelarSolicitud(id: string) {
  return apiPost<SolicitudStock>(`/solicitudes-stock/${id}/cancelar`, {});
}

export function addLineaSolicitud(id: string, data: { varianteId: string; cantidad: number; nota?: string }) {
  return apiPost<SolicitudStock>(`/solicitudes-stock/${id}/lineas`, data);
}

export function updateLineaSolicitud(id: string, lineaId: string, data: { cantidad?: number; nota?: string }) {
  return apiPatch<SolicitudStock>(`/solicitudes-stock/${id}/lineas/${lineaId}`, data);
}

export function removeLineaSolicitud(id: string, lineaId: string) {
  return apiDelete<SolicitudStock>(`/solicitudes-stock/${id}/lineas/${lineaId}`);
}

export function vincularLineaSolicitud(lineaId: string, compraDetalleId: string, cantidad?: number) {
  return apiPost<SolicitudLinea>(`/solicitudes-stock/lineas/${lineaId}/vincular`, { compraDetalleId, ...(cantidad ? { cantidad } : {}) });
}

export function desvincularLineaSolicitud(lineaId: string) {
  return apiDelete<SolicitudLinea>(`/solicitudes-stock/lineas/${lineaId}/vincular`);
}

/** Faltantes de ventas y líneas de solicitud sin compra de estos productos (para "Crear compras"). */
export function getPendientesPorVariante(varianteIds: string[]) {
  return apiGet<PendientesPorVariante>(`/proformas/seguimiento/pendientes-por-variante?varianteIds=${varianteIds.join(",")}`);
}

/** Líneas de solicitud que esta línea de compra puede cubrir (libres, o ya ligadas a ella). */
export function getSolicitudesParaCompra(compraDetalleId: string) {
  return apiGet<SolicitudLineaParaCompra[]>(`/proformas/seguimiento/compra/${compraDetalleId}/solicitudes`);
}

export function crearComprasDesdeFaltantes(data: CrearComprasInput) {
  return apiPost<CompraCreada[]>("/proformas/seguimiento/crear-compras", data);
}

/** Último proveedor al que se le compró cada producto: { varianteId: proveedorId }. */
export function getSugerenciasCompra(varianteIds: string[]) {
  return apiGet<Record<string, string>>(`/proformas/seguimiento/sugerencias-compra?varianteIds=${varianteIds.join(",")}`);
}

export function desvincularPedido(asignacionId: string) {
  return apiDelete<SeguimientoLinea>(`/proformas/seguimiento/${asignacionId}/vincular`);
}

// --- Registros ---

export function getRegistros(
  query: {
    tipo: string;
    estado?: "BORRADOR" | "APROBADA" | "COMPLETADA" | "ANULADA";
    sinConcretar?: boolean;
    /** Pagina por proforma (page/limit cuentan proformas y cada una trae todas sus líneas). */
    porProforma?: boolean;
    entrega?: "LISTA" | "ESPERANDO";
    codigo?: string;
    fechaDesde?: string;
    fechaHasta?: string;
    categoryId?: string;
    brandId?: string;
    productId?: string;
    search?: string;
    clienteId?: string;
    proveedorId?: string;
    page?: number;
    limit?: number;
  },
) {
  const params = new URLSearchParams();
  params.set("tipo", query.tipo);
  if (query.estado) params.set("estado", query.estado);
  if (query.sinConcretar) params.set("sinConcretar", "true");
  if (query.entrega) params.set("entrega", query.entrega);
  if (query.porProforma) params.set("porProforma", "true");
  if (query.search) params.set("search", query.search);
  if (query.codigo) params.set("codigo", query.codigo);
  if (query.fechaDesde) params.set("fechaDesde", query.fechaDesde);
  if (query.fechaHasta) params.set("fechaHasta", query.fechaHasta);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.productId) params.set("productId", query.productId);
  if (query.clienteId) params.set("clienteId", query.clienteId);
  if (query.proveedorId) params.set("proveedorId", query.proveedorId);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  return apiGet<Page<RegistroLinea> & { resumen: RegistroResumen }>(`/proformas/registros?${params.toString()}`);
}

// --- Financiero (Contabilidad) ---

export function getCarteras(query: { moneda?: string; activo?: boolean } = {}) {
  const params = new URLSearchParams();
  if (query.moneda) params.set("moneda", query.moneda);
  if (query.activo !== undefined) params.set("activo", String(query.activo));
  const qs = params.toString();
  return apiGet<Cartera[]>(`/contabilidad/carteras${qs ? `?${qs}` : ""}`);
}

export function getCartera(id: string) {
  return apiGet<Cartera>(`/contabilidad/carteras/${id}`);
}

export function createCartera(data: { moneda: MonedaCartera; nombre: string }) {
  return apiPost<Cartera>("/contabilidad/carteras", data);
}

export function updateCartera(id: string, data: CarteraInput) {
  return apiPatch<Cartera>(`/contabilidad/carteras/${id}`, data);
}

export function deactivateCartera(id: string) {
  return apiDelete<Cartera>(`/contabilidad/carteras/${id}`);
}

export function getTiposMovimiento(carteraId: string, query: { naturaleza?: string; activo?: boolean } = {}) {
  const params = new URLSearchParams();
  if (query.naturaleza) params.set("naturaleza", query.naturaleza);
  if (query.activo !== undefined) params.set("activo", String(query.activo));
  const qs = params.toString();
  return apiGet<TipoMovimiento[]>(`/contabilidad/carteras/${carteraId}/tipos${qs ? `?${qs}` : ""}`);
}

export function getTiposMovimientoGlobal(query: { carteraId?: string; naturaleza?: string; activo?: boolean } = {}) {
  const params = new URLSearchParams();
  if (query.carteraId) params.set("carteraId", query.carteraId);
  if (query.naturaleza) params.set("naturaleza", query.naturaleza);
  if (query.activo !== undefined) params.set("activo", String(query.activo));
  const qs = params.toString();
  return apiGet<TipoMovimientoConCartera[]>(`/contabilidad/tipos${qs ? `?${qs}` : ""}`);
}

export function createTipoMovimiento(carteraId: string, data: { nombre: string; naturaleza: NaturalezaMovimiento }) {
  return apiPost<TipoMovimiento>(`/contabilidad/carteras/${carteraId}/tipos`, data);
}

export function updateTipoMovimiento(id: string, data: TipoMovimientoInput) {
  return apiPatch<TipoMovimiento>(`/contabilidad/tipos/${id}`, data);
}

export function getMovimientos(
  carteraId: string,
  query: { fechaDesde?: string; fechaHasta?: string; naturaleza?: string; tipoMovimientoId?: string; q?: string; page?: number; limit?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.fechaDesde) params.set("fechaDesde", query.fechaDesde);
  if (query.fechaHasta) params.set("fechaHasta", query.fechaHasta);
  if (query.naturaleza) params.set("naturaleza", query.naturaleza);
  if (query.tipoMovimientoId) params.set("tipoMovimientoId", query.tipoMovimientoId);
  if (query.q) params.set("q", query.q);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<MovimientoCartera> & { resumen?: { ingresos: number; gastos: number } }>(`/contabilidad/carteras/${carteraId}/movimientos${qs ? `?${qs}` : ""}`);
}

export function createMovimiento(carteraId: string, data: MovimientoInput) {
  return apiPost<MovimientoCartera>(`/contabilidad/carteras/${carteraId}/movimientos`, data);
}

export function createTraspaso(data: TraspasoInput) {
  return apiPost<Traspaso>("/contabilidad/traspasos", data);
}

export function getCuentasPorCobrar(
  query: {
    estado?: EstadoCuentaPorCobrar;
    clienteId?: string;
    codigo?: string;
    fechaDesde?: string;
    fechaHasta?: string;
    page?: number;
    limit?: number;
  } = {},
) {
  const params = new URLSearchParams();
  if (query.estado) params.set("estado", query.estado);
  if (query.clienteId) params.set("clienteId", query.clienteId);
  if (query.codigo) params.set("codigo", query.codigo);
  if (query.fechaDesde) params.set("fechaDesde", query.fechaDesde);
  if (query.fechaHasta) params.set("fechaHasta", query.fechaHasta);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<CuentaPorCobrarConProforma>>(`/contabilidad/cuentas-por-cobrar${qs ? `?${qs}` : ""}`);
}

/** Las mismas cuentas agrupadas por cliente (se pagina por cliente, no por cuenta). */
export function getCuentasPorCobrarPorCliente(
  query: { estado?: EstadoCuentaPorCobrar; clienteId?: string; codigo?: string; fechaDesde?: string; fechaHasta?: string; page?: number; limit?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.estado) params.set("estado", query.estado);
  if (query.clienteId) params.set("clienteId", query.clienteId);
  if (query.codigo) params.set("codigo", query.codigo);
  if (query.fechaDesde) params.set("fechaDesde", query.fechaDesde);
  if (query.fechaHasta) params.set("fechaHasta", query.fechaHasta);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<CuentasPorCobrarPorCliente>(`/contabilidad/cuentas-por-cobrar/por-cliente${qs ? `?${qs}` : ""}`);
}

/** Descarga el estado de cuenta (PDF) con las deudas pendientes de un cliente; respeta el rango de fechas. */
export function downloadEstadoCuenta(clienteId: string, nombre: string, rango: { fechaDesde?: string; fechaHasta?: string } = {}) {
  const params = new URLSearchParams();
  if (rango.fechaDesde) params.set("fechaDesde", rango.fechaDesde);
  if (rango.fechaHasta) params.set("fechaHasta", rango.fechaHasta);
  const qs = params.toString();
  return apiDownload(`/contabilidad/cuentas-por-cobrar/cliente/${clienteId}/pdf${qs ? `?${qs}` : ""}`, `estado-de-cuenta-${nombre.replace(/[^\w-]+/g, "-")}.pdf`);
}

export function cobrarCuenta(id: string, data: { monto: number; carteraId: string }) {
  return apiPost<CuentaPorCobrarConProforma>(`/contabilidad/cuentas-por-cobrar/${id}/cobrar`, data);
}

// --- Envíos ---

export function getEnvios(
  query: { estado?: string; search?: string; proveedorId?: string; categoryId?: string; almacenId?: string; marcaId?: string; conFaltantes?: boolean; orden?: string; page?: number; limit?: number } = {},
) {
  const params = new URLSearchParams();
  if (query.estado) params.set("estado", query.estado);
  if (query.search) params.set("search", query.search);
  if (query.proveedorId) params.set("proveedorId", query.proveedorId);
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.almacenId) params.set("almacenId", query.almacenId);
  if (query.marcaId) params.set("marcaId", query.marcaId);
  if (query.conFaltantes) params.set("conFaltantes", "true");
  if (query.orden) params.set("orden", query.orden);
  if (query.page) params.set("page", String(query.page));
  if (query.limit) params.set("limit", String(query.limit));
  const qs = params.toString();
  return apiGet<Page<EnvioResumen>>(`/envios${qs ? `?${qs}` : ""}`);
}

export function getEnviosResumen() {
  return apiGet<EnviosResumenTarjetas>("/envios/resumen");
}

export function getEnvio(id: string) {
  return apiGet<Envio>(`/envios/${id}`);
}

export function getEnviosDisponibles() {
  return apiGet<EnvioDisponible[]>("/envios/disponibles");
}

export function createEnvio(data: CreateEnvioInput) {
  return apiPost<Envio>("/envios", data);
}

export function updateEnvio(id: string, data: { almacenDestinoId?: string; nota?: string }) {
  return apiPatch<Envio>(`/envios/${id}`, data);
}

export function agregarItemEnvio(id: string, data: { compraDetalleId: string; cantidad: number }) {
  return apiPost<Envio>(`/envios/${id}/items`, data);
}

export function updateItemEnvio(id: string, itemId: string, data: { cantidad: number }) {
  return apiPatch<Envio>(`/envios/${id}/items/${itemId}`, data);
}

export function quitarItemEnvio(id: string, itemId: string) {
  return apiDelete<Envio>(`/envios/${id}/items/${itemId}`);
}

export function marcarEnvioEnTransito(id: string) {
  return apiPost<Envio>(`/envios/${id}/en-transito`, {});
}

export function anularEnvio(id: string) {
  return apiPost<Envio>(`/envios/${id}/anular`, {});
}

/** Corrige el tipo de cambio de compras del envío (solo ADMIN): recalcula en Bs el costo de lo recibido. */
export function actualizarTiposCambioEnvio(id: string, data: { compras: { compraId: string; tipoCambio: number }[]; motivo?: string }) {
  return apiPatch<Envio>(`/envios/${id}/tipos-cambio`, data);
}

/** Corrige los costos reales de lo ya recibido (solo ADMIN): actualiza el costo de los lotes. `omitidas` lista lo que no se pudo corregir. */
export function corregirCostosEnvio(
  id: string,
  data: { items: { recepcionItemId: string; costoEnvio?: number; costoSeguridad?: number; costoLogistica?: number }[]; motivo?: string },
) {
  return apiPatch<Envio & { aplicadas: number; omitidas: string[] }>(`/envios/${id}/costos`, data);
}

export function recibirEnvio(id: string, data: CreateRecepcionInput) {
  return apiPost<Envio>(`/envios/${id}/recepciones`, data);
}

export function downloadEnvioPdf(id: string, codigo: string) {
  return apiDownload(`/envios/${id}/pdf`, `envio-${codigo}.pdf`);
}

export function updateNotaPieEnvio(id: string, notaPie: string) {
  return apiPatch<Envio>(`/envios/${id}/nota-pie`, { notaPie });
}

export function cerrarEnvio(id: string) {
  return apiPost<Envio>(`/envios/${id}/cerrar`, {});
}

// --- Combos ---

export function getCombos(query: { categoryId?: string; search?: string } = {}) {
  const params = new URLSearchParams();
  if (query.categoryId) params.set("categoryId", query.categoryId);
  if (query.search) params.set("search", query.search);
  const qs = params.toString();
  return apiGet<Combo[]>(`/combos${qs ? `?${qs}` : ""}`);
}

export function getComboVentas(query: { fechaDesde?: string; fechaHasta?: string } = {}) {
  const params = new URLSearchParams();
  if (query.fechaDesde) params.set("fechaDesde", query.fechaDesde);
  if (query.fechaHasta) params.set("fechaHasta", query.fechaHasta);
  const qs = params.toString();
  return apiGet<ComboVentas>(`/combos/ventas${qs ? `?${qs}` : ""}`);
}

export function getCombo(id: string) {
  return apiGet<Combo>(`/combos/${id}`);
}

export function createCombo(data: ComboInput) {
  return apiPost<Combo>("/combos", data);
}

export function updateCombo(id: string, data: ComboInput) {
  return apiPatch<Combo>(`/combos/${id}`, data);
}

export function deleteCombo(id: string) {
  return apiDelete<{ ok: true }>(`/combos/${id}`);
}

export function uploadComboImage(id: string, file: File) {
  return apiUpload<Combo>(`/combos/${id}/image`, file);
}

/** Web pública: combos publicados (sin cantidades de stock). */
export function getPublicCombos(categoryId?: string) {
  return apiGet<Combo[]>(`/catalog/combos${categoryId ? `?categoryId=${categoryId}` : ""}`);
}

/** Web pública: perfumes con decants (página /decants). `ml` = tamaños separados por coma. */
export function getPublicDecants(query: { ml?: string; brandId?: string; search?: string; onlyInStock?: boolean; maxPriceBs?: string; sortBy?: string; page?: number; pageSize?: number } = {}) {
  const params = new URLSearchParams({ onlyDecants: "true" });
  if (query.ml) params.set("ml", query.ml);
  if (query.brandId) params.set("brandId", query.brandId);
  if (query.search) params.set("search", query.search);
  if (query.onlyInStock) params.set("onlyInStock", "true");
  if (query.maxPriceBs) params.set("maxPriceBs", query.maxPriceBs);
  if (query.sortBy) params.set("sortBy", query.sortBy);
  params.set("page", String(query.page ?? 1));
  params.set("pageSize", String(query.pageSize ?? 24));
  return apiGet<Page<DecantItem>>(`/catalog/products?${params.toString()}`);
}

// --- Campañas de descuento masivo (gestión, solo ADMIN) ---

export function getCampanas() {
  return apiGet<Campana[]>("/campanas");
}

export function vistaPreviaCampana(data: Pick<CampanaInput, "tipoDescuento" | "valor" | "alcance" | "opciones">) {
  return apiPost<CampanaVistaPrevia>("/campanas/vista-previa", data);
}

export function crearCampana(data: CampanaInput) {
  return apiPost<Campana>("/campanas", data);
}

export function programarCampana(id: string) {
  return apiPost<Campana>(`/campanas/${id}/programar`, {});
}

export function actualizarDescripcionCampana(id: string, descripcion: string, tema?: TemaCampana, envoltorioRegalo?: boolean) {
  return apiPatch<Campana>(`/campanas/${id}/descripcion`, { descripcion, ...(tema ? { tema } : {}), ...(envoltorioRegalo !== undefined ? { envoltorioRegalo } : {}) });
}

export function revertirCampana(id: string) {
  return apiPost<Campana>(`/campanas/${id}/revertir`, {});
}

export function eliminarCampana(id: string) {
  return apiDelete<void>(`/campanas/${id}`);
}

/** Web pública: la campaña activa (Black Friday, etc.) con su nombre y fechas. */
export function getCampanaActiva() {
  return apiGet<CampanaPublica>("/catalog/campana");
}

export function getDecantFiltros() {
  return apiGet<DecantFiltros>("/catalog/decants/filtros");
}

export function getPublicCombo(slug: string) {
  return apiGet<Combo>(`/catalog/combos/${slug}`);
}
