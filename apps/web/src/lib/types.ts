export type CarouselImage = {
  id: string;
  categoryId: string | null;
  imageUrl: string;
  // Variante opcional para pantallas chicas — null usa `imageUrl` también en mobile.
  mobileImageUrl: string | null;
  // Link opcional al que redirige la imagen en el sitio público al hacer click — null la deja
  // decorativa (sin click).
  url: string | null;
  orden: number;
  createdAt: string;
};

export type Category = {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  // Solo se usan en subcategorías; los productos los heredan en vivo desde su categoría.
  logisticsCost: string | null;
  shippingCost: string | null;
  securityCost: string | null;
  /** Segunda fila de costos, solo para el precio mayorista; null = se usa el costo normal. */
  logisticsCostMay: string | null;
  shippingCostMay: string | null;
  securityCostMay: string | null;
  // Solo aplica a categorías raíz (sin padre) — nota interna libre.
  comentario: string | null;
  // Solo aplica a categorías raíz — orden manual de su bloque en el Home (menor primero). Las
  // subcategorías siempre quedan en 0.
  orden: number;
  // Habilita decants (unidad ML, presentaciones, conversión de frascos a ml) en los productos de esta categoría y sus subcategorías.
  permiteDecants: boolean;
  // Solo subcategorías: si limitaAtributosHeredados, hereda únicamente los atributos de atributosHeredadosIds (ej. Kits: solo Género).
  limitaAtributosHeredados: boolean;
  atributosHeredadosIds: string[];
  // Solo subcategorías: se muestra como pestaña propia en la categoría padre (ej. Kits), no mezclada con los frascos.
  pestanaPropia: boolean;
  // Los productos de esta categoría tienen campo Descripción (se ve en la página del producto).
  usaDescripcion: boolean;
  // Contenido para buscadores de la página pública de la categoría (ver SeoBloque): título principal (h1), texto
  // descriptivo y preguntas frecuentes. Todo opcional.
  seoTitulo: string | null;
  seoTexto: string | null;
  seoFaq: { pregunta: string; respuesta: string }[] | null;
  // Solo aplica a categorías raíz — el carrusel del bloque "Producto destacado" del home.
  // Ordenado por `orden` (ya viene ordenado del backend).
  carouselImages: CarouselImage[];
  // Solo aplica a categorías raíz — el carrusel del hero de /categoria/[id], independiente del de
  // arriba (tamaño panorámico en vez de cuadrado). Se muestra tanto en la página de esa raíz como
  // en la de todas sus subcategorías (que no tienen uno propio, comparten el de su padre).
  heroCarouselImages: CarouselImage[];
  createdAt: string;
  updatedAt: string;
};

export type CategoryTreeNode = Category & { children: CategoryTreeNode[] };

export type Brand = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  // Texto descriptivo de la página pública /marca/[slug] (párrafos separados por línea en blanco).
  seoTexto?: string | null;
  createdAt?: string;
  categories: { categoryId: string; category: Category }[];
};

export type BrandImportReport = {
  total: number;
  created: number;
  updated: number;
  errors: { row: number; message: string }[];
};

export type ClienteImportReport = {
  total: number;
  created: number;
  updated: number;
  errors: { row: number; message: string }[];
};

export type BrandNormalizeCasePreviewRow = { id: string; oldName: string; newName: string };

// --- Historias ---

export type HistoriaCategoria = "CASAS" | "PERFUMISTAS" | "INGREDIENTES" | "FRAGANCIAS" | "APRENDE";

export type HistoriaBloque = {
  id: string;
  historiaId: string;
  orden: number;
  texto1: string | null;
  texto2: string | null;
  texto3: string | null;
  texto4: string | null;
  imageUrl: string | null;
  // Variante opcional para pantallas chicas — null usa `imageUrl` también en mobile.
  mobileImageUrl: string | null;
};

// Forma resumida que devuelve el listado (solo la portada, para la miniatura) — a diferencia del
// detalle completo (HistoriaDetalle), que trae todos los bloques.
export type HistoriaResumen = {
  id: string;
  titulo: string;
  slug: string;
  publicada: boolean;
  orden: number;
  categorias: { categoria: HistoriaCategoria }[];
  bloques: HistoriaBloque[];
};

export type HistoriaSugerenciaTipo = "CASA" | "PERFUMES" | "PERFUMISTA" | "INGREDIENTE";

export type HistoriaSugerenciaAttributeOption = {
  id: string;
  value: string;
  color: string | null;
  attribute: { id: string; categoryId: string; category: { slug: string } };
};

export type HistoriaDetalle = HistoriaResumen & {
  relacionadas: { historiaB: HistoriaResumen }[];
  // Imagen propia del bloque "Última historia" del home — null usa la de la portada (bloques[0]).
  homeImageUrl: string | null;
  homeMobileImageUrl: string | null;
  sugerenciaTipo: HistoriaSugerenciaTipo | null;
  // CASA/INGREDIENTE solo traen el id elegido (marca/acorde) — los productos se resuelven en vivo
  // contra /catalog/products del lado del cliente, ver HistoriaDetailClient. PERFUMES trae los ids
  // elegidos a mano, en orden; el Product completo de cada uno también se resuelve en vivo por id.
  sugerenciaBrand: Brand | null;
  sugerenciaAttributeOption: HistoriaSugerenciaAttributeOption | null;
  sugerenciaProductos: { productId: string; orden: number }[];
};

export type ProductImportReport = {
  total: number;
  created: number;
  errors: { row: number; message: string }[];
};

export type ProductVariantImportReport = {
  total: number;
  created: number;
  errors: { row: number; message: string }[];
};

export type ProductImageImportReport = {
  total: number;
  updated: number;
  unmatched: { fileName: string; code: string }[];
  errors: { fileName: string; message: string }[];
};

export type AttributeType = "TEXT" | "NUMBER" | "BOOLEAN" | "SELECT";

/**
 * NONE: valor único de siempre. MULTI_VALUE: el producto puede tener 1+ valores, no afecta el
 * precio (ej. sabores). PRICED_VARIANT: cada valor elegido genera una variante con su propio
 * precio de compra/utilidad/ID de producto (ej. tamaño). Solo aplica a type='SELECT'.
 */
export type AttributeVariantMode = "NONE" | "MULTI_VALUE" | "PRICED_VARIANT";

/** PZA: de siempre, stock/venta en unidades. ML: la variante no se vende directo — su stock son ml
 * sueltos, comprados por lote como cualquier otra variante y vendidos a través de sus
 * PresentacionVenta (subvariantes con precio propio, ej. decants de 5/10/30 ml). */
export type UnidadVariante = "PZA" | "ML";

/** Control de catálogo de una variante (ver ProductVariant.estado). PREVENTA no cuenta como agotado
 * (ver `isSoldOut`) pero queda afuera de "Descuentos"/"Ofertas Flash" del home aunque tenga
 * descuento o temporizador cargado — tiene su propio filtro "Preventa" ahí. */
export type EstadoVariante = "DISPONIBLE" | "NO_DISPONIBLE" | "PREVENTA";

export type AttributeOption = {
  id: string;
  attributeId: string;
  value: string;
  /** Color hex (ej. "#c9a96e") del botón de esta opción en el formulario de producto. */
  color: string | null;
  /** Curaduría manual para el buscador "¿Qué te gusta oler?" del home (ver ScentFinder en
   * home/page.tsx) — independiente de isFilterable/ordenFiltro de Attribute. */
  destacadoHome: boolean;
  ordenDestacado: number;
};

export type Attribute = {
  id: string;
  categoryId: string;
  name: string;
  type: AttributeType;
  isFilterable: boolean;
  /** Posición en el filtro lateral de categoría cuando isFilterable está activo (menor primero). */
  ordenFiltro: number;
  isRequired: boolean;
  /** Si se muestra como columna extra en la tabla de Productos del panel. */
  showInProductList: boolean;
  /** Si se muestra al armar una línea de proforma (ordenado por `orden`). */
  mostrarEnProforma: boolean;
  orden: number;
  /** Si se muestra en la línea de atributos de la tarjeta de producto pública (ordenado por
   * `ordenTarjeta`) — independiente de mostrarEnProforma. */
  mostrarEnTarjeta: boolean;
  ordenTarjeta: number;
  variantMode: AttributeVariantMode;
  /** Solo aplica cuando type='SELECT' y variantMode='NONE': el producto puede elegir 1+ opciones
   * de la lista compartida de la categoría (ej. Acordes de un perfume). */
  allowMultiple: boolean;
  options: AttributeOption[];
  inherited: boolean;
};

export type ProductAttributeValue = {
  id: string;
  attributeId: string;
  valueText: string | null;
  valueNumber: string | null;
  valueBoolean: boolean | null;
  optionId: string | null;
  attribute: Attribute;
  option: AttributeOption | null;
};

/** Valor propio de UN producto para un atributo MULTI_VALUE o PRICED_VARIANT (ej. "Menta" de un
 * vape puntual, "50 ML" de un perfume puntual). No se comparte con otros productos. */
export type ProductVariantOptionValue = {
  id: string;
  attributeId: string;
  value: string;
  attribute: Attribute;
};

export type ProductVariantOption = {
  optionValueId: string;
  optionValue: ProductVariantOptionValue;
};

export type ProductVariant = {
  id: string;
  variantCode: string;
  /** Solo poblados por /products (panel admin): el stock de ESTA variante, sumando almacenes. */
  stockDisponible?: number;
  stockReservado?: number;
  purchasePrice: string;
  utility: string;
  /** Descuento Bs (manual, en Bs) propio de esta variante; solo aplica al Precio Final Bs. */
  discountBs: string;
  /** true = variante "default" auto-provista (catálogo simple); su discountBs queda congelado al
   * crearse, así que no sirve para saber si el producto está en oferta (ver `hasDiscount`). */
  isDefault: boolean;
  /** Calculado en vivo, misma fórmula que el producto pero con la purchasePrice/utility de la variante. */
  price: number;
  /** Calculado en vivo: (compra + costos May de la categoría + utilidad) * tipo de cambio del sistema. */
  wholesalePriceBs: number;
  /** Calculado en vivo: redondear↑5 (price * tipo de cambio - discountBs). */
  finalPriceBs: number;
  /** Se fija al crear la variante; inmutable después. */
  unidad: UnidadVariante;
  /** Imagen propia de esta variante — solo aplica a unidad=PZA. Si es null, los listados caen al
   * imageUrl del producto. */
  imageUrl: string | null;
  /** Control de catálogo — DISPONIBLE/NO_DISPONIBLE/PREVENTA (ver EstadoVariante). */
  estado: EstadoVariante;
  // Instante UTC hasta el que ESTA variante aparece en "Ofertas Flash". Null = sin temporizador.
  ofertaFlashHasta: string | null;
  // Calculado en vivo por el backend: true si ESTA variante tiene stock disponible (física -
  // reservada > 0). Nunca informa cantidades.
  hasStock: boolean;
  options: ProductVariantOption[];
  /** Variantes unidad=ML (decants): presentaciones activas, de menor a mayor, sin el costo de empaque (interno). */
  presentaciones?: (Pick<PresentacionVenta, "id" | "varianteId" | "cantidadMl" | "precioVentaBs"> & {
    /** Calculado por el backend: true si alcanzan los ml para vender esta presentación (nunca informa cuántos hay). */
    disponible?: boolean;
    /** Descuento en Bs que vale ahora (0 si no tiene o ya venció) y hasta cuándo (UTC). `precioVentaBs` es el precio normal. */
    descuentoBs?: number;
    ofertaFlashHasta?: string | null;
    /** Precio de venta ya con el descuento restado — el que se cobra. */
    precioFinalBs?: number;
  })[];
};

/** Perfume en la página pública de decants: el producto más su variante en ml con las presentaciones activas. */
export type DecantItem = Product & {
  decant: {
    varianteId: string;
    variantCode: string;
    desdeBs: number;
    presentaciones: { id: string; varianteId: string; cantidadMl: number; precioVentaBs: string; descuentoBs?: number; ofertaFlashHasta?: string | null; precioFinalBs?: number; disponible: boolean }[];
  };
};

/** Cómo se ve la campaña en la tienda: ESTANDAR (oscuro y dorado) o NOCHE_DE_INVIERNO (Navidad). */
export type TemaCampana =
  | "ESTANDAR"
  | "NOCHE_DE_INVIERNO"
  | "ANO_NUEVO"
  | "DIA_DE_LA_MADRE"
  | "SAN_VALENTIN"
  | "DIA_DE_LA_MUJER"
  | "DIA_DEL_PADRE"
  | "BLACK_FRIDAY"
  | "HALLOWEEN"
  | "CARNAVAL";
export type EstadoCampana = "BORRADOR" | "PROGRAMADA" | "ACTIVA" | "TERMINADA" | "REVERTIDA";
export type TipoDescuentoCampana = "NINGUNO" | "PORCENTAJE" | "MONTO";

/** Campaña de descuento masivo (gestión). `productos` = productos/variantes a los que ya se les aplicó el descuento. */
export type Campana = {
  id: string;
  nombre: string;
  descripcion: string | null;
  tema: TemaCampana;
  envoltorioRegalo: boolean;
  estado: EstadoCampana;
  inicio: string;
  fin: string;
  tipoDescuento: TipoDescuentoCampana;
  valor: string | null;
  alcance: { categoryId?: string; brandIds?: string[]; codigos?: string[] };
  opciones: { excluirConDescuento?: boolean; soloDisponibles?: boolean; margenMinimoPct?: number };
  productos: number;
  aplicadaAt: string | null;
  terminadaAt: string | null;
};

export type CampanaInput = {
  nombre: string;
  descripcion?: string;
  tema?: TemaCampana;
  envoltorioRegalo?: boolean;
  inicio: string;
  fin: string;
  tipoDescuento: TipoDescuentoCampana;
  valor?: number;
  alcance?: { categoryId?: string; brandIds?: string[]; codigos?: string[] };
  opciones?: { excluirConDescuento?: boolean; soloDisponibles?: boolean; margenMinimoPct?: number };
  programar?: boolean;
};

export type CampanaFila = {
  productId: string;
  varianteId: string | null;
  codigo: string;
  marca: string | null;
  producto: string;
  etiqueta: string | null;
  precioLista: number;
  precioActual: number;
  descuentoActual: number;
  descuentoNuevo: number;
  precioNuevo: number;
  margenPct: number | null;
  estado: "APLICA" | "AVISO" | "EXCLUIDO";
  motivo?: string;
};

export type CampanaVistaPrevia = {
  resumen: { afectados: number; avisos: number; excluidos: number; descuentoPromedioPct: number | null; margenPromedioPct: number | null };
  filas: CampanaFila[];
  total: number;
};

/** GET /catalog/campana: la campaña activa en la tienda, si hay. */
export type CampanaPublica = { activa: false } | { activa: true; nombre: string; descripcion: string | null; tema: TemaCampana; envoltorioRegalo: boolean; inicio: string; fin: string };

export type DecantFiltros = {
  total: number;
  tamanos: { ml: number; count: number }[];
  marcas: { id: string; name: string; count: number }[];
};

/** Subvariante con precio propio de una ProductVariant con unidad = ML (ej. decant de 10ml). */
export type PresentacionVenta = {
  id: string;
  varianteId: string;
  cantidadMl: number;
  precioVentaBs: string;
  /** Descuento en Bs de la presentación (se resta del precio) y hasta cuándo vale (UTC; null = sin vencimiento). */
  descuentoBs: string;
  ofertaFlashHasta: string | null;
  /** Costo del empaque de una presentación, en Bs: es el de su empaque (se configura en la página de Decants). */
  costoEmpaqueBs: string;
  empaque?: { id: string; nombre: string };
  activo: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PresentacionVentaInput = { cantidadMl?: number; precioVentaBs?: number; descuentoBs?: number; ofertaFlashHasta?: string | null; empaqueId?: string; activo?: boolean };

/** Empaque de las presentaciones de un tamaño (ml): su costo vale para todas las presentaciones que lo usan. */
export type EmpaqueDecant = {
  id: string;
  nombre: string;
  cantidadMl: number;
  costoBs: string;
  esEstandar: boolean;
  activo: boolean;
  /** Cuántas presentaciones lo usan. */
  presentaciones: number;
};

export type Product = {
  id: string;
  name: string;
  // Se genera solo al crear el producto (nunca cambia después, aunque cambie el nombre) — URL
  // pública corta (/producto/[slug]) en vez del uuid.
  slug: string;
  productCode: string;
  purchasePrice: string;
  utility: string;
  /** Descuento Bs (manual, en Bs); solo aplica al Precio Final Bs. Redundante si hay variantes con precio propio. */
  discountBs: string;
  /** Calculado en vivo por el backend: purchasePrice + logisticsCost + shippingCost + securityCost (de category) + utility. */
  price: number;
  /** Calculado en vivo: (compra + costos May de la categoría + utilidad) * tipo de cambio del sistema (Precio May Bs). */
  wholesalePriceBs: number;
  /** Calculado en vivo: redondear↑5 (price * tipo de cambio - discountBs) (Precio Final Bs). */
  finalPriceBs: number;
  imageUrl: string | null;
  brandId: string | null;
  categoryId: string;
  brand: Brand | null;
  category: Category;
  attributeValues: ProductAttributeValue[];
  variantOptionValues: ProductVariantOptionValue[];
  variants: ProductVariant[];
  // Instante UTC hasta el que el producto aparece en "Ofertas Flash" del home. Null = sin temporizador.
  ofertaFlashHasta: string | null;
  // Calculado en vivo por el backend: true si alguna variante (incluidas las de precio propio) tiene
  // stock disponible (física - reservada > 0). Nunca informa cantidades.
  hasStock: boolean;
  /** Solo en la vista Frascos de categorías con decants: ningún frasco se puede comprar pero sí hay decants (ver browse.service.ts). */
  soloEnDecants?: boolean;
  // Texto libre de productos de categorías con descripción (Kits).
  descripcion?: string | null;
  // Solo poblados por /products (panel admin) — suma de TODAS las variantes y almacenes. El catálogo
  // público (/catalog/products) no los trae, ahí solo importa hasStock (sin cantidades).
  stockDisponible: number;
  stockReservado: number;
  createdAt: string;
};

/** Un acorde del perfume de referencia en /comparar/[slug] — ver GET /catalog/products/:id/similares. */
export type AccordInfo = { id: string; name: string; color: string | null };

/** Respuesta de GET /catalog/products/:id/similares: perfumes que comparten 2+ acordes con el
 * producto, agrupados por cantidad de coincidencias (descendente). */
export type SimilarByAccordsResponse = {
  accords: AccordInfo[];
  totalAccords: number;
  groups: { matchCount: number; items: Product[] }[];
};

/** Contacto de WhatsApp ofrecido para solicitar cotización desde el carrito del sitio público
 * (Gestión → Configuración → Carrito Whatsapp). */
export type CarritoWhatsappContacto = {
  id: string;
  nombre: string;
  whatsapp: string;
  descripcion: string | null;
  imagenUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Datos del bloque "Contacto" del footer del sitio público (Configuración → Global → Contacto). */
export type ContactoInfo = {
  // Números individuales — cada uno se muestra en el footer con whatsappLogoUrl al lado, como link
  // a wa.me.
  telefonos: string[];
  // Nombre de cada número (mismo orden que telefonos; "" si no tiene) — el navbar muestra el nombre.
  telefonoNombres: string[];
  whatsappLogoUrl: string | null;
  email: string | null;
  ciudad: string | null;
  // A dónde redirige el botón "Canal de ofertas" de la sección Newsletter del home.
  canalOfertasUrl: string | null;
};

/** Red social mostrada en el footer (solo se muestra el logo, sin el nombre). */
export type RedSocial = {
  id: string;
  nombre: string;
  url: string;
  logoUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

// --- Dashboard (Gestión → Dashboard) ---

export type DashMesTotal = { mes: string; total: number };
export type DashCategoriaTotal = { categoriaId?: string; categoria: string; total: number };
export type DashClienteTotal = { cliente: string; total: number };
export type DashMargenMes = { mes: string; ingresos: number; costos: number; margen: number };
export type DashProveedorCategoriaTotal = { proveedor: string; categoria: string; total: number };
export type DashStockValorizado = { disponibleBs: number; reservadoBs: number };
/** GET /dashboard/stock-por-categoria: unidades por categoría (todos los almacenes); los decants van aparte, en ml. */
export type DashStockCategoria = { categoriaId: string; categoria: string; fisico: number; disponible: number; reservado: number; enTransito: number };
export type DashStockPorCategoria = {
  categorias: DashStockCategoria[];
  totales: { fisico: number; disponible: number; reservado: number; enTransito: number };
  decantsMl: { fisico: number; disponible: number; reservado: number };
};
export type DashSaldoCartera = { id: string; nombre: string; moneda: MonedaCartera; saldo: number };
export type DashIngresoEgresoCartera = {
  carteraId: string;
  cartera: string;
  moneda: MonedaCartera;
  mes: string;
  ingresos: number;
  egresos: number;
};
export type DashCuentasPorCobrar = { totalBs: number; cantidad: number };

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

/** GET /catalog/categories/:categoryId/aggregates — conteos del sidebar de filtros de la categoría
 * (ella + sus subcategorías), calculados sobre el total real, no sobre una tanda paginada. */
export type CategoryAggregates = {
  subcategoryCounts: Record<string, number>;
  brands: { id: string; name: string; slug: string; count: number }[];
  discountCount: number;
  flashCount: number;
  preventaCount: number;
  inStockCount: number;
  maxPriceBs: number;
  /** Piso del slider de precio: el precio más bajo de la categoría (redondeado a la decena hacia abajo). */
  minPriceBs: number;
};

export type ExchangeRateResponse = { exchangeRate: number };

export type Rol = "ADMIN" | "SELLER";

export type Usuario = {
  id: string;
  nombre: string;
  email: string;
  rol: Rol;
  activo: boolean;
  ultimoLogin: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TipoCliente = "NATURAL" | "JURIDICA";
/** MANUAL: cargado desde gestión. WEB: registro propio del cliente (todavía no implementado). */
export type OrigenCliente = "MANUAL" | "WEB";

export type Cliente = {
  id: string;
  tipo: TipoCliente;
  nombre: string;
  email: string | null;
  telefono: string | null;
  ciudad: string | null;
  /** Referencia a la tabla Ciudad (para Proformas: precarga la ciudad de entrega). Independiente del
   * campo `ciudad` de texto libre de arriba, que conviven. */
  ciudadId: string | null;
  ciudadRef: Ciudad | null;
  origen: OrigenCliente;
  activo: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ClienteInput = {
  tipo?: TipoCliente;
  nombre: string;
  email?: string;
  telefono?: string;
  ciudad?: string;
  ciudadId?: string;
};

// --- Empresas / Almacenes / Ciudades ---

export type TipoEmpresa = "CASA_MATRIZ" | "SUCURSAL";

export type Empresa = {
  id: string;
  nombre: string;
  tipo: TipoEmpresa;
  razonSocial: string;
  nit: string;
  logoUrl: string | null;
  activo: boolean;
  createdAt: string;
  updatedAt: string;
};

export type EmpresaInput = {
  nombre: string;
  tipo: TipoEmpresa;
  razonSocial: string;
  nit: string;
  logoUrl?: string;
  activo?: boolean;
};

export type Ciudad = {
  id: string;
  nombre: string;
  activo: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Catálogo de países de origen (de dónde viene la mercadería). Distinto de Ciudad (que es la
 * ciudad de ENTREGA del cliente). Usado en Proforma (solo COMPRA) y en Proveedor. */
export type PaisProcedencia = {
  id: string;
  nombre: string;
  activo: boolean;
  createdAt: string;
  updatedAt: string;
};

/** A quién se le compra. paisProcedenciaId es obligatorio a nivel de servicio. */
export type Proveedor = {
  id: string;
  nombre: string;
  paisProcedenciaId: string | null;
  paisProcedencia: PaisProcedencia | null;
  nota: string | null;
  activo: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ProveedorInput = {
  nombre: string;
  paisProcedenciaId: string;
  nota?: string;
  activo?: boolean;
};

export type Almacen = {
  id: string;
  nombre: string;
  activo: boolean;
  /** Se preselecciona siempre que el sistema pide un almacén (a lo sumo uno). */
  predeterminado: boolean;
  createdAt: string;
  updatedAt: string;
};

// --- Proformas ---

export type TipoProforma = "COMPRA" | "VENTA";
export type EstadoProforma = "BORRADOR" | "APROBADA" | "COMPLETADA" | "ANULADA";
export type OrigenAsignacion = "STOCK" | "PROCURA" | "EN_TRANSITO";
export type EstadoSeguimientoProcura = "PENDIENTE" | "COMPRADO" | "ENVIADO";

export type ProformaHistorial = {
  id: string;
  proformaId: string;
  estado: EstadoProforma;
  fecha: string;
  usuarioId: string;
  usuario: { id: string; nombre: string };
  nota: string | null;
};

export type ProformaDetalleAsignacion = {
  id: string;
  proformaDetalleId: string;
  almacenId: string | null;
  almacen: Almacen | null;
  cantidad: number;
  origen: OrigenAsignacion;
  /** Solo tiene sentido mientras origen=PROCURA y cantidad>0 — ver módulo Seguimiento. */
  estadoSeguimiento: EstadoSeguimientoProcura;
  /** Solo PROCURA: true = el administrador la pasó de stock a pedido a propósito (las reservas automáticas no la toman). */
  soloPedido?: boolean;
  createdAt: string;
  /** Faltante (Procura) con compra ligada: la compra que lo cubre y cómo va (derivado, se actualiza solo). */
  compraDetalle?: { id: string; cantidad: number; proforma: { id: string; codigo: string; estado: EstadoProforma } } | null;
  estadoPedido?: EstadoPedido | null;
  recogidas?: number;
  enviadas?: number;
};

export type LoteCompra = {
  id: string;
  varianteId: string;
  almacenId: string;
  proformaDetalleId: string;
  costoUnitario: string;
  cantidadInicial: number;
  cantidadDisponible: number;
  fecha: string;
};

// --- Stock ---

export type StockVariante = {
  id: string;
  variantCode: string;
  isDefault: boolean;
  unidad: UnidadVariante;
  product: {
    id: string;
    name: string;
    productCode: string;
    imageUrl: string | null;
    categoryId: string;
    category: { id: string; name: string };
    brand: { id: string; name: string } | null;
    attributeValues: ProductAttributeValue[];
    variantOptionValues: ProductVariantOptionValue[];
  };
  options: ProductVariantOption[];
};

export type StockAlmacenRef = { id: string; nombre: string };

export type StockRow = {
  varianteId: string;
  almacenId: string;
  cantidadFisica: number;
  cantidadReservada: number;
  /** Unidades "para stock" que viajan en envíos ya despachados (todavía no son físicas). */
  cantidadEnTransito: number;
  cantidadReservadaTransito: number;
  updatedAt: string;
  variante: StockVariante;
  almacen: StockAlmacenRef;
  /** Solo en el detalle de un producto: todo lo que viaja a este almacén (libre + ligado a notas)... */
  transitoTotal?: number;
  /** ...y de eso, lo apartado por ventas o ligado a notas. */
  transitoReservado?: number;
};

/** Existencias de un producto sumando almacenes (GET /stock/resumen). */
export type StockResumenRow = {
  varianteId: string;
  almacenes: number;
  cantidadFisica: number;
  cantidadReservada: number;
  /** Todo lo que viaja: lo libre más lo ya ligado a notas de venta. */
  cantidadEnTransito: number;
  /** De lo que viaja, lo apartado por ventas o ligado a notas. */
  cantidadReservadaTransito: number;
  disponible: number;
  valorBs: number;
  variante: StockVariante;
};

/** Columna por la que se ordena Existencias (GET /stock/resumen?sort=). */
export type StockOrden = "producto" | "categoria" | "disponible" | "fisica" | "reservada" | "transito" | "valor" | "almacenes";

export type StockResumen = Page<StockResumenRow> & {
  indicadores: { productos: number; unidadesFisicas: number; reservadas: number; enTransito: number; reservadoTransito: number; mlDecants: number; mlDecantsReservados: number; perfumesDecants: number; sinDisponible: number; valorBs: number };
  /** Productos y unidades por categoría (la propia del producto) con todos los filtros menos el de categoría: los conteos de los chips. */
  categorias: { categoryId: string; productos: number; unidades: number }[];
  /** Productos en ml (decants) con esos filtros: el chip «Decants» (categoryId = "decants"). */
  decants: number;
};

type ClienteRef = { id: string; nombre: string } | null;
type VentaRef = { id: string; codigo: string; fecha: string; cliente: ClienteRef };

/** Todo lo que hay detrás de un producto (GET /stock/variante/:id). */
export type StockDetalle = {
  almacenes: StockRow[];
  lotes: {
    id: string;
    fecha: string;
    costoUsd: number;
    costoBs: number | null;
    cantidadInicial: number;
    cantidadDisponible: number;
    almacen: { id: string; nombre: string };
    /** Null en un lote de regularización (ml sin compra detrás). */
    proformaDetalle: { proveedor: { id: string; nombre: string } | null; proforma: { id: string; codigo: string; tipoCambioProf: string | null } } | null;
  }[];
  costoPromedioBs: number | null;
  valorBs: number;
  reservas: { id: string; cantidad: number; origen: OrigenAsignacion; almacen: { id: string; nombre: string } | null; proformaDetalle: { proforma: VentaRef } }[];
  faltantes: { id: string; cantidad: number; compraDetalle: { proforma: { id: string; codigo: string } } | null; proformaDetalle: { proforma: VentaRef } }[];
  enCamino: {
    id: string;
    compra: { id: string; codigo: string; almacen: { id: string; nombre: string } | null };
    proveedor: { id: string; nombre: string } | null;
    cantidad: number;
    recogido: number;
    enviado: number;
    recibido: number;
    pendiente: number;
  }[];
  solicitudes: { id: string; cantidad: number; cantidadRecibida: number; solicitud: { id: string; codigo: string }; compraDetalle: { proforma: { id: string; codigo: string } } | null }[];
};

/** LoteCompra anidado con variante/almacén — para el historial de movimientos del módulo de Stock,
 * distinto del LoteCompra "crudo" (solo FKs) que se usa dentro de ProformaDetalle. */
export type LoteCompraConDetalle = LoteCompra & {
  variante: { id: string; variantCode: string; unidad: UnidadVariante; product: { id: string; name: string; productCode: string } };
  almacen: { id: string; nombre: string };
  /** Tipo de cambio propio de la proforma de compra que trajo este lote — para valorar costoUnitario
   * en Bs. Null en lotes de compras creadas antes de este campo. */
  proformaDetalle: { proforma: { tipoCambioProf: string | null } } | null;
  /** Solo en lotes de regularización (sin compra): el tipo de cambio con el que se pasa su costo a Bs. */
  tipoCambioRegularizacion?: string | null;
};

export type TraspasoAlmacenLote = { id: string; loteOrigenId: string; loteDestinoId: string; cantidad: number };

/** Traspaso de stock físico entre almacenes — instantáneo e inmutable, mueve también los LoteCompra
 * usados (ver doc-comment de TraspasoAlmacen en schema.prisma). */
export type TraspasoAlmacen = {
  id: string;
  fecha: string;
  varianteId: string;
  variante: {
    id: string;
    variantCode: string;
    unidad: UnidadVariante;
    product: {
      id: string;
      name: string;
      productCode: string;
      brand: { id: string; name: string } | null;
      attributeValues: ProductAttributeValue[];
      variantOptionValues: ProductVariantOptionValue[];
    };
    options: ProductVariantOption[];
  };
  almacenOrigenId: string;
  almacenOrigen: { id: string; nombre: string };
  almacenDestinoId: string;
  almacenDestino: { id: string; nombre: string };
  cantidad: number;
  nota: string | null;
  creadoPor: { id: string; nombre: string };
  createdAt: string;
  lotes: TraspasoAlmacenLote[];
};

export type ProbadorVariante = TraspasoAlmacen["variante"];

/** Probadores que hay ahora de un producto en un almacén (convertidos menos dados de baja). */
export type ProbadorResumen = {
  varianteId: string;
  almacenId: string;
  variante: ProbadorVariante;
  almacen: { id: string; nombre: string };
  convertidos: number;
  bajas: number;
  /** Piezas vertidas a Decants (también descuentan del saldo, pero no son bajas). */
  aDecant: number;
  saldo: number;
  costoConvertido: number;
  /** Costo (en $) de las piezas que todavía quedan. */
  costoSaldo: number;
  costoBajas: number;
  ultimoMovimiento: string | null;
};

export type ProbadoresRespuesta = {
  items: ProbadorResumen[];
  marcas: { id: string; name: string }[];
  totalPiezas: number;
  totales: { costoSaldo: number; aDecant: number; mlRescatados: number; bajas: number; costoBajas: number };
};

export type MovimientoProbador = {
  id: string;
  tipo: "CONVERSION" | "BAJA" | "A_DECANT";
  /** Solo A_DECANT: si se deshizo la conversión a decant, el saldo volvió al probador. */
  revertidoAt?: string | null;
  fecha: string;
  varianteId: string;
  variante: ProbadorVariante;
  almacenId: string;
  almacen: { id: string; nombre: string };
  cantidad: number;
  costoTotal: string;
  nota: string | null;
  creadoPor: { id: string; nombre: string };
};

/** Presentación de venta de un decant (precio y empaque son del panel de gestión: nunca se exponen en la web pública). */
export type DecantPresentacionFila = { id: string; varianteId?: string; cantidadMl: number; precioVentaBs: string; descuentoBs?: string; ofertaFlashHasta?: string | null; costoEmpaqueBs: string; empaque?: { id: string; nombre: string }; activo: boolean };

/** ml que hay ahora en una variante Decants y almacén, con su costo por ml (Bs) y sus presentaciones. */
export type DecantResumen = {
  varianteId: string;
  almacenId: string;
  variante: ProbadorVariante;
  almacen: { id: string; nombre: string };
  mlFisicos: number;
  mlReservados: number;
  mlDisponibles: number;
  /** Costo promedio por ml en Bs (lotes con el tipo de cambio de cada compra); null si no hay costo. */
  costoMlBs: number | null;
  /** Costo por ml del lote que sale primero (el más antiguo con ml). */
  costoProximoMlBs: number | null;
  /** Valor de lo que hay a costo, en Bs. */
  valorBs: number;
  presentaciones: DecantPresentacionFila[];
};

export type DecantResumenRespuesta = {
  items: DecantResumen[];
  marcas: { id: string; name: string }[];
  totalMl: number;
  resumen: { mlDisponibles: number; valorBs: number; costoMlBs: number | null; sinPresentaciones: number };
};

/** Un perfume con su variante Decants y en qué estado está para venderse (pestaña Catálogo de Decants). */
export type DecantCatalogoItem = ProbadorVariante & {
  mlDisponibles: number;
  presentaciones: DecantPresentacionFila[];
  estado: "SE_VENDE" | "SIN_ML";
};
export type DecantCatalogoRespuesta = {
  items: DecantCatalogoItem[];
  /** Perfumes del estado elegido (para paginar). */
  total: number;
  page: number;
  pageSize: number;
  marcas: { id: string; name: string }[];
  resumen: { total: number; seVenden: number; sinMl: number };
};

/** Detalle de un perfume en un almacén (panel lateral de Decants). */
export type DecantDetalle = {
  lotes: { id: string; fecha: string; cantidadInicial: number; cantidadDisponible: number; costoMlBs: number | null; origen: "CONVERSION" | "DESDE_PROBADOR" | "INGRESO" | "BAJA" | null; salidas: { cantidad: number; fecha: string; proformaId: string; codigo: string; tipo: string; estado: string }[] }[];
  presentaciones: DecantPresentacionFila[];
  movimientos: Pick<MovimientoDecant, "id" | "tipo" | "fecha" | "cantidadMl" | "cantidadFrascos" | "revertidoAt" | "costoTotal" | "creadoPor">[];
};

export type MovimientosDecantRespuesta = Page<MovimientoDecant> & {
  /** Sobre TODO lo filtrado (no solo la página), sin contar lo deshecho. costoPerdido en USD. */
  totales: { mlEntraron: number; mlPerdidos: number; costoPerdido: number; mlRegularizados: number };
};

/** Perfume al que se le puede ingresar ml por regularización, con el costo por ml sugerido según el costo de compra actual de sus frascos (precio de compra + costos de la categoría). */
export type DecantCandidato = ProbadorVariante & {
  mlTotales: number;
  sugerencias: { etiqueta: string; ml: number; compraUsd: number; costoUsd: number; costoMlBs: number }[];
};

export type MovimientoDecant = {
  id: string;
  tipo: "CONVERSION" | "BAJA" | "DESDE_PROBADOR" | "INGRESO";
  fecha: string;
  varianteId: string;
  variante: ProbadorVariante;
  varianteOrigenId: string | null;
  varianteOrigen: ProbadorVariante | null;
  almacenId: string;
  almacen: { id: string; nombre: string };
  cantidadFrascos: number;
  mlPorFrasco: number;
  cantidadMl: number;
  costoTotal: string;
  nota: string | null;
  revertidoAt: string | null;
  creadoPor: { id: string; nombre: string };
};

export type TraspasoAlmacenInput = {
  varianteId: string;
  almacenOrigenId: string;
  almacenDestinoId: string;
  lotes: { loteCompraId: string; cantidad: number }[];
  nota?: string;
};

/** Variante tal como viene anidada en ProformaDetalle — campos crudos, sin los precios calculados en
 * vivo que sí trae el endpoint de catálogo (acá no hace falta: precioUnitario/subtotal ya están en la
 * línea). */
export type ProformaDetalleVariante = {
  id: string;
  variantCode: string;
  purchasePrice: string;
  /** Utilidad $ del catálogo: solo la recibe un ADMIN (para comparar con la de la línea). */
  utility?: string;
  discountBs: string;
  isDefault: boolean;
  unidad: UnidadVariante;
  options: ProductVariantOption[];
  product: {
    id: string;
    name: string;
    productCode: string;
    imageUrl: string | null;
    categoryId: string;
    brandId: string | null;
    brand: { id: string; name: string; slug: string } | null;
    attributeValues: ProductAttributeValue[];
    variantOptionValues: ProductVariantOptionValue[];
  };
};

export type ProformaDetalle = {
  id: string;
  proformaId: string;
  varianteId: string;
  variante: ProformaDetalleVariante;
  cantidad: number;
  /** VENTA de una variante unidad=ML: qué presentación (subvariante) se vendió en esta línea. */
  presentacionVentaId: string | null;
  presentacionVenta: PresentacionVenta | null;
  /** Línea de un combo vendido: el combo, su nombre (copia de cuando se agregó) y las unidades de esta variante por combo. */
  comboId?: string | null;
  comboNombre?: string | null;
  comboUnidades?: number | null;
  /** VENTA: nace de la lista de precios de la nota (Final o Mayorista), editable. */
  precioUnitario: string | null;
  /** VENTA de productos: costo unitario $ con el que se armó el precio (solo lo recibe un ADMIN; null en decants, combos y notas viejas). */
  costoUnitarioUsd?: string | null;
  /** VENTA: descuento por unidad (Bs). El descuento total de la nota es la suma de cantidad × este valor. */
  descuentoUnitario: string;
  /** COMPRA: capturados por línea, no heredados del catálogo. */
  precioCompra: string | null;
  costoEnvio: string | null;
  costoSeguridad: string | null;
  costoLogistica: string | null;
  /** COMPRA: a quién se le compra ESTA línea puntual — una misma proforma puede traer productos de
   * varios proveedores distintos, cada línea el suyo. Null en líneas de venta. */
  proveedorId: string | null;
  proveedor: Proveedor | null;
  /** COMPRA (en desuso): antes distinguía stock de pedido; hoy lo no ligado a ventas es stock. */
  destino?: DestinoCompra;
  /** COMPRA: unidades de la línea ligadas a faltantes de notas de venta. */
  asignacionesCubiertas?: { cantidad: number }[];
  /** COMPRA: unidades de la línea ligadas a líneas de solicitudes de stock. */
  solicitudesCubiertas?: { cantidad: number }[];
  /** COMPRA: lo recogido de esta línea, recojo por recojo. */
  recojoLineas?: { cantidad: number }[];
  subtotal: string;
  asignaciones: ProformaDetalleAsignacion[];
  /** VENTA: lo entregado al cliente, entrega por entrega (una nota COMPLETADA cuenta todo como entregado). */
  entregas?: EntregaVenta[];
  loteCompras: LoteCompra[];
  createdAt: string;
  updatedAt: string;
};

export type EntregaVenta = {
  id: string;
  proformaDetalleId: string;
  cantidad: number;
  nota: string | null;
  fecha: string;
  creadoPor: { id: string; nombre: string };
};

export type EntregarVentaInput = {
  lineas: { proformaDetalleId: string; lotes: { loteCompraId: string; cantidad: number }[] }[];
  nota?: string;
};

export type TipoPrecioProforma = "FINAL" | "MAYORISTA";

export type Proforma = {
  id: string;
  /** Solo compras: proveedor de la nota (null en compras viejas que mezclaban proveedores línea por línea). */
  proveedorId?: string | null;
  proveedor?: { id: string; nombre: string } | null;
  /** Código corto para mostrar/buscar en vez del id UUID — no secuencial (ver schema.prisma). */
  codigo: string;
  tipo: TipoProforma;
  estado: EstadoProforma;
  empresaId: string;
  empresa: Empresa;
  clienteId: string | null;
  cliente: Cliente | null;
  /** Para VENTA se fija al aprobar (ahí se resuelve el reparto/reserva de stock contra este almacén);
   * para COMPRA se fija recién al completar. Null hasta ese momento en ambos casos. */
  almacenId: string | null;
  almacen: Almacen | null;
  ciudadEntregaId: string | null;
  ciudadEntrega: Ciudad | null;
  /** Solo VENTA: lista de precios de la nota. */
  tipoPrecio: TipoPrecioProforma;
  /** Solo COMPRA: el tipo de cambio propio de ESTA compra puntual, para valorar en Bs sin depender
   * del tipo de cambio del sistema — único para todo el documento (no por línea). Null en VENTA.
   * El proveedor y el país de procedencia ya no son del documento: son por línea, ver
   * ProformaDetalle.proveedorId. */
  tipoCambioProf: string | null;
  creadoPorId: string;
  creadoPor: { id: string; nombre: string; email: string; rol: Rol };
  /** Aplica sobre el total del documento, no por línea. */
  descuentoGeneral: string;
  /** % del total que debe adelantar el cliente (0-100). El monto y el saldo se calculan en vivo a
   * partir del total de las líneas. Informativo por ahora, sin ligar a un módulo de pagos. */
  adelantoPorcentaje: string | null;
  fecha: string;
  detalles: ProformaDetalle[];
  historial: ProformaHistorial[];
  /** Solo VENTA, y solo si al completar quedó saldo pendiente (ver proforma-completion.service.ts). */
  cuentaPorCobrar: CuentaPorCobrar | null;
  createdAt: string;
  updatedAt: string;
};

export type EstadoCuentaPorCobrar = "PENDIENTE" | "COMPLETADO";

export type CuentaPorCobrar = {
  id: string;
  /** Total de la venta, fijo desde que se aprueba. */
  montoTotal: string;
  /** Lo que falta cobrar. */
  montoAdeudado: string;
  estado: EstadoCuentaPorCobrar;
  createdAt: string;
  updatedAt: string;
};

/** La misma fila, pero con la proforma que la originó — así vienen el listado y el cobro del gestor
 * de Cuentas por Cobrar (GET/POST /contabilidad/cuentas-por-cobrar). La que cuelga embebida de
 * Proforma.cuentaPorCobrar es la versión sin este campo (evita el ciclo proforma → cuenta → proforma). */
export type CuentaPorCobrarConProforma = CuentaPorCobrar & {
  proforma: { id: string; codigo: string; estado: EstadoProforma; fecha: string; cliente: { id: string; nombre: string } | null };
};

/** GET /contabilidad/cuentas-por-cobrar/por-cliente: las deudas de un cliente juntas, con sus totales (paginado por cliente). */
export type CuentaPorCobrarGrupo = {
  /** null = deuda sin cliente asignado (cada una es su propio grupo). */
  clienteId: string | null;
  cliente: { id: string; nombre: string } | null;
  cantidad: number;
  montoTotal: string;
  montoCobrado: string;
  montoAdeudado: string;
  cuentas: CuentaPorCobrarConProforma[];
};

/** La página de grupos más los totales de TODO lo filtrado (no solo de la página): alimentan las tarjetas de resumen. */
export type CuentasPorCobrarPorCliente = Page<CuentaPorCobrarGrupo> & {
  resumen: { clientes: number; cuentas: number; montoTotal: string; montoCobrado: string; montoAdeudado: string };
};

/** GET /proformas/:id/pagos: lo cobrado de una venta y los movimientos de cartera ligados. */
export type PagoMovimiento = {
  id: string;
  fecha: string;
  detalle: string;
  naturaleza: "INGRESO" | "GASTO";
  monto: string;
  cartera: { id: string; nombre: string; moneda: string };
  creadoPor: { id: string; nombre: string };
};

export type DevolucionesVenta = {
  totalDevuelto: number;
  dineroDevuelto: number;
  devoluciones: {
    id: string;
    fecha: string;
    motivo: string | null;
    montoProductos: string;
    montoDevuelto: string;
    creadoPor: { nombre: string };
    movimientoCartera: { carteraId: string; cartera: { nombre: string } } | null;
    lineas: {
      id: string;
      cantidad: number;
      proformaDetalle: { presentacionVenta: { cantidadMl: number } | null; variante: { variantCode: string; product: { name: string; brand: { name: string } | null } } };
    }[];
  }[];
};

export type PagosVenta = {
  total: number;
  montoAdelanto: number;
  adelantoPendiente: number;
  pagado: number;
  saldo: number;
  movimientos: PagoMovimiento[];
};

/** GET /dashboard/pendientes: lo que está esperando una acción. */
export type DashPendientes = {
  pedidosSinCompra: number;
  enviosEnTransito: number;
  piezasEnTransito: number;
  enviosArmando: number;
  borradoresVenta: number;
  borradoresCompra: number;
  diasBorradorMasViejo: number;
  /** Ventas aprobadas con todo reservado en stock físico (se pueden completar). */
  ventasListas: number;
  /** Ventas aprobadas con faltante o reservas en tránsito sin llegar. */
  ventasEsperando: number;
  /** Compras aprobadas que todavía no están en ningún envío. */
  comprasSinEnvio: number;
  /** Unidades ya recogidas que todavía no entraron a ningún envío. */
  unidadesSinEnviar: number;
  /** Ventas con faltante sin compra ligada para las que ya hay stock libre sin reservar. */
  ventasConStockLibre: number;
  /** Líneas de solicitudes de stock abiertas que todavía no tienen compra. */
  solicitudesSinComprar: number;
};

export type ProformaInput = {
  tipo: TipoProforma;
  empresaId: string;
  proveedorId?: string;
  /** Solo compras: almacén destino de la mercadería (donde cuenta su stock en tránsito). */
  almacenId?: string;
  clienteId?: string;
  ciudadEntregaId?: string;
  tipoCambioProf?: number;
  adelantoPorcentaje?: number;
  tipoPrecio?: TipoPrecioProforma;
};

// cantidad/precioUnitario son obligatorios salvo que se venda por presentacionVentaId (variante
// unidad=ML), donde el backend los resuelve solo a partir de numPresentaciones.
export type DetalleVentaInput = {
  varianteId: string;
  cantidad?: number;
  presentacionVentaId?: string;
  numPresentaciones?: number;
};

export type DetalleCompraInput = {
  varianteId: string;
  cantidad: number;
  precioCompra: number;
  costoEnvio: number;
  costoSeguridad: number;
  costoLogistica: number;
  proveedorId?: string;
};

export type UpdateDetalleInput = {
  cantidad?: number;
  precioUnitario?: number;
  /** Solo ADMIN, venta Mayorista: utilidad unitaria en $; fija el precio unitario. */
  utilidadUsd?: number;
  descuentoUnitario?: number;
  precioCompra?: number;
  costoEnvio?: number;
  costoSeguridad?: number;
  costoLogistica?: number;
  proveedorId?: string;
};

export type AprobarProformaInput = { almacenId?: string; carteraId?: string; montoAdelanto?: number };

export type AsignacionLoteInput = { proformaDetalleAsignacionId: string; loteCompraId: string; cantidad: number };

export type CompletarProformaInput = { almacenId?: string; asignaciones?: AsignacionLoteInput[] };

/** Una línea a Procura (venta aprobada sin stock suficiente todavía) vista desde la vista agregada de
 * Seguimiento — todas las proformas VENTA a la vez, no desde dentro de una proforma puntual. */
export type SeguimientoLinea = {
  id: string;
  cantidad: number;
  /** true = pasada a pedido a propósito desde una venta que tenía stock. */
  soloPedido?: boolean;
  estadoSeguimiento: EstadoSeguimientoProcura;
  /** Derivado de la compra/envío ligados (ya no es una etiqueta manual). */
  estadoPedido: EstadoPedido;
  /** Unidades de este faltante que ya se recogieron del proveedor. */
  recogidas?: number;
  /** Unidades de este faltante que ya salieron en un envío. */
  enviadas?: number;
  proformaDetalle: {
    proforma: {
      id: string;
      codigo: string;
      fecha: string;
      empresa: { id: string; nombre: string };
      cliente: { id: string; nombre: string } | null;
    };
    variante: ProformaDetalleVariante;
  };
  /** La línea de compra que viene a cubrir este faltante, si hay una ligada. */
  compraDetalle: {
    id: string;
    cantidad: number;
    proveedor: { id: string; nombre: string } | null;
    proforma: { id: string; codigo: string; estado: EstadoProforma };
    envioItems?: { cantidad: number; envio: { id: string; codigo: string; estado: EstadoEnvio } }[];
  } | null;
};

export type DestinoCompra = "STOCK" | "PEDIDO";

// --- Recojos ---

export type Recojo = {
  id: string;
  fecha: string;
  nota: string | null;
  creadoPor: { id: string; nombre: string };
  lineas: { id: string; cantidad: number; compraDetalle: { id: string; variante: { id: string; variantCode: string; product: { name: string; brand: { name: string } | null } } } }[];
};

export type RecojosCompra = {
  recojos: Recojo[];
  /** Por línea de la compra: comprado, recogido y lo que falta por recoger. */
  resumen: { compraDetalleId: string; cantidad: number; recogido: number; porRecoger: number }[];
};

// --- Solicitudes de stock ---

/** Estado derivado de una línea de solicitud según la compra/envío que la cubre (RECIBIDA: la compra ya llegó). */
export type EstadoLineaSolicitud = EstadoPedido | "RECIBIDA";

export type SolicitudLinea = {
  id: string;
  cantidad: number;
  nota: string | null;
  compraDetalleId: string | null;
  estadoLinea: EstadoLineaSolicitud;
  /** Unidades de esta línea que ya se recogieron del proveedor. */
  recogidas?: number;
  /** Unidades de esta línea que ya salieron en un envío. */
  enviadas?: number;
  /** Unidades de esta línea que ya llegaron al almacén. */
  cantidadRecibida: number;
  variante: ProformaDetalleVariante;
  compraDetalle: {
    id: string;
    cantidad: number;
    proveedor: { id: string; nombre: string } | null;
    proforma: { id: string; codigo: string; estado: EstadoProforma };
    envioItems?: { cantidad: number; envio: { id: string; codigo: string; estado: EstadoEnvio } }[];
  } | null;
};

export type SolicitudStock = {
  id: string;
  codigo: string;
  nota: string | null;
  estado: "ABIERTA" | "CANCELADA";
  estadoDerivado: "ABIERTA" | "CERRADA" | "CANCELADA";
  createdAt: string;
  creadoPor: { id: string; nombre: string };
  lineas: SolicitudLinea[];
};

/** Línea de solicitud vista desde Seguimiento (lleva su solicitud). */
export type SolicitudLineaSeguimiento = SolicitudLinea & {
  solicitud: { id: string; codigo: string; nota: string | null; createdAt: string; creadoPor: { id: string; nombre: string } };
};

/** Línea de solicitud que una línea de compra puede cubrir (GET .../compra/:id/solicitudes). */
export type SolicitudLineaParaCompra = {
  id: string;
  cantidad: number;
  compraDetalleId: string | null;
  solicitud: { id: string; codigo: string; creadoPor: { id: string; nombre: string } };
};

export type PendientesPorVariante = {
  pedidos: { id: string; varianteId: string; cantidad: number; codigo: string }[];
  stock: { id: string; varianteId: string; cantidad: number; codigo: string }[];
};

/** POST /proformas/seguimiento/crear-compras: un grupo por proveedor, con las líneas y los faltantes que cubre. */
export type CrearComprasInput = {
  grupos: {
    proveedorId: string;
    lineas: { varianteId: string; asignacionIds: string[]; solicitudLineaIds?: string[]; cantidadExtra?: number }[];
  }[];
};

export type CompraCreada = {
  id: string;
  codigo: string;
  proveedor: { id: string; nombre: string } | null;
  lineas: number;
  unidades: number;
};

/** SIN_COMPRA: nada ligado (o la compra ligada ya cerró sin cubrirlo). */
export type EstadoPedido = "SIN_COMPRA" | "EN_PREPARACION" | "COMPRADO" | "RECOGIDO" | "EN_TRANSITO";

/** Una línea de compra "para stock" ya aprobada y todavía sin recibir (vista "Stock pedido"). */
export type SeguimientoStockLinea = {
  id: string;
  cantidad: number;
  estadoStock: "COMPRADO" | "RECOGIDO" | "EN_TRANSITO";
  /** Unidades libres (para stock) de esta línea que ya se recogieron. */
  recogidas?: number;
  proveedor: { id: string; nombre: string } | null;
  proforma: {
    id: string;
    codigo: string;
    fecha: string;
    empresa: { id: string; nombre: string };
  };
  /** Envíos despachados en los que viaja esta línea. */
  envios: { id: string; codigo: string; estado: EstadoEnvio }[];
  variante: ProformaDetalleVariante;
};

/** Línea de compra (pedido) a la que se puede ligar un faltante, con cuánto le queda por cubrir. */
export type CompraCandidata = {
  id: string;
  cantidad: number;
  restante: number;
  /** Unidades que hoy cubren solicitudes de stock (y todavía no llegaron): se les pueden quitar para ligar este faltante. */
  desplazable: number;
  /** Códigos de las solicitudes de stock ligadas a esta línea. */
  solicitudes: string[];
  proveedor: { id: string; nombre: string } | null;
  proforma: { id: string; codigo: string; estado: EstadoProforma };
};

/** Faltante de una nota de venta aprobada que una línea de compra puede cubrir. */
export type ProcuraCandidata = {
  id: string;
  cantidad: number;
  compraDetalleId: string | null;
  proformaDetalle: {
    proforma: { id: string; codigo: string; fecha: string; cliente: { id: string; nombre: string } | null };
  };
};

/** Una línea de proforma (COMPRA o VENTA) vista desde el ledger de Registros — todas las proformas
 * de ese tipo a la vez, filtrable por fecha/categoría/marca/producto. */
/** Proforma de Registros que todavía no tiene productos (ej. un borrador recién creado). */
export type RegistroProformaVacia = RegistroLinea["proforma"];

export type RegistroLinea = {
  id: string;
  cantidad: number;
  precioUnitario: string | null;
  precioCompra: string | null;
  costoEnvio: string | null;
  costoSeguridad: string | null;
  costoLogistica: string | null;
  subtotal: string;
  /** VENTA de un decant: la presentación vendida (la cantidad de la línea está en ml). */
  presentacionVenta?: { cantidadMl: number } | null;
  /** COMPRA: a quién se le compra ESTA línea puntual. Null en líneas de venta. */
  proveedor: { id: string; nombre: string; paisProcedencia: { id: string; nombre: string } | null } | null;
  proforma: {
    id: string;
    codigo: string;
    estado: EstadoProforma;
    fecha: string;
    createdAt: string;
    creadoPor: { id: string; nombre: string };
    /** Última anulación (vacío si no está anulada): cuándo, quién y el motivo. */
    historial: { fecha: string; nota: string | null; usuario: { id: string; nombre: string } }[];
    empresa: { id: string; nombre: string };
    cliente: { id: string; nombre: string } | null;
    tipoCambioProf: string | null;
    almacen?: { id: string; nombre: string } | null;
    /** VENTA aprobada: unidades con faltante y reservadas en tránsito (null en otros estados). */
    entrega?: { faltante: number; transito: number; estado: EstadoPedido | null } | null;
    /** VENTA: total con descuento y lo cobrado hasta ahora, en Bs. */
    total?: number;
    pagado?: number;
    /** COMPRA: cuánto de lo comprado se recogió, salió en un envío y ya llegó. */
    avance?: { cantidad: number; recogido: number; enviado: number; recibido: number };
  };
  /** Estado de este producto dentro de su proforma (null en borradores y anuladas). */
  estadoLinea?: { estado: "SALIO" | "EN_STOCK" | "RECIBIDO" | EstadoPedido; listas: number; cantidad: number } | null;
  variante: ProformaDetalleVariante;
};

/** Totales de TODO el filtro de Registros (no solo de la página visible). */
export type RegistroResumen = {
  totalBs: number;
  piezas: number;
  proformas: number;
  /** Monto en Bs y cantidad de proformas por estado dentro del filtro. */
  porEstado: Partial<Record<EstadoProforma, { totalBs: number; proformas: number }>>;
};

// --- Financiero (Contabilidad) ---

export type MonedaCartera = "BS" | "USDT" | "GS" | "CLP" | "USD";
export type NaturalezaMovimiento = "INGRESO" | "GASTO";

export type Cartera = {
  id: string;
  moneda: MonedaCartera;
  nombre: string;
  activo: boolean;
  saldoActual: string;
  createdAt: string;
  updatedAt: string;
};

export type CarteraInput = { moneda?: MonedaCartera; nombre?: string; activo?: boolean };

export type TipoMovimiento = {
  id: string;
  carteraId: string;
  nombre: string;
  naturaleza: NaturalezaMovimiento;
  activo: boolean;
  createdAt: string;
  updatedAt: string;
};

export type TipoMovimientoInput = { nombre?: string; naturaleza?: NaturalezaMovimiento; activo?: boolean };

/** Tipo de movimiento con los datos de su cartera — lo devuelve el listado global (página Tipos). */
export type TipoMovimientoConCartera = TipoMovimiento & {
  cartera: { id: string; nombre: string; moneda: MonedaCartera };
};

/** total es el saldo acumulado de la cartera hasta esta fila (calculado por el backend, no
 * guardado) — es la columna "Total" del libro de caja. */
export type MovimientoCartera = {
  id: string;
  carteraId: string;
  fecha: string;
  detalle: string;
  naturaleza: NaturalezaMovimiento;
  monto: string;
  total: number;
  tipoMovimiento: { id: string; nombre: string; naturaleza: NaturalezaMovimiento } | null;
  traspaso: {
    id: string;
    carteraOrigen: { id: string; nombre: string };
    carteraDestino: { id: string; nombre: string };
  } | null;
  createdAt: string;
};

export type MovimientoInput = {
  detalle: string;
  naturaleza: NaturalezaMovimiento;
  monto: number;
  tipoMovimientoId: string;
};

/** Movimiento de cartera ligado a una venta de un cliente puntual — adelanto, cobro de Cuenta por
 * Cobrar, o el reverso de un adelanto si se anuló la venta. Ver GET /clientes/:id/pagos. */
export type PagoCliente = {
  id: string;
  fecha: string;
  detalle: string;
  naturaleza: NaturalezaMovimiento;
  monto: string;
  cartera: { id: string; nombre: string; moneda: MonedaCartera };
  proforma: { id: string; codigo: string };
};

export type Traspaso = {
  id: string;
  fecha: string;
  carteraOrigenId: string;
  carteraOrigen: { id: string; nombre: string; moneda: MonedaCartera };
  carteraDestinoId: string;
  carteraDestino: { id: string; nombre: string; moneda: MonedaCartera };
  montoOrigen: string;
  tipoCambio: string;
  montoDestino: string;
  nota: string | null;
  createdAt: string;
};

export type TraspasoInput = {
  carteraOrigenId: string;
  carteraDestinoId: string;
  montoOrigen: number;
  tipoCambio?: number;
  nota?: string;
};

// --- Envíos (agrupan productos ya recogidos; la recepción puede ser parcial) ---

export type EstadoEnvio = "ARMANDO" | "EN_TRANSITO" | "RECIBIDO" | "ANULADO";

export type EnvioVariante = {
  id: string;
  variantCode: string;
  unidad: UnidadVariante;
  product: { id: string; name: string; productCode: string; brand: { id: string; name: string } | null; category?: { id: string; name: string } | null };
  options: { optionValue: { value: string; attribute: { name: string } } }[];
};

/** Un producto recogido (parte de una línea de compra) que viaja en el envío. */
export type EnvioItem = {
  id: string;
  envioId: string;
  compraDetalleId: string;
  cantidad: number;
  cantidadRecibida: number;
  compraDetalle: {
    id: string;
    cantidad: number;
    proveedor: { id: string; nombre: string } | null;
    proforma: { id: string; codigo: string; estado: EstadoProforma; tipoCambioProf: string | null };
    variante: EnvioVariante;
    /** Estimados de la compra (USD por unidad): el precio de compra no se edita, los costos se corrigen al recibir. */
    precioCompra: string | null;
    costoEnvio: string | null;
    costoSeguridad: string | null;
    costoLogistica: string | null;
  };
};

/** Un evento de recepción: lo que llegó en esa fecha (puede ser parte del envío). */
export type EnvioRecepcion = {
  id: string;
  fecha: string;
  nota: string | null;
  creadoPor: { id: string; nombre: string };
  items: { id: string; cantidad: number; nota: string | null; costoEnvio: string | null; costoSeguridad: string | null; costoLogistica: string | null; varianteRecibidaId: string; varianteRecibida: EnvioVariante; envioItem: { id: string; compraDetalleId: string } }[];
};

export type Envio = {
  id: string;
  codigo: string;
  estado: EstadoEnvio;
  almacenDestinoId: string;
  almacenDestino: Almacen;
  nota: string | null;
  /** Nota que se imprime al pie de cada página del PDF del envío. */
  notaPie: string | null;
  fechaEnvio: string | null;
  fechaRecepcion: string | null;
  creadoPor: { id: string; nombre: string };
  createdAt: string;
  items: EnvioItem[];
  recepciones: EnvioRecepcion[];
};

/** Fila del listado: el envío con todos sus productos (en orden alfabético), para verlo desplegado. */
export type EnvioResumen = Omit<Envio, "recepciones">;

/** Números de las tarjetas y de los contadores de la lista de envíos. */
export type EnviosResumenTarjetas = {
  porEstado: Record<EstadoEnvio, number>;
  total: number;
  armando: { envios: number; unidades: number };
  enCamino: { envios: number; unidades: number };
  conFaltantes: { envios: number; unidades: number };
  recibidosMes: { envios: number; unidades: number };
};

/** Línea de compra con unidades ya recogidas que todavía se pueden sumar a un envío. */
export type EnvioDisponible = {
  id: string;
  cantidad: number;
  recogido: number;
  disponible: number;
  proveedor: { id: string; nombre: string } | null;
  proforma: { id: string; codigo: string; fecha: string; almacenId: string | null; proveedor: { id: string; nombre: string } | null };
  variante: EnvioVariante;
};

export type CreateEnvioInput = { almacenDestinoId: string; nota?: string; items?: { compraDetalleId: string; cantidad: number }[] };
export type CreateRecepcionInput = {
  nota?: string;
  /** Corrección del tipo de cambio de compras del envío al recibir (solo ADMIN). */
  tiposCambio?: { compraId: string; tipoCambio: number }[];
  items: { envioItemId: string; cantidad: number; varianteRecibidaId?: string; nota?: string; costoEnvio?: number; costoSeguridad?: number; costoLogistica?: number }[];
};

// --- Combos ---

/** Un componente de un combo con su precio actual (en vivo) y si alcanza el stock. */
/** FRASCOS: frascos completos. DECANTS: perfumes en decants, cada componente con su presentación (ml). */
export type TipoCombo = "FRASCOS" | "DECANTS";

export const TIPO_COMBO_LABEL: Record<TipoCombo, string> = { FRASCOS: "Frascos completos", DECANTS: "Decants" };

export type ComboItemInfo = {
  id: string;
  varianteId: string;
  /** Solo en combos de decants: la presentación que lleva (y `cantidad` es cuántas presentaciones). */
  presentacion?: { id: string; cantidadMl: number; activo: boolean } | null;
  cantidad: number;
  producto: { id: string; name: string; slug: string; productCode: string; brand: { id: string; name: string } | null };
  variante: { id: string; etiqueta: string | null; estado: EstadoVariante; isDefault: boolean };
  imageUrl: string | null;
  precioUnitarioBs: number;
  subtotalBs: number;
  /** El producto ya tiene un descuento propio (el combo suma su precio con ese descuento). */
  conDescuento: boolean;
  /** Alcanza el stock para las unidades que lleva el combo (o está en Preventa). */
  hayStock: boolean;
  /** Solo en gestión: la web pública nunca ve cantidades. */
  stockDisponible?: number;
};

/** 2 a 4 productos de una misma categoría vendidos juntos con un descuento fijo en Bs; el precio se calcula en vivo. */
export type Combo = {
  id: string;
  tipo: TipoCombo;
  nombre: string;
  slug: string;
  comboCode: string;
  descripcion: string | null;
  imageUrl: string | null;
  publicado: boolean;
  orden: number;
  categoryId: string;
  category: { id: string; name: string; slug: string };
  items: ComboItemInfo[];
  /** Suma de los precios de venta de los componentes (× cantidad). */
  sumaBs: number;
  descuentoBs: number;
  totalBs: number;
  ahorroBs: number;
  /** Solo en gestión: cuántos combos completos se pueden armar hoy con el stock disponible (null si no hay stock que contar). */
  armables?: number | null;
  /** Algún componente no tiene stock suficiente o no está disponible. */
  agotado: boolean;
  /** Algún componente está en Preventa (y ninguno agotado). */
  preventa: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Combos vendidos (notas aprobadas o completadas), por combo. */
export type ComboVentas = {
  items: {
    comboId: string;
    nombre: string;
    /** false si el combo se borró después de venderse. */
    existe: boolean;
    combos: number;
    notas: number;
    ingresosBs: number;
    descuentoBs: number;
    ultimaVenta: string | null;
  }[];
  totalCombos: number;
  totalIngresosBs: number;
  totalDescuentoBs: number;
};

export type ComboInput = {
  tipo?: TipoCombo;
  nombre?: string;
  categoryId?: string;
  descripcion?: string | null;
  descuentoBs?: number;
  publicado?: boolean;
  items?: { varianteId: string; presentacionId?: string; cantidad: number }[];
};

/** GET /dashboard/mas-vendidos: por categoría de primer nivel, sus productos más vendidos (hasta 50, por unidades). */
export type DashMasVendidoProducto = { productoId: string; producto: string; marca: string | null; unidades: number; total: number };
export type DashMasVendidosCategoria = {
  categoriaId: string;
  categoria: string;
  unidades: number;
  total: number;
  productos: DashMasVendidoProducto[];
};

/** GET /dashboard/finanzas-por-tipo: por cuenta (moneda), ingresos y gastos repartidos por tipo de movimiento. */
export type DashTipoMonto = { tipo: string; monto: number; movimientos: number };
export type DashFinanzasLado = { total: number; tipos: DashTipoMonto[] };
export type DashFinanzasCuenta = {
  moneda: MonedaCartera;
  /** Carteras de la cuenta con lo que movieron en el período (para elegir una). */
  carteras: { id: string; nombre: string; ingresos: number; gastos: number; movimientos: number }[];
  ingresos: DashFinanzasLado;
  gastos: DashFinanzasLado;
  /** Totales del mes anterior; null cuando se mira todo el tiempo. */
  anterior: { ingresos: number; gastos: number } | null;
};
