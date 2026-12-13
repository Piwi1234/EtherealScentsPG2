import { Controller, Get, Param, ParseUUIDPipe, Query, UseInterceptors } from "@nestjs/common";
import { PublicCacheInterceptor } from "../../common/public-cache.interceptor";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "../../modules/auth/decorators/public.decorator";
import { CatalogBrowseService } from "./browse.service";

/** Catálogo público (storefront): solo lectura, sin autenticación. */
@Public()
@UseInterceptors(PublicCacheInterceptor)
@ApiTags("catalog")
@Controller("catalog")
export class CatalogBrowseController {
  constructor(private readonly browse: CatalogBrowseService) {}

  /**
   * Listado de productos con filtros dinámicos.
   * Filtros de atributo: `?attr[<attributeId>]=valor1,valor2` (OR entre valores del mismo
   * atributo, AND entre atributos distintos). Para 'select' el valor es el id de la opción.
   */
  @Get("products")
  findProducts(
    @Query("categoryId") categoryId?: string,
    @Query("brandId") brandId?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
    @Query("search") search?: string,
    @Query("productCode") productCode?: string,
    @Query("attr") attr?: Record<string, string>,
    @Query("onlyDiscounted") onlyDiscounted?: string,
    @Query("onlyFlash") onlyFlash?: string,
    @Query("onlyPreventa") onlyPreventa?: string,
    @Query("onlyAny") onlyAny?: string,
    @Query("onlyInStock") onlyInStock?: string,
    @Query("onlyDecants") onlyDecants?: string,
    @Query("soloFrascos") soloFrascos?: string,
    @Query("ml") ml?: string,
    @Query("minPriceBs") minPriceBs?: string,
    @Query("maxPriceBs") maxPriceBs?: string,
    @Query("sortBy") sortBy?: string,
  ) {
    return this.browse.findProducts({
      categoryId,
      brandId,
      page,
      pageSize,
      search,
      productCode,
      attr,
      onlyDiscounted,
      onlyFlash,
      onlyPreventa,
      onlyAny,
      onlyInStock,
      onlyDecants,
      soloFrascos,
      ml,
      minPriceBs,
      maxPriceBs,
      sortBy,
    });
  }

  /** Tamaños (ml) y marcas disponibles para los filtros de la página pública de decants. */
  @Get("decants/filtros")
  getDecantFiltros() {
    return this.browse.getDecantFiltros();
  }

  @Get("categories/:categoryId/filters")
  getFilters(@Param("categoryId", ParseUUIDPipe) categoryId: string) {
    return this.browse.getFiltersForCategory(categoryId);
  }

  /** Cantidad de perfumes por acorde destacado dada la selección actual — ver getAcordeCounts. */
  @Get("categories/:categoryId/acorde-counts")
  getAcordeCounts(@Param("categoryId", ParseUUIDPipe) categoryId: string, @Query("attr") attr?: Record<string, string>) {
    return this.browse.getAcordeCounts(categoryId, attr ?? {});
  }

  /** Valores distintos de los atributos de la categoría, para las opciones del filtro (ver getFilterValues). */
  @Get("categories/:categoryId/filter-values")
  getFilterValues(@Param("categoryId", ParseUUIDPipe) categoryId: string) {
    return this.browse.getFilterValues(categoryId);
  }

  @Get("categories/:categoryId/aggregates")
  getAggregates(@Param("categoryId", ParseUUIDPipe) categoryId: string) {
    return this.browse.getCategoryAggregates(categoryId);
  }

  @Get("products/:id")
  getProduct(@Param("id", ParseUUIDPipe) id: string) {
    return this.browse.getProduct(id);
  }

  /** Perfumes que comparten 2+ acordes con este producto, agrupados por cantidad de coincidencias —
   * ver el botón "Ver similares" en /producto/[slug] y la página /comparar/[slug]. */
  @Get("products/:id/similares")
  getSimilarByAccords(@Param("id", ParseUUIDPipe) id: string) {
    return this.browse.getSimilarByAccords(id);
  }

  // No colisiona con ":id" (un solo segmento) — usado por /producto/[slug] público.
  @Get("products/slug/:slug")
  getProductBySlug(@Param("slug") slug: string) {
    return this.browse.getProductBySlug(slug);
  }
}
