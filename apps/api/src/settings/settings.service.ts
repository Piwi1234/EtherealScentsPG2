import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service";
import { CarouselImageService } from "../catalog/carousel-image/carousel-image.service";
import { deleteFromR2 } from "../common/r2-storage";

const SETTINGS_ID = "default";

/** Un nombre por teléfono (vacío si no se cargó): así el front siempre recibe arrays del mismo largo. */
function alinearNombres(telefonos: string[], nombres: string[]): string[] {
  return telefonos.map((_, i) => nombres[i] ?? "");
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly carouselImages: CarouselImageService,
  ) {}

  async getExchangeRate(): Promise<number> {
    const setting = await this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID } });
    return setting ? Number(setting.exchangeRate) : 0;
  }

  async setExchangeRate(rate: number): Promise<number> {
    const setting = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update: { exchangeRate: rate },
      create: { id: SETTINGS_ID, exchangeRate: rate },
    });
    return Number(setting.exchangeRate);
  }

  /** Público (sin auth) — los carruseles del hero del home, del hero de /marcas, del banner de
   * ofertas del home y del banner de "Colección de la semana" (con su `url` de redirección si
   * tiene), la marca elegida para ese bloque, y las imágenes de "Propuesta de valor"/"Sobre
   * nosotros" del home. */
  async getLandingImages() {
    const [setting, heroImages, marcasHeroImages, offersBannerImages, weeklyCollectionBannerImages] = await Promise.all([
      this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID }, include: { weeklyCollectionBrand: true } }),
      this.carouselImages.list(null, "FEATURE"),
      this.carouselImages.list(null, "MARCAS_HERO"),
      this.carouselImages.list(null, "OFFERS_BANNER"),
      this.carouselImages.list(null, "WEEKLY_COLLECTION_BANNER"),
    ]);
    return {
      heroImages,
      marcasHeroImages,
      offersBannerImages,
      weeklyCollectionBannerImages,
      weeklyCollectionBrand: setting?.weeklyCollectionBrand ?? null,
      valueImageUrl: setting?.valueImageUrl ?? null,
      aboutImageUrl: setting?.aboutImageUrl ?? null,
    };
  }

  /** Público (sin auth) — el footer del sitio público lo usa para pintar el bloque "Contacto".
   * telefonos son números individuales — cada uno se muestra con el logo de whatsappLogoUrl al
   * lado, como link a wa.me. */
  async getContactoInfo() {
    const setting = await this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID } });
    return {
      telefonos: setting?.telefonos ?? [],
      telefonoNombres: alinearNombres(setting?.telefonos ?? [], setting?.telefonoNombres ?? []),
      whatsappLogoUrl: setting?.whatsappLogoUrl ?? null,
      email: setting?.email ?? null,
      ciudad: setting?.ciudad ?? null,
      canalOfertasUrl: setting?.canalOfertasUrl ?? null,
    };
  }

  async setContactoInfo(data: { telefonos?: string[]; telefonoNombres?: string[]; email?: string; ciudad?: string; canalOfertasUrl?: string }) {
    const update: typeof data = { ...data };
    if (data.telefonos) {
      // Defensa extra además de la del DTO: recorta espacios y descarta números vacíos (con su
      // nombre, que viaja en la misma posición) antes de guardar.
      const nombres = data.telefonoNombres ?? [];
      const pares = data.telefonos
        .map((t, i) => ({ tel: t.trim(), nombre: (nombres[i] ?? "").trim() }))
        .filter((p) => p.tel);
      update.telefonos = pares.map((p) => p.tel);
      update.telefonoNombres = pares.map((p) => p.nombre);
    }
    const setting = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update,
      create: { id: SETTINGS_ID, ...update },
    });
    return {
      telefonos: setting.telefonos,
      telefonoNombres: alinearNombres(setting.telefonos, setting.telefonoNombres),
      whatsappLogoUrl: setting.whatsappLogoUrl,
      email: setting.email,
      ciudad: setting.ciudad,
      canalOfertasUrl: setting.canalOfertasUrl,
    };
  }

  setWhatsappLogo(file: Express.Multer.File) {
    return this.setLandingImage("whatsappLogoUrl", file);
  }

  // Sin tocar los números a propósito: si el admin saca el logo, el footer simplemente deja de
  // mostrarlo junto a cada número (sin romper los links a wa.me, que no dependen de esto).
  async removeWhatsappLogo() {
    const existing = await this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID } });
    const updated = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update: { whatsappLogoUrl: null },
      create: { id: SETTINGS_ID },
    });
    if (existing?.whatsappLogoUrl) {
      await deleteFromR2(existing.whatsappLogoUrl).catch(() => {});
    }
    return { whatsappLogoUrl: updated.whatsappLogoUrl };
  }

  /** Marca elegida para el bloque "Colección de la semana" del home — se edita desde Marcas del
   * panel de gestión, aunque el valor vive en SystemSetting (singleton) como el resto de la config
   * global. Null = el bloque no se muestra. */
  async getWeeklyCollectionBrandId(): Promise<string | null> {
    const setting = await this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID } });
    return setting?.weeklyCollectionBrandId ?? null;
  }

  async setWeeklyCollectionBrand(brandId: string | null) {
    if (brandId) {
      const brand = await this.prisma.brand.findUnique({ where: { id: brandId } });
      if (!brand) {
        throw new NotFoundException("Marca no encontrada.");
      }
    }
    const setting = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update: { weeklyCollectionBrandId: brandId },
      create: { id: SETTINGS_ID, weeklyCollectionBrandId: brandId },
    });
    return { brandId: setting.weeklyCollectionBrandId };
  }

  /** El carrusel del Hero (categoryId null en CarouselImage) — igual mecanismo que el de una
   * categoría raíz, ver CategoryService.addCarouselImage/removeCarouselImage/moveCarouselImage. */
  listHeroCarouselImages() {
    return this.carouselImages.list(null, "FEATURE");
  }

  addHeroCarouselImage(file: Express.Multer.File) {
    return this.carouselImages.add(null, "FEATURE", file);
  }

  removeHeroCarouselImage(imageId: string) {
    return this.carouselImages.remove(imageId);
  }

  moveHeroCarouselImage(imageId: string, direction: "up" | "down") {
    return this.carouselImages.move(imageId, direction);
  }

  setHeroCarouselImageUrl(imageId: string, url: string | null) {
    return this.carouselImages.setUrl(imageId, url);
  }

  setHeroCarouselImageMobile(imageId: string, file: Express.Multer.File) {
    return this.carouselImages.setMobileImage(imageId, file);
  }

  removeHeroCarouselImageMobile(imageId: string) {
    return this.carouselImages.removeMobileImage(imageId);
  }

  /** El carrusel del hero de /marcas (categoryId null, kind MARCAS_HERO) — independiente del Hero
   * principal del home, mismo mecanismo. */
  listMarcasHeroCarouselImages() {
    return this.carouselImages.list(null, "MARCAS_HERO");
  }

  addMarcasHeroCarouselImage(file: Express.Multer.File) {
    return this.carouselImages.add(null, "MARCAS_HERO", file);
  }

  removeMarcasHeroCarouselImage(imageId: string) {
    return this.carouselImages.remove(imageId);
  }

  moveMarcasHeroCarouselImage(imageId: string, direction: "up" | "down") {
    return this.carouselImages.move(imageId, direction);
  }

  setMarcasHeroCarouselImageUrl(imageId: string, url: string | null) {
    return this.carouselImages.setUrl(imageId, url);
  }

  /** El carrusel del banner de ofertas del home (categoryId null, kind OFFERS_BANNER) — ocupa el
   * 5to lugar de la fila de "Descuento y Ofertas", mismo tamaño que una tarjeta de producto. */
  listOffersBannerCarouselImages() {
    return this.carouselImages.list(null, "OFFERS_BANNER");
  }

  addOffersBannerCarouselImage(file: Express.Multer.File) {
    return this.carouselImages.add(null, "OFFERS_BANNER", file);
  }

  removeOffersBannerCarouselImage(imageId: string) {
    return this.carouselImages.remove(imageId);
  }

  moveOffersBannerCarouselImage(imageId: string, direction: "up" | "down") {
    return this.carouselImages.move(imageId, direction);
  }

  setOffersBannerCarouselImageUrl(imageId: string, url: string | null) {
    return this.carouselImages.setUrl(imageId, url);
  }

  /** El carrusel del banner de "Colección de la semana" del home (categoryId null, kind
   * WEEKLY_COLLECTION_BANNER) — mismo tamaño que una tarjeta de producto, independiente de los demás. */
  listWeeklyCollectionBannerCarouselImages() {
    return this.carouselImages.list(null, "WEEKLY_COLLECTION_BANNER");
  }

  addWeeklyCollectionBannerCarouselImage(file: Express.Multer.File) {
    return this.carouselImages.add(null, "WEEKLY_COLLECTION_BANNER", file);
  }

  removeWeeklyCollectionBannerCarouselImage(imageId: string) {
    return this.carouselImages.remove(imageId);
  }

  moveWeeklyCollectionBannerCarouselImage(imageId: string, direction: "up" | "down") {
    return this.carouselImages.move(imageId, direction);
  }

  setWeeklyCollectionBannerCarouselImageUrl(imageId: string, url: string | null) {
    return this.carouselImages.setUrl(imageId, url);
  }

  setWeeklyCollectionBannerCarouselImageMobile(imageId: string, file: Express.Multer.File) {
    return this.carouselImages.setMobileImage(imageId, file);
  }

  removeWeeklyCollectionBannerCarouselImageMobile(imageId: string) {
    return this.carouselImages.removeMobileImage(imageId);
  }

  /** Público (sin auth) — el modal promocional del sitio público lo consulta al montar. enabled en
   * false o sin imagen cargada = el front no muestra nada. */
  async getPromoModal() {
    const setting = await this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID } });
    return {
      enabled: setting?.promoModalEnabled ?? false,
      imageUrl: setting?.promoModalImageUrl ?? null,
      url: setting?.promoModalUrl ?? null,
    };
  }

  async setPromoModalEnabled(enabled: boolean) {
    const setting = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update: { promoModalEnabled: enabled },
      create: { id: SETTINGS_ID, promoModalEnabled: enabled },
    });
    return { enabled: setting.promoModalEnabled };
  }

  async setPromoModalUrl(url: string | null) {
    const setting = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update: { promoModalUrl: url },
      create: { id: SETTINGS_ID, promoModalUrl: url },
    });
    return { url: setting.promoModalUrl };
  }

  async setPromoModalImage(file: Express.Multer.File) {
    return this.setLandingImage("promoModalImageUrl", file);
  }

  // Sin apagar promoModalEnabled a propósito: si el admin saca la imagen pero se olvida de
  // desactivar el modal, getPromoModal ya devuelve imageUrl null y el front no muestra nada —
  // alcanza con esa condición en vez de forzar un estado acoplado.
  async removePromoModalImage() {
    const existing = await this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID } });
    const updated = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update: { promoModalImageUrl: null },
      create: { id: SETTINGS_ID },
    });
    if (existing?.promoModalImageUrl) {
      await deleteFromR2(existing.promoModalImageUrl).catch(() => {});
    }
    return { imageUrl: updated.promoModalImageUrl };
  }

  private async setLandingImage(field: "valueImageUrl" | "aboutImageUrl" | "promoModalImageUrl" | "whatsappLogoUrl", file: Express.Multer.File) {
    const existing = await this.prisma.systemSetting.findUnique({ where: { id: SETTINGS_ID } });
    // file.filename ya es la URL pública completa de R2 (ver WebpUploadInterceptor).
    const url = file.filename;

    const updated = await this.prisma.systemSetting.upsert({
      where: { id: SETTINGS_ID },
      update: { [field]: url },
      create: { id: SETTINGS_ID, [field]: url },
    });

    // Best-effort: borra la imagen anterior para no acumular huérfanos en R2.
    const previousUrl = existing?.[field];
    if (previousUrl) {
      await deleteFromR2(previousUrl).catch(() => {});
    }

    return updated;
  }

  setValueImage(file: Express.Multer.File) {
    return this.setLandingImage("valueImageUrl", file);
  }

  setAboutImage(file: Express.Multer.File) {
    return this.setLandingImage("aboutImageUrl", file);
  }
}
