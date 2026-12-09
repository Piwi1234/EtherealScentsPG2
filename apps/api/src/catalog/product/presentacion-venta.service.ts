import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { UnidadVariante } from "@app/database";
import { PrismaService } from "../../common/prisma.service";
import { rethrowPrismaError } from "../../common/prisma-errors";
import { conCostoEmpaque, empaqueEstandar, empaqueSelect } from "./empaque-decant";
import { CreatePresentacionVentaDto, UpdatePresentacionVentaDto } from "./dto/presentacion-venta.dto";

/**
 * Subvariantes con precio propio de una ProductVariant con unidad = ML (ver doc-comment de
 * PresentacionVenta en schema.prisma). CRUD simple sin delete duro — igual criterio que
 * TipoMovimientoService del módulo Contabilidad: naturaleza/cantidadMl inmutables, solo precio/activo
 * se editan.
 */
@Injectable()
export class PresentacionVentaService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertVarianteFraccionable(varianteId: string) {
    const variante = await this.prisma.productVariant.findUnique({ where: { id: varianteId } });
    if (!variante) {
      throw new NotFoundException("Variante no encontrada.");
    }
    if (variante.unidad !== UnidadVariante.ML) {
      throw new BadRequestException("Esta variante no es de unidad ML — no admite presentaciones de venta.");
    }
    return variante;
  }

  /** El empaque tiene que ser del mismo tamaño (ml) que la presentación y estar activo. */
  private async assertEmpaqueDeTamano(empaqueId: string, cantidadMl: number) {
    const empaque = await this.prisma.empaqueDecant.findUnique({ where: { id: empaqueId } });
    if (!empaque || empaque.cantidadMl !== cantidadMl) throw new BadRequestException(`El empaque no existe o no es de ${cantidadMl} ml.`);
    if (!empaque.activo) throw new BadRequestException("Ese empaque está desactivado.");
  }

  /** El descuento no puede superar el precio; sin descuento no tiene sentido un temporizador. */
  private validarDescuento(precioVentaBs: number, descuentoBs: number | undefined, ofertaFlashHasta: string | null | undefined) {
    if ((descuentoBs ?? 0) > precioVentaBs) {
      throw new BadRequestException("El descuento no puede ser mayor que el precio de la presentación.");
    }
    if (ofertaFlashHasta && !(descuentoBs && descuentoBs > 0)) {
      throw new BadRequestException("El temporizador necesita un descuento mayor a 0.");
    }
  }

  async findAll(varianteId: string) {
    await this.assertVarianteFraccionable(varianteId);
    const filas = await this.prisma.presentacionVenta.findMany({ where: { varianteId }, orderBy: { cantidadMl: "asc" }, include: { empaque: empaqueSelect } });
    return filas.map(conCostoEmpaque);
  }

  async create(varianteId: string, dto: CreatePresentacionVentaDto) {
    await this.assertVarianteFraccionable(varianteId);
    try {
      // Sin empaque elegido, el estándar de ese tamaño.
      const empaqueId = dto.empaqueId ?? (await empaqueEstandar(this.prisma, dto.cantidadMl)).id;
      if (dto.empaqueId) await this.assertEmpaqueDeTamano(dto.empaqueId, dto.cantidadMl);
      this.validarDescuento(dto.precioVentaBs, dto.descuentoBs, dto.ofertaFlashHasta);
      const creada = await this.prisma.presentacionVenta.create({
        data: {
          varianteId,
          cantidadMl: dto.cantidadMl,
          precioVentaBs: dto.precioVentaBs,
          descuentoBs: dto.descuentoBs ?? 0,
          ofertaFlashHasta: dto.ofertaFlashHasta ? new Date(dto.ofertaFlashHasta) : null,
          empaqueId,
        },
        include: { empaque: empaqueSelect },
      });
      return conCostoEmpaque(creada);
    } catch (error) {
      rethrowPrismaError(error, "Presentación de venta");
    }
  }

  async update(id: string, dto: UpdatePresentacionVentaDto) {
    const existing = await this.prisma.presentacionVenta.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException("Presentación no encontrada.");
    }
    try {
      if (dto.empaqueId) await this.assertEmpaqueDeTamano(dto.empaqueId, existing.cantidadMl);
      // Valores resultantes (lo que llega pisa lo guardado): se valida la combinación final, no solo lo enviado.
      const precio = dto.precioVentaBs ?? Number(existing.precioVentaBs);
      const descuento = dto.descuentoBs ?? Number(existing.descuentoBs);
      const flash = dto.ofertaFlashHasta === undefined ? existing.ofertaFlashHasta?.toISOString() : dto.ofertaFlashHasta;
      this.validarDescuento(precio, descuento, flash);
      const actualizada = await this.prisma.presentacionVenta.update({
        where: { id },
        data: {
          precioVentaBs: dto.precioVentaBs,
          descuentoBs: dto.descuentoBs,
          // Sin descuento, el temporizador no tiene sentido: se limpia.
          ofertaFlashHasta: descuento > 0 ? (dto.ofertaFlashHasta === undefined ? undefined : dto.ofertaFlashHasta ? new Date(dto.ofertaFlashHasta) : null) : null,
          empaqueId: dto.empaqueId,
          activo: dto.activo,
        },
        include: { empaque: empaqueSelect },
      });
      return conCostoEmpaque(actualizada);
    } catch (error) {
      rethrowPrismaError(error, "Presentación de venta");
    }
  }
}
