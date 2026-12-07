import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@app/database";
import { getPagination } from "@app/shared";
import { PrismaService } from "../../common/prisma.service";
import { normalizarBusqueda } from "../../common/busqueda";
import { rethrowPrismaError } from "../../common/prisma-errors";
import { CreateProveedorDto } from "./dto/create-proveedor.dto";
import { UpdateProveedorDto } from "./dto/update-proveedor.dto";

const include = { paisProcedencia: true } as const;

/** Siempre alfabético (sin distinguir mayúsculas ni tildes, como la búsqueda); empates por nombre y id para que la paginación sea estable. */
const ORDEN_ALFABETICO = [{ nombreSearch: "asc" as const }, { nombre: "asc" as const }, { id: "asc" as const }];

@Injectable()
export class ProveedoresService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertPaisProcedenciaExists(id: string) {
    const pais = await this.prisma.paisProcedencia.findUnique({ where: { id } });
    if (!pais) throw new BadRequestException(`paisProcedenciaId inválido: ${id}`);
  }

  async findAll(query: { page?: string; pageSize?: string; activo?: string; search?: string }) {
    const { page, pageSize, skip, take } = getPagination({
      page: query.page ?? "1",
      pageSize: query.pageSize ?? "20",
    });

    const where: Prisma.ProveedorWhereInput = {
      activo: query.activo !== undefined ? query.activo === "true" : undefined,
      nombreSearch: query.search?.trim() ? { contains: normalizarBusqueda(query.search.trim()) } : undefined,
    };

    const [items, total] = await Promise.all([
      this.prisma.proveedor.findMany({ where, skip, take, orderBy: ORDEN_ALFABETICO, include }),
      this.prisma.proveedor.count({ where }),
    ]);

    return { items, total, page, pageSize };
  }

  async findOne(id: string) {
    const proveedor = await this.prisma.proveedor.findUnique({ where: { id }, include });
    if (!proveedor) {
      throw new NotFoundException("Proveedor no encontrado.");
    }
    return proveedor;
  }

  async create(dto: CreateProveedorDto) {
    await this.assertPaisProcedenciaExists(dto.paisProcedenciaId);
    try {
      return await this.prisma.proveedor.create({ data: dto, include });
    } catch (error) {
      rethrowPrismaError(error, "Proveedor");
    }
  }

  async update(id: string, dto: UpdateProveedorDto) {
    await this.findOne(id);
    if (dto.paisProcedenciaId) await this.assertPaisProcedenciaExists(dto.paisProcedenciaId);
    try {
      return await this.prisma.proveedor.update({ where: { id }, data: dto, include });
    } catch (error) {
      rethrowPrismaError(error, "Proveedor");
    }
  }

  /** Soft delete: marca activo = false. */
  async remove(id: string) {
    await this.findOne(id);
    try {
      return await this.prisma.proveedor.update({ where: { id }, data: { activo: false }, include });
    } catch (error) {
      rethrowPrismaError(error, "Proveedor");
    }
  }
}
