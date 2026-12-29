import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { AttributeType, AttributeVariantMode, Prisma, UnidadVariante } from "@app/database";
import { getPagination } from "@app/shared";
import { PrismaService } from "../../common/prisma.service";
import { filtroProductoPorPalabras, palabrasBusqueda } from "../../common/busqueda";
import { CategoryService } from "../category/category.service";
import { AttributeService } from "../attribute/attribute.service";
import { SettingsService } from "../../settings/settings.service";
import { computeBsPrices, computeCatalogPrice, computeFinalBs, withPrice } from "../product-price";
import { expireFlashOffers } from "../expire-flash-offers";
import { descuentoVigenteBs, precioFinalPresentacionBs } from "../product/presentacion-precio";
import { CampanaService } from "../../modules/campanas/campana.service";

/** Tope de valores simultáneos para un filtro "allowMultiple" (ej. Acordes) — ver `buildAttributeFilters`:
 * ahí el producto tiene que coincidir con TODOS los seleccionados, así que permitir demasiados a la
 * vez volvería casi imposible que algún producto matchee. */
const MAX_ALLOW_MULTIPLE_FILTER_VALUES = 4;

/** "Ver similares" (ver getSimilarByAccords): mínimo de acordes en común para contar como similar —
 * antes era 2, a pedido se subió a 3 (solo se muestran coincidencias de 3 o 4 de 4, nunca 2 de 4). */
const MIN_SIMILAR_ACCORD_MATCH = 3;

const includeDetails = {
  brand: true,
  category: true,
  attributeValues: { include: { attribute: true, option: true } },
  variantOptionValues: { include: { attribute: true } },
  variants: {
    include: {
      options: { include: { optionValue: { include: { attribute: true } } } },
      // Solo lo necesario para calcular `hasStock` (ver más abajo) — nunca se expone tal cual en
      // la respuesta pública, así no se filtran cantidades exactas de stock.
      stock: { select: { cantidadFisica: true, cantidadReservada: true } },
      // Decants (variantes en ml): lo que se vende y a qué precio. Sin el costo de empaque, que es interno.
      presentaciones: {
        where: { activo: true },
        orderBy: { cantidadMl: "asc" },
        select: { id: true, varianteId: true, cantidadMl: true, precioVentaBs: true, descuentoBs: true, ofertaFlashHasta: true, createdAt: true },
      },
    },
  },
} as const;

type RawProduct = Prisma.ProductGetPayload<{ include: typeof includeDetails }>;

/** Ningún frasco se puede comprar (todos en "No disponible", y hay al menos uno) pero sí hay decants con ml suficientes: las tarjetas
 * lo avisan ("Disponible solo en decants") en vez de decir "Agotado". Se calcula con las variantes ya procesadas (estado y hasStock). */
function esSoloEnDecants(variants: { unidad?: string; estado: string; hasStock: boolean }[]): boolean {
  const frascos = variants.filter((v) => v.unidad !== UnidadVariante.ML);
  return (
    frascos.length > 0 &&
    frascos.every((v) => v.estado === "NO_DISPONIBLE") &&
    variants.some((v) => v.unidad === UnidadVariante.ML && v.estado !== "NO_DISPONIBLE" && v.hasStock)
  );
}

/** true si alguna variante (incluidas las de precio propio) tiene stock disponible (física - reservada > 0). */
function hasAvailableStock(variants: RawProduct["variants"]): boolean {
  return variants.some((v) => {
    // Decants (ml): hay stock solo si alcanza para vender al menos la presentación más chica.
    if (v.unidad === UnidadVariante.ML) {
      const ml = v.stock.reduce((n, s) => n + (s.cantidadFisica - s.cantidadReservada), 0);
      return v.presentaciones.some((p) => ml >= p.cantidadMl);
    }
    return v.stock.some((s) => s.cantidadFisica - s.cantidadReservada > 0);
  });
}

/** Adjunta `hasStock` (a nivel producto y por cada variante) y saca el detalle crudo de stock antes
 * de responder — la API pública nunca informa cantidades, solo si hay o no disponible (ver
 * `hasAvailableStock`). El de nivel producto sirve para las tarjetas (cualquier variante alcanza);
 * el de cada variante, para la página de producto, donde importa la variante puntual elegida. */
function finalizeProduct(product: RawProduct, exchangeRate: number) {
  const hasStock = hasAvailableStock(product.variants);
  const priced = withPrice(product, exchangeRate);
  // Una variante de decants sin presentaciones activas no se muestra, y su valor de opción ("DECANTS") tampoco: sin él las tarjetas
  // y la ficha seguirían diciendo "DECANTS" aunque ya no haya con qué venderlos.
  const ocultas = priced.variants.filter((v) => v.unidad === UnidadVariante.ML && v.presentaciones.length === 0);
  const valoresOcultos = new Set(ocultas.flatMap((v) => v.options.map((o) => o.optionValueId)));
  const valoresUsados = new Set(
    priced.variants.filter((v) => !ocultas.includes(v)).flatMap((v) => v.options.map((o) => o.optionValueId)),
  );
  const variants = priced.variants
      // Una variante de decants (ml) sin presentaciones activas no se puede comprar: no se muestra.
      .filter((v) => !(v.unidad === UnidadVariante.ML && v.presentaciones.length === 0))
      .map(({ stock, ...rest }) => {
        const esMl = rest.unidad === UnidadVariante.ML;
        const mlDisponibles = stock.reduce((n, s) => n + (s.cantidadFisica - s.cantidadReservada), 0);
        return {
          ...rest,
          // Los decants no tienen precio propio: su precio "desde" es el de su presentación más barata; la ficha del producto y la
          // página de decants muestran el de cada presentación. Cada presentación dice si alcanzan los ml (nunca cuántos hay).
          ...(esMl
            ? {
                finalPriceBs: Math.min(...rest.presentaciones.map((p) => precioFinalPresentacionBs(p))),
                // `precioVentaBs` = precio normal; `descuentoBs` = el que vale ahora (0 si venció) y `precioFinalBs` = ya con el descuento.
                presentaciones: rest.presentaciones.map((p) => ({
                  ...p,
                  descuentoBs: descuentoVigenteBs(p),
                  precioFinalBs: precioFinalPresentacionBs(p),
                  disponible: mlDisponibles >= p.cantidadMl,
                })),
              }
            : {}),
          hasStock: esMl ? rest.presentaciones.some((p) => mlDisponibles >= p.cantidadMl) : stock.some((s) => s.cantidadFisica - s.cantidadReservada > 0),
        };
      });
  return {
    ...priced,
    hasStock,
    soloEnDecants: esSoloEnDecants(variants),
    variantOptionValues: priced.variantOptionValues.filter((ov) => !valoresOcultos.has(ov.id) || valoresUsados.has(ov.id)),
    variants,
  };
}

/** Mismo criterio que `displayPrice` del frontend (apps/web/src/lib/catalog-display.ts): la variante
 * disponible más barata, o si ninguna está disponible, la más barata de todas; sin variantes, el
 * precio del producto. Tiene que coincidir exactamente para que el filtro/orden de precio del
 * catálogo público filtre por el mismo número que la tarjeta le muestra al cliente.
 *
 * El parámetro está tipado como `unknown` a propósito: `finalPriceBs` SÍ está en cada variante en
 * runtime (lo pone incondicionalmente `computeBsPrices`, ver product-price.ts), pero TS pierde ese
 * campo del tipo al pasar el resultado de `withPrice` por el `.map()` de `finalizeProduct` — un tipo
 * generado por Prisma tan grande/anidado (producto → variantes → opciones → valor → atributo) hace
 * que TS angoste el tipo ahí sin ninguna forma práctica de evitarlo (ni separando genéricos, ni
 * anotando el retorno, ni evitando la desestructuración — se probaron las tres). */
function cheapestFinalPriceBs(item: unknown): number {
  const typed = item as { finalPriceBs: number; variants: { finalPriceBs: number; estado: string; unidad?: string }[] };
  if (typed.variants.length === 0) {
    return typed.finalPriceBs;
  }
  // Un decant (ml) no es el precio del perfume: si hay frascos, el "desde" sale de ellos.
  const frascos = typed.variants.filter((v) => v.unidad !== UnidadVariante.ML);
  const variantes = frascos.length > 0 ? frascos : typed.variants;
  // PREVENTA cuenta como disponible acá (se puede reservar): solo NO_DISPONIBLE queda afuera.
  const available = variantes.filter((v) => v.estado !== "NO_DISPONIBLE");
  const pool = available.length > 0 ? available : variantes;
  return pool.reduce((min, v) => Math.min(min, v.finalPriceBs), pool[0].finalPriceBs);
}

/** Vista "Frascos" de una categoría con decants: la tarjeta muestra solo los frascos. Quita las variantes en ml (y sus valores de
 * opción) y recalcula el stock con lo que queda; la ficha del producto no pasa por acá y sigue mostrando todas las presentaciones.
 * Tipado suelto a propósito, por el mismo motivo que `cheapestFinalPriceBs`. */
function soloFrascos<T>(item: T): T {
  const typed = item as unknown as {
    hasStock: boolean;
    variants: { unidad?: string; estado: string; hasStock: boolean; options: { optionValueId: string }[] }[];
    variantOptionValues: { id: string }[];
  };
  const frascos = typed.variants.filter((v) => v.unidad !== UnidadVariante.ML);
  if (frascos.length === typed.variants.length) return item;
  const soloEnDecants = esSoloEnDecants(typed.variants);
  const usados = new Set(frascos.flatMap((v) => v.options.map((o) => o.optionValueId)));
  const deDecants = new Set(typed.variants.filter((v) => v.unidad === UnidadVariante.ML).flatMap((v) => v.options.map((o) => o.optionValueId)));
  return {
    ...item,
    variants: frascos,
    variantOptionValues: typed.variantOptionValues.filter((ov) => !deDecants.has(ov.id) || usados.has(ov.id)),
    hasStock: frascos.some((v) => v.hasStock),
    soloEnDecants,
  } as T;
}

export interface FindCatalogProductsQuery {
  categoryId?: string;
  /** Uno o varios ids separados por coma (mismo formato que `attr`). */
  brandId?: string;
  page?: string;
  pageSize?: string;
  /** Busca por nombre de producto o de marca (contiene, sin distinguir mayúsculas). */
  search?: string;
  /** Busca por código de producto (contiene, sin distinguir mayúsculas) — filtro aparte de `search`,
   * para el panel de Gestión ("ID Producto"), donde se busca por código puntual, no por nombre. */
  productCode?: string;
  /** Filtros dinámicos por atributo filtrable: { [attributeId]: "valor1,valor2" }. */
  attr?: Record<string, string>;
  /** "true": solo productos con descuento (descuento propio, o el de alguna de sus variantes con
   * precio propio — no se mira la variante "default" auto-provista, su descuento queda congelado al
   * crearse y el producto sigue siendo la fuente de verdad para catálogo simple). Una variante en
   * Preventa con descuento SÍ cuenta (aparece también en "Descuentos"); solo NO_DISPONIBLE no se
   * muestra en el carrusel (lo resuelve el frontend, ver offerVariantEntries). */
  onlyDiscounted?: string;
  /** "true": solo productos con un temporizador de "Ofertas Flash" todavía vigente
   * (ofertaFlashHasta en el futuro). A diferencia de `onlyDiscounted`, una variante en Preventa
   * NO cuenta acá (la exclusión es por variante, no por producto — ver `onlyPreventa`). */
  onlyFlash?: string;
  /** "true": solo productos con alguna variante en estado PREVENTA — excluyente con `onlyFlash` en el bloque "Descuento y Ofertas"
   * del home; con `onlyDiscounted` ya no: una preventa con descuento aparece en las dos secciones (ver EstadoVariante). */
  onlyPreventa?: string;
  /** Lista separada por coma con "descuento", "flash" y/o "preventa": el producto entra si cumple CUALQUIERA de las condiciones nombradas
   * (modo "O"). Lo usa el menú ¡¡OFERTAS!! de la web pública para ver todas las ofertas juntas; los `only*` de arriba siguen siendo "Y". */
  onlyAny?: string;
  /** "true": solo productos con stock disponible (física - reservada > 0) en alguna variante,
   * incluidas las de precio propio. Nunca informa cantidades, solo disponibilidad. */
  onlyInStock?: string;
  /** "true": página pública de decants — solo perfumes con una variante en ml con presentaciones activas. Cambia el significado de
   * `onlyInStock`, `minPriceBs`/`maxPriceBs` y `sortBy` precio: se miran las presentaciones (no los frascos). Ver `findDecants`. */
  onlyDecants?: string;
  /** "true": vista de frascos completos — salen solo los perfumes que tienen algún frasco (no los que existen solo en decants) y la
   * tarjeta no trae las variantes en ml. Sin efecto con `onlyDecants`. */
  soloFrascos?: string;
  /** Con `onlyDecants`: tamaños de presentación (ml) separados por coma; el perfume entra si tiene alguno. */
  ml?: string;
  /** Rango de precio en Bs, contra el mismo precio que se muestra en la tarjeta (ver `cheapestFinalPriceBs`). */
  minPriceBs?: string;
  maxPriceBs?: string;
  /** "actualizados" (última modificación, usado por el carrusel de ofertas del home), "nombre-asc",
   * "nombre-desc" (usado por el desplegable de orden de Gestión → Productos), "precio-asc"/
   * "precio-desc", "relevancia" (vendido en los últimos 120 días, luego visitas de 30 días, luego
   * más recientes — ver getSoldQuantitiesByProduct). Cualquier otro valor (u omitido, ej. "recientes") es el orden por
   * defecto, más reciente creado primero. */
  sortBy?: string;
}

@Injectable()
export class CatalogBrowseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoryService,
    private readonly attributes: AttributeService,
    private readonly settings: SettingsService,
    private readonly campanas: CampanaService,
  ) {}

  async findProducts(query: FindCatalogProductsQuery) {
    await expireFlashOffers(this.prisma);
    // Campañas de descuento masivo: si una ya empezó o terminó, se aplica o se restaura antes de leer precios (con tope de 30 s).
    await this.campanas.sincronizar();

    const { page, pageSize, skip, take } = getPagination({
      page: query.page ?? "1",
      pageSize: query.pageSize ?? "20",
    });

    const andConditions: Prisma.ProductWhereInput[] = [];

    if (query.categoryId) {
      // Filtrar por una categoría incluye sus subcategorías (ej: "Electrónica" trae Celulares y Laptops).
      let categoryIds = await this.categories.getDescendantIds(query.categoryId);
      // Pestaña "Frascos": las subcategorías con pestaña propia (ej. Kits) tienen la suya, no se mezclan acá.
      if (query.soloFrascos === "true" && query.onlyDecants !== "true") {
        const conPestana = await this.prisma.category.findMany({
          where: { id: { in: categoryIds }, pestanaPropia: true, NOT: { id: query.categoryId } },
          select: { id: true },
        });
        if (conPestana.length > 0) {
          const excluir = new Set((await Promise.all(conPestana.map((c) => this.categories.getDescendantIds(c.id)))).flat());
          categoryIds = categoryIds.filter((id) => !excluir.has(id));
        }
      }
      andConditions.push({ categoryId: { in: categoryIds } });
    }

    if (query.brandId) {
      // Acepta ids (uuid) y slugs de marca mezclados: la URL pública usa el slug (?marca=lattafa), pero los links viejos
      // con el uuid siguen funcionando.
      const tokens = query.brandId.split(",").map((v) => v.trim()).filter(Boolean);
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const brandIds = tokens.filter((t) => UUID.test(t));
      const slugs = tokens.filter((t) => !UUID.test(t));
      if (slugs.length > 0) {
        const rows = await this.prisma.brand.findMany({ where: { slug: { in: slugs } }, select: { id: true } });
        brandIds.push(...rows.map((r) => r.id));
      }
      andConditions.push({ brandId: { in: brandIds } });
    }

    if (query.search && query.search.trim()) {
      // Por palabra (no la frase completa contra un solo campo): así "haramain amber" encuentra el
      // producto "Amber Oud" de la marca "Al Haramain" aunque ninguna palabra sola esté completa ni
      // en el nombre ni en la marca — cada palabra exige su propio match (nombre O marca), todas las
      // palabras en AND entre sí.
      // Sin importar mayúsculas ni acentos ("cafe" encuentra "Café", "hermes" encuentra "Hermès").
      andConditions.push(...filtroProductoPorPalabras(palabrasBusqueda(query.search), { codigo: false }));
    }

    if (query.productCode && query.productCode.trim()) {
      andConditions.push({ productCode: { contains: query.productCode.trim(), mode: "insensitive" } });
    }

    if (query.attr && Object.keys(query.attr).length > 0) {
      andConditions.push(...(await this.buildAttributeFilters(query.attr)));
    }

    // Una variante en Preventa con descuento también cuenta (además de salir en su sección de Preventa).
    const condDescuento: Prisma.ProductWhereInput = {
      OR: [
        { AND: [{ discountBs: { gt: 0 } }, { variants: { some: { isDefault: true } } }] },
        { variants: { some: { isDefault: false, discountBs: { gt: 0 } } } },
      ],
    };
    // El producto entra si el temporizador está en el producto (catálogo simple) o en alguna de sus variantes con precio propio
    // (ver ofertaFlashHasta en Product y ProductVariant). Mismo criterio de exclusión por variante que el descuento (ver arriba).
    const condFlash: Prisma.ProductWhereInput = {
      OR: [
        {
          AND: [
            { ofertaFlashHasta: { gt: new Date() } },
            { variants: { some: { isDefault: true, estado: { not: "PREVENTA" } } } },
          ],
        },
        {
          variants: {
            some: { isDefault: false, ofertaFlashHasta: { gt: new Date() }, estado: { not: "PREVENTA" } },
          },
        },
      ],
    };
    const condPreventa: Prisma.ProductWhereInput = { variants: { some: { estado: "PREVENTA" } } };
    const condNoDisponible: Prisma.ProductWhereInput = { variants: { some: { estado: "NO_DISPONIBLE" } } };

    if (query.onlyDiscounted === "true") andConditions.push(condDescuento);
    if (query.onlyFlash === "true") andConditions.push(condFlash);
    if (query.onlyPreventa === "true") andConditions.push(condPreventa);

    // Modo "O": cumplir cualquiera de las condiciones de oferta nombradas.
    if (query.onlyAny) {
      const nombres = new Set(query.onlyAny.split(",").map((n) => n.trim()));
      const alguna: Prisma.ProductWhereInput[] = [];
      if (nombres.has("descuento")) alguna.push(condDescuento);
      if (nombres.has("flash")) alguna.push(condFlash);
      if (nombres.has("preventa")) alguna.push(condPreventa);
      if (nombres.has("nodisponible")) alguna.push(condNoDisponible);
      if (alguna.length > 0) andConditions.push({ OR: alguna });
    }

    if (query.onlyDecants === "true") {
      andConditions.push({ variants: { some: { unidad: UnidadVariante.ML, presentaciones: { some: { activo: true } } } } });
    }

    // Frascos: fuera los perfumes que solo se venden en decants (alguna variante en ml con presentaciones y ninguna que no sea en ml).
    if (query.soloFrascos === "true" && query.onlyDecants !== "true") {
      andConditions.push({
        NOT: {
          AND: [
            { variants: { some: { unidad: UnidadVariante.ML, presentaciones: { some: { activo: true } } } } },
            { variants: { none: { unidad: { not: UnidadVariante.ML } } } },
          ],
        },
      });
    }

    const where: Prisma.ProductWhereInput = andConditions.length > 0 ? { AND: andConditions } : {};
    const orderBy: Prisma.ProductOrderByWithRelationInput =
      query.sortBy === "actualizados"
        ? { updatedAt: "desc" }
        : query.sortBy === "nombre-asc"
          ? { name: "asc" }
          : query.sortBy === "nombre-desc"
            ? { name: "desc" }
            : { createdAt: "desc" };

    const exchangeRate = await this.settings.getExchangeRate();

    const minPriceBs = query.minPriceBs !== undefined && query.minPriceBs !== "" ? Number(query.minPriceBs) : undefined;
    const maxPriceBs = query.maxPriceBs !== undefined && query.maxPriceBs !== "" ? Number(query.maxPriceBs) : undefined;
    const isPriceSort = query.sortBy === "precio-asc" || query.sortBy === "precio-desc";
    const isRelevanciaSort = query.sortBy === "relevancia";

    const quitarDecantsSiCorresponde = <T,>(item: T): T => (query.soloFrascos === "true" ? soloFrascos(item) : item);

    if (query.onlyDecants === "true") {
      return this.findDecants(where, orderBy, query, exchangeRate, { page, pageSize, skip, take }, { minPriceBs, maxPriceBs });
    }

    if (query.onlyInStock === "true" || minPriceBs !== undefined || maxPriceBs !== undefined || isPriceSort || isRelevanciaSort) {
      // Ni "física - reservada > 0" ni el precio final (calculado en vivo a partir de la categoría y
      // el tipo de cambio, no una columna) ni el total histórico vendido (agregado aparte, ver
      // getSoldQuantitiesByProduct) se pueden expresar en un where/orderBy de Prisma — así que acá se
      // trae todo lo que matchea el resto de filtros y se filtra/ordena/pagina en memoria.
      const [all, soldByProduct] = await Promise.all([
        this.prisma.product.findMany({ where, orderBy, include: includeDetails }),
        isRelevanciaSort ? this.getSoldQuantitiesByProduct() : Promise.resolve(null),
      ]);
      // Desempate de "Relevancia": visitas de los últimos días a la ficha del producto.
      const vistasPorProducto = isRelevanciaSort ? await this.getVistasRecientesPorProducto() : null;
      let finalized = all.map((item) => finalizeProduct(item, exchangeRate)).map(quitarDecantsSiCorresponde);

      if (query.onlyInStock === "true") {
        finalized = finalized.filter((item) => item.hasStock);
      }
      if (minPriceBs !== undefined) {
        finalized = finalized.filter((item) => cheapestFinalPriceBs(item) >= minPriceBs);
      }
      if (maxPriceBs !== undefined) {
        finalized = finalized.filter((item) => cheapestFinalPriceBs(item) <= maxPriceBs);
      }
      if (isPriceSort) {
        finalized.sort((a, b) =>
          query.sortBy === "precio-asc"
            ? cheapestFinalPriceBs(a) - cheapestFinalPriceBs(b)
            : cheapestFinalPriceBs(b) - cheapestFinalPriceBs(a),
        );
      }
      if (soldByProduct) {
        // Primero lo más vendido (120 días); entre productos con las mismas ventas (típicamente 0) gana el más visitado
        // en los últimos días. Array.sort es estable: si también empatan en visitas se mantiene el orden del
        // fetch original (createdAt desc), así los más nuevos quedan primero dentro de ese empate.
        finalized.sort(
          (a, b) =>
            (soldByProduct.get(b.id) ?? 0) - (soldByProduct.get(a.id) ?? 0) ||
            (vistasPorProducto?.get(b.id) ?? 0) - (vistasPorProducto?.get(a.id) ?? 0),
        );
      }

      const pageItems = finalized.slice(skip, skip + take);
      return { items: pageItems, total: finalized.length, page, pageSize };
    }

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({ where, skip, take, orderBy, include: includeDetails }),
      this.prisma.product.count({ where }),
    ]);

    return { items: items.map((item) => quitarDecantsSiCorresponde(finalizeProduct(item, exchangeRate))), total, page, pageSize };
  }

  /**
   * Página pública de decants. Cada perfume trae `decant`: su variante en ml con las presentaciones activas (precio y si alcanzan los
   * ml). Los filtros de tamaño, disponibilidad y precio se miran contra las presentaciones, no contra los frascos; el perfume entra si
   * AL MENOS UNA presentación cumple todo a la vez, y se devuelven todas (la tarjeta muestra todas sus presentaciones).
   */
  private async findDecants(
    where: Prisma.ProductWhereInput,
    orderBy: Prisma.ProductOrderByWithRelationInput,
    query: FindCatalogProductsQuery,
    exchangeRate: number,
    paginacion: { page: number; pageSize: number; skip: number; take: number },
    precio: { minPriceBs?: number; maxPriceBs?: number },
  ) {
    const tamanos = (query.ml ?? "").split(",").map((v) => Number(v.trim())).filter((n) => Number.isInteger(n) && n > 0);
    const soloDisponibles = query.onlyInStock === "true";
    type Pres = { id: string; cantidadMl: number; precioVentaBs: unknown; precioFinalBs: number; disponible: boolean; createdAt?: Date };
    type Var = { id: string; variantCode: string; unidad: string; estado?: string; presentaciones?: Pres[] };

    const all = await this.prisma.product.findMany({ where, orderBy, include: includeDetails });
    const conDecant = all
      .map((item) => finalizeProduct(item, exchangeRate))
      .flatMap((item) => {
        const variante = (item.variants as unknown as Var[]).find(
          (v) => v.unidad === UnidadVariante.ML && v.estado !== "NO_DISPONIBLE" && (v.presentaciones?.length ?? 0) > 0,
        );
        if (!variante) return [];
        // Los decants funcionan a base de stock: solo salen las presentaciones activas (las desactivadas ya no llegan) cuyos ml
        // alcanzan con lo que hay disponible. Sin ninguna, el perfume no aparece; con la variante en "No disponible", tampoco.
        const presentaciones = variante.presentaciones!.filter((p) => p.disponible);
        if (presentaciones.length === 0) return [];
        const cumple = presentaciones.some(
          (p) =>
            (tamanos.length === 0 || tamanos.includes(p.cantidadMl)) &&
            (!soloDisponibles || p.disponible) &&
            (precio.minPriceBs === undefined || p.precioFinalBs >= precio.minPriceBs) &&
            (precio.maxPriceBs === undefined || p.precioFinalBs <= precio.maxPriceBs),
        );
        if (!cumple) return [];
        const desde = Math.min(...presentaciones.map((p) => p.precioFinalBs));
        return [{ ...item, decant: { varianteId: variante.id, variantCode: variante.variantCode, presentaciones, desdeBs: desde } }];
      });

    // «decants-nuevos»: el decant agregado más recientemente primero (la presentación más nueva de cada perfume).
    if (query.sortBy === "decants-nuevos") {
      const nuevo = (d: { presentaciones: { createdAt?: Date }[] }) => Math.max(...d.presentaciones.map((p) => p.createdAt?.getTime() ?? 0));
      conDecant.sort((a, b) => nuevo(b.decant) - nuevo(a.decant));
    }
    if (query.sortBy === "precio-asc") conDecant.sort((a, b) => a.decant.desdeBs - b.decant.desdeBs);
    if (query.sortBy === "precio-desc") conDecant.sort((a, b) => b.decant.desdeBs - a.decant.desdeBs);

    const { page, pageSize, skip, take } = paginacion;
    return { items: conDecant.slice(skip, skip + take), total: conDecant.length, page, pageSize };
  }

  /** Opciones de los filtros de la página de decants: tamaños (ml, de menor a mayor) y marcas que hay ahora, con cuántos perfumes. */
  async getDecantFiltros() {
    const productos = await this.prisma.product.findMany({
      where: { variants: { some: { unidad: UnidadVariante.ML, presentaciones: { some: { activo: true } } } } },
      select: {
        brand: { select: { id: true, name: true } },
        variants: { where: { unidad: UnidadVariante.ML }, select: { presentaciones: { where: { activo: true }, select: { cantidadMl: true } } } },
      },
    });
    const tamanos = new Map<number, number>();
    const marcas = new Map<string, { id: string; name: string; count: number }>();
    for (const p of productos) {
      const ml = new Set(p.variants.flatMap((v) => v.presentaciones.map((x) => x.cantidadMl)));
      for (const t of ml) tamanos.set(t, (tamanos.get(t) ?? 0) + 1);
      if (p.brand) {
        const actual = marcas.get(p.brand.id) ?? { id: p.brand.id, name: p.brand.name, count: 0 };
        actual.count += 1;
        marcas.set(p.brand.id, actual);
      }
    }
    return {
      total: productos.length,
      tamanos: [...tamanos.entries()].sort((a, b) => a[0] - b[0]).map(([ml, count]) => ({ ml, count })),
      marcas: [...marcas.values()].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /** Días que cuentan las ventas para "Relevancia". */
  private static readonly DIAS_VENTAS = 120;

  /** Unidades vendidas por producto en los últimos DIAS_VENTAS días ("Relevancia" del catálogo público) — solo
   * ventas COMPLETADA, nunca BORRADOR/APROBADA/ANULADA (una proforma aprobada todavía puede
   * anularse, y una completada es la única terminal que representa una venta real). Prisma no puede
   * agrupar ProformaDetalle por el productId de su variante (es un campo de ProductVariant, no de
   * ProformaDetalle) en un solo groupBy, así que se arma en dos pasos: sumar cantidad por variante,
   * y después mapear cada variante a su producto. */
  private async getSoldQuantitiesByProduct(): Promise<Map<string, number>> {
    const desde = new Date();
    desde.setDate(desde.getDate() - CatalogBrowseService.DIAS_VENTAS);
    const sumsByVariant = await this.prisma.proformaDetalle.groupBy({
      by: ["varianteId"],
      // Los decants (línea con presentacionVentaId) guardan la cantidad en ml, no en unidades: se excluyen
      // para que no inflen el conteo frente a los frascos.
      where: { presentacionVentaId: null, proforma: { tipo: "VENTA", estado: "COMPLETADA", fecha: { gte: desde } } },
      _sum: { cantidad: true },
    });
    if (sumsByVariant.length === 0) return new Map();

    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: sumsByVariant.map((s) => s.varianteId) } },
      select: { id: true, productId: true },
    });
    const productIdByVariant = new Map(variants.map((v) => [v.id, v.productId]));

    const totals = new Map<string, number>();
    for (const sum of sumsByVariant) {
      const productId = productIdByVariant.get(sum.varianteId);
      if (!productId) continue;
      const cantidad = sum._sum.cantidad ?? 0;
      totals.set(productId, (totals.get(productId) ?? 0) + cantidad);
    }
    return totals;
  }

  /** Días que cuentan las visitas para desempatar "Relevancia". */
  private static readonly DIAS_VISTAS = 30;

  /** Visitas a la ficha de cada producto en los últimos DIAS_VISTAS días. */
  private async getVistasRecientesPorProducto(): Promise<Map<string, number>> {
    const desde = new Date();
    desde.setDate(desde.getDate() - CatalogBrowseService.DIAS_VISTAS);
    const filas = await this.prisma.productoVistaDia.groupBy({
      by: ["productId"],
      where: { fecha: { gte: desde } },
      _sum: { vistas: true },
    });
    return new Map(filas.map((f) => [f.productId, f._sum.vistas ?? 0]));
  }

  /** Suma una visita al producto en el día de hoy. Los bots y rastreadores no cuentan; un producto que no existe se ignora. */
  async registrarVista(productId: string, userAgent?: string): Promise<void> {
    if (!userAgent || /bot|crawl|spider|slurp|facebookexternalhit|preview|headless|lighthouse|monitor/i.test(userAgent)) return;
    try {
      await this.prisma.$executeRaw`
        INSERT INTO producto_vistas_dia (product_id, fecha, vistas)
        VALUES (${productId}::uuid, CURRENT_DATE, 1)
        ON CONFLICT (product_id, fecha) DO UPDATE SET vistas = producto_vistas_dia.vistas + 1`;
    } catch {
      // producto inexistente (la clave foránea falla) o un fallo puntual: una visita perdida no justifica un error.
    }
  }

  /** Detalle público de un producto (página de producto del catálogo). */
  async getProduct(id: string) {
    await expireFlashOffers(this.prisma);
    const product = await this.prisma.product.findUnique({ where: { id }, include: includeDetails });
    if (!product) {
      throw new NotFoundException("Producto no encontrado.");
    }
    const exchangeRate = await this.settings.getExchangeRate();
    return finalizeProduct(product, exchangeRate);
  }

  /** Para la página pública /producto/[slug] — URL corta y legible en vez del uuid. */
  async getProductBySlug(slug: string) {
    await expireFlashOffers(this.prisma);
    const product = await this.prisma.product.findUnique({ where: { slug }, include: includeDetails });
    if (!product) {
      throw new NotFoundException("Producto no encontrado.");
    }
    const exchangeRate = await this.settings.getExchangeRate();
    return finalizeProduct(product, exchangeRate);
  }

  /**
   * Para el botón "Ver similares" de la página de producto (/comparar/[slug]): otros perfumes que
   * comparten MIN_SIMILAR_ACCORD_MATCH o más acordes con el producto dado, agrupados por cantidad de
   * coincidencias (descendente). "Acordes" es, hoy, el único atributo `allowMultiple` de la
   * categoría Perfumes — matchear por nombre (no por "cualquier atributo allowMultiple") deja clara
   * la intención: esto es específicamente sobre acordes, no un mecanismo genérico que se active solo
   * si en el futuro se agrega otro atributo de selección múltiple para otra categoría.
   */
  async getSimilarByAccords(productId: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { attributeValues: { include: { attribute: true, option: true } } },
    });
    if (!product) {
      throw new NotFoundException("Producto no encontrado.");
    }

    const accordValues = product.attributeValues.filter(
      (av): av is typeof av & { option: NonNullable<typeof av.option> } =>
        av.attribute.name === "Acordes" && av.option !== null,
    );
    const accords = accordValues.map((av) => ({ id: av.option.id, name: av.option.value, color: av.option.color }));
    const totalAccords = accords.length;

    // Con menos acordes propios que el mínimo exigido, ningún candidato podría nunca alcanzarlo (el
    // match no puede superar el tamaño del set más chico) — se responde vacío en vez de tirar error,
    // por si igual se llega acá (el front ya no muestra el botón en ese caso).
    if (totalAccords < MIN_SIMILAR_ACCORD_MATCH) {
      return { accords, totalAccords, groups: [] as { matchCount: number; items: unknown[] }[] };
    }

    const targetOptionIds = accordValues.map((av) => av.option.id);
    const targetSet = new Set(targetOptionIds);

    const candidates = await this.prisma.product.findMany({
      where: { id: { not: productId }, attributeValues: { some: { optionId: { in: targetOptionIds } } } },
      include: includeDetails,
    });

    const exchangeRate = await this.settings.getExchangeRate();
    const scored = candidates
      .map((candidate) => {
        const matchCount = new Set(
          candidate.attributeValues
            .map((av) => av.optionId)
            .filter((optionId): optionId is string => optionId !== null && targetSet.has(optionId)),
        ).size;
        return { matchCount, product: finalizeProduct(candidate, exchangeRate) };
      })
      .filter((entry) => entry.matchCount >= MIN_SIMILAR_ACCORD_MATCH)
      .sort((a, b) => b.matchCount - a.matchCount);

    const groupsByMatchCount = new Map<number, (typeof scored)[number]["product"][]>();
    for (const entry of scored) {
      const items = groupsByMatchCount.get(entry.matchCount) ?? [];
      items.push(entry.product);
      groupsByMatchCount.set(entry.matchCount, items);
    }
    const groups = [...groupsByMatchCount.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([matchCount, items]) => ({ matchCount, items }));

    return { accords, totalAccords, groups };
  }

  /**
   * Atributos filtrables disponibles para una categoría (propios + heredados), con sus opciones.
   * Los atributos con precio propio (variantMode PRICED_VARIANT) nunca se ofrecen como filtro acá,
   * aunque estén marcados isFilterable: ya tienen su propio mecanismo de selección de variante.
   */
  async getFiltersForCategory(categoryId: string) {
    const attributes = await this.attributes.listForCategory(categoryId, true);
    // listForCategory ordena alfabético (lo usa también la tabla del admin) — acá, para el filtro
    // público, se reordena aparte por `ordenFiltro` (menor primero, nombre como desempate) sin tocar
    // ese orden del admin.
    return attributes
      .filter((attribute) => attribute.isFilterable && attribute.variantMode !== AttributeVariantMode.PRICED_VARIANT)
      .sort((a, b) => a.ordenFiltro - b.ordenFiltro || a.name.localeCompare(b.name));
  }

  /**
   * Valores distintos de los atributos de una categoría (ella + subcategorías) para armar las opciones del filtro
   * (opciones de variante MULTI_VALUE y atributos de texto/número/sí-no). Antes el frontend los sacaba de una tanda
   * de 100 productos completos (~200 KB); acá solo viajan los valores distintos.
   */
  async getFilterValues(categoryId: string) {
    const categoryIds = await this.categories.getDescendantIds(categoryId);
    const product = { categoryId: { in: categoryIds } };
    const [variantOptionValues, attributeValues] = await Promise.all([
      this.prisma.productVariantOptionValue.findMany({
        where: { product },
        select: { attributeId: true, value: true },
        distinct: ["attributeId", "value"],
      }),
      this.prisma.productAttributeValue.findMany({
        where: { product, optionId: null },
        select: { attributeId: true, valueText: true, valueNumber: true, valueBoolean: true },
        distinct: ["attributeId", "valueText", "valueNumber", "valueBoolean"],
      }),
    ]);
    return { variantOptionValues, attributeValues };
  }

  /**
   * Datos agregados del sidebar de filtros de una categoría (conteos por subcategoría, por marca,
   * de ofertas/stock, y el techo del slider de precio) — SIEMPRE sobre el total real de la
   * categoría (ella + sus subcategorías), nunca sobre una sola tanda paginada de productos. Antes el
   * frontend armaba estos mismos datos a mano a partir de un solo `GET /catalog/products?pageSize=200`
   * (en la práctica recortado a 100 por `getPagination`) — con un catálogo de miles de productos esa
   * "muestra" ni siquiera alcanza a cubrir todas las marcas que existen, así que el sidebar terminaba
   * mostrando solo un puñado.
   */
  async getCategoryAggregates(categoryId: string) {
    const categoryIds = await this.categories.getDescendantIds(categoryId);
    const where: Prisma.ProductWhereInput = { categoryId: { in: categoryIds } };
    const exchangeRate = await this.settings.getExchangeRate();

    const [subcategoryGroups, brandGroups, discountCount, flashCount, preventaCount, priced] = await Promise.all([
      this.prisma.product.groupBy({ by: ["categoryId"], where, _count: { _all: true } }),
      this.prisma.product.groupBy({
        by: ["brandId"],
        where: { ...where, brandId: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.product.count({
        where: { ...where, OR: [{ discountBs: { gt: 0 } }, { variants: { some: { isDefault: false, discountBs: { gt: 0 } } } }] },
      }),
      this.prisma.product.count({
        where: {
          ...where,
          OR: [{ ofertaFlashHasta: { gt: new Date() } }, { variants: { some: { ofertaFlashHasta: { gt: new Date() } } } }],
        },
      }),
      this.prisma.product.count({ where: { ...where, variants: { some: { estado: "PREVENTA" } } } }),
      // hasStock y el precio final no son columnas (ver `findProducts`) — acá se trae solo lo mínimo
      // necesario para calcularlos, sin el include pesado de `includeDetails` (nada de atributos ni
      // opciones de variante, que acá no hacen falta).
      this.prisma.product.findMany({
        where,
        select: {
          purchasePrice: true,
          utility: true,
          discountBs: true,
          category: { select: { logisticsCost: true, shippingCost: true, securityCost: true } },
          variants: {
            select: {
              purchasePrice: true,
              utility: true,
              discountBs: true,
              estado: true,
              isDefault: true,
              unidad: true,
              stock: { select: { cantidadFisica: true, cantidadReservada: true } },
            },
          },
        },
      }),
    ]);

    const brandIds = brandGroups.map((g) => g.brandId).filter((id): id is string => id !== null);
    const brandRows =
      brandIds.length > 0 ? await this.prisma.brand.findMany({ where: { id: { in: brandIds } }, select: { id: true, name: true, slug: true } }) : [];
    const brandNameById = new Map(brandRows.map((b) => [b.id, b.name]));
    const brandSlugById = new Map(brandRows.map((b) => [b.id, b.slug]));

    let inStockCount = 0;
    let maxPriceBs = 0;
    let minPriceBs = Infinity;
    for (const product of priced) {
      const hasStock = product.variants.some((v) => v.stock.some((s) => s.cantidadFisica - s.cantidadReservada > 0));
      if (hasStock) inStockCount++;

      // Mismo criterio que `cheapestFinalPriceBs`/`displayPrice` (frontend): la variante disponible
      // más barata, o la más barata de todas si ninguna está disponible; sin variantes, el precio del
      // producto. El techo del slider es el máximo de ESE precio entre todos los productos.
      // La variante "por defecto" solo guarda los valores base del producto (no es una opción de compra) y los decants (ml) no son
      // el precio del perfume: cuentan las variantes reales en frasco/pieza.
      const reales = product.variants.filter((v) => !v.isDefault && v.unidad !== "ML");
      const candidates =
        reales.length > 0
          ? (() => {
              const available = reales.filter((v) => v.estado !== "NO_DISPONIBLE");
              return available.length > 0 ? available : reales;
            })()
          : [product];
      const cheapest = Math.min(
        ...candidates.map((c) => {
          const priceUsd = computeCatalogPrice(c.purchasePrice, c.utility, product.category);
          return computeFinalBs(priceUsd, c.discountBs, exchangeRate);
        }),
      );
      if (cheapest > maxPriceBs) maxPriceBs = cheapest;
      if (cheapest > 0 && cheapest < minPriceBs) minPriceBs = cheapest;
    }

    return {
      subcategoryCounts: Object.fromEntries(subcategoryGroups.map((g) => [g.categoryId, g._count._all])),
      brands: brandGroups
        .filter((g): g is typeof g & { brandId: string } => g.brandId !== null)
        .map((g) => ({ id: g.brandId, name: brandNameById.get(g.brandId) ?? "?", slug: brandSlugById.get(g.brandId) ?? "", count: g._count._all }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      discountCount,
      flashCount,
      preventaCount,
      inStockCount,
      // Slider de precio: del precio más bajo al más alto de la categoría (redondeados a la decena). Si todos los productos cuestan
      // lo mismo no hay nada que filtrar: 0/0 y la web no muestra el slider.
      ...(() => {
        const hayRango = Number.isFinite(minPriceBs) && maxPriceBs > 0 && Math.round(minPriceBs) !== Math.round(maxPriceBs);
        if (!hayRango) return { minPriceBs: 0, maxPriceBs: 0 };
        const techo = Math.max(10, Math.ceil(maxPriceBs / 10) * 10);
        return { minPriceBs: Math.max(0, Math.min(Math.floor(minPriceBs / 10) * 10, techo - 10)), maxPriceBs: techo };
      })(),
    };
  }

  /**
   * Cantidad de perfumes por acorde (todos, no solo los destacados), para la página "Encuentra tu aroma": cada acorde se cuenta
   * sumándolo a los ya elegidos (los acordes se combinan con AND) y a los demás filtros (`attr`, sin
   * acordes). Un acorde con 0 es una combinación sin resultados. `attr` trae el mismo formato que
   * /catalog/products, incluida la selección de acordes en su propio atributo.
   */
  async getAcordeCounts(categoryId: string, attrQuery: Record<string, string> = {}) {
    const attributes = await this.getFiltersForCategory(categoryId);
    const acordes = attributes.find((a) => a.allowMultiple && a.type === AttributeType.SELECT);
    if (!acordes) return {};
    const categoryIds = await this.categories.getDescendantIds(categoryId);
    const { [acordes.id]: selectedRaw, ...others } = attrQuery;
    const selected = (selectedRaw ?? "").split(",").map((v) => v.trim()).filter(Boolean).slice(0, MAX_ALLOW_MULTIPLE_FILTER_VALUES);
    const otherFilters = Object.keys(others).length > 0 ? await this.buildAttributeFilters(others) : [];

    // Perfumes que cumplen los demás filtros y los acordes ya elegidos; de ahí, cuántos tienen además cada acorde.
    const matching = await this.prisma.product.findMany({
      where: {
        AND: [
          { categoryId: { in: categoryIds } },
          ...otherFilters,
          ...selected.map((id) => ({ attributeValues: { some: { attributeId: acordes.id, optionId: id } } })),
        ],
      },
      select: { id: true },
    });
    const grouped =
      matching.length === 0
        ? []
        : await this.prisma.productAttributeValue.groupBy({
            by: ["optionId"],
            where: { attributeId: acordes.id, productId: { in: matching.map((p) => p.id) } },
            _count: { _all: true },
          });
    const byOption = new Map(grouped.map((g) => [g.optionId, g._count._all]));
    // Un acorde ya elegido cuenta el total (agregarlo otra vez no cambia nada); los demás, los perfumes que también lo tienen.
    return Object.fromEntries(
      acordes.options.map((o) => [o.id, selected.includes(o.id) ? matching.length : (byOption.get(o.id) ?? 0)]),
    );
  }

  private async buildAttributeFilters(attrQuery: Record<string, string>): Promise<Prisma.ProductWhereInput[]> {
    const attributeIds = Object.keys(attrQuery);
    const definitions = await this.prisma.attribute.findMany({
      where: { id: { in: attributeIds } },
      include: { options: true },
    });
    const byId = new Map(definitions.map((definition) => [definition.id, definition]));

    return attributeIds.map((attributeId) => {
      const definition = byId.get(attributeId);
      if (!definition) {
        throw new BadRequestException(`Atributo inexistente: ${attributeId}`);
      }
      if (!definition.isFilterable) {
        throw new BadRequestException(`El atributo '${definition.name}' no es filtrable.`);
      }

      const rawValues = attrQuery[attributeId]
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean);
      if (rawValues.length === 0) {
        throw new BadRequestException(`Valor vacío para el filtro de atributo '${definition.name}'.`);
      }

      if (definition.variantMode !== AttributeVariantMode.NONE) {
        // MULTI_VALUE / PRICED_VARIANT: los valores son propios de cada producto (no hay
        // AttributeOption compartida), así que se filtra por el texto del valor.
        return { variantOptionValues: { some: { attributeId, value: { in: rawValues } } } };
      }

      if (definition.type === AttributeType.SELECT) {
        const validOptionIds = new Set(definition.options.map((option) => option.id));
        const invalid = rawValues.filter((value) => !validOptionIds.has(value));
        if (invalid.length > 0) {
          throw new BadRequestException(`optionId inválido para '${definition.name}': ${invalid.join(", ")}`);
        }

        if (definition.allowMultiple) {
          // Ej. Acordes: acá el producto tiene que tener TODOS los valores marcados, no alcanza con
          // uno solo — por eso es un AND de un "some" por valor, en vez de un solo optionId: { in }
          // (que sería "cualquiera de estos").
          if (rawValues.length > MAX_ALLOW_MULTIPLE_FILTER_VALUES) {
            throw new BadRequestException(
              `El filtro '${definition.name}' admite como máximo ${MAX_ALLOW_MULTIPLE_FILTER_VALUES} valores seleccionados a la vez.`,
            );
          }
          return { AND: rawValues.map((value) => ({ attributeValues: { some: { attributeId, optionId: value } } })) };
        }

        return { attributeValues: { some: { attributeId, optionId: { in: rawValues } } } };
      }

      if (definition.type === AttributeType.TEXT) {
        return { attributeValues: { some: { attributeId, valueText: { in: rawValues } } } };
      }

      if (definition.type === AttributeType.BOOLEAN) {
        return { attributeValues: { some: { attributeId, valueBoolean: rawValues[0] === "true" } } };
      }

      // AttributeType.NUMBER
      const numbers = rawValues.map(Number);
      if (numbers.some((value) => Number.isNaN(value))) {
        throw new BadRequestException(`Valor numérico inválido para '${definition.name}'.`);
      }
      return { attributeValues: { some: { attributeId, valueNumber: { in: numbers } } } };
    });
  }
}
