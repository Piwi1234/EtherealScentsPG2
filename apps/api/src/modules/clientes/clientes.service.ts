import { Injectable, NotFoundException } from "@nestjs/common";
import { OrigenCliente, Prisma, TipoCliente } from "@app/database";
import { getPagination } from "@app/shared";
import { PrismaService } from "../../common/prisma.service";
import { normalizarBusqueda } from "../../common/busqueda";
import { rethrowPrismaError } from "../../common/prisma-errors";
import { normalizarNombreCliente, validarClienteNoDuplicado } from "../../common/cliente-duplicate-check";
import { CreateClienteDto } from "./dto/create-cliente.dto";
import { UpdateClienteDto } from "./dto/update-cliente.dto";
import { QueryClienteDto } from "./dto/query-cliente.dto";
import { QueryPagosClienteDto } from "./dto/query-pagos-cliente.dto";

/** Siempre alfabético (sin distinguir mayúsculas ni tildes, como la búsqueda); empates por nombre y id para que la paginación sea estable. */
const ORDEN_ALFABETICO = [{ nombreSearch: "asc" as const }, { nombre: "asc" as const }, { id: "asc" as const }];

@Injectable()
export class ClientesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(query: QueryClienteDto) {
    const { page, pageSize, skip, take } = getPagination({
      page: String(query.page ?? 1),
      pageSize: String(query.limit ?? 20),
    });

    const where: Prisma.ClienteWhereInput = {
      activo: query.activo,
      ...(query.search
        ? {
            OR: [
              { nombreSearch: { contains: normalizarBusqueda(query.search.trim()) } },
              { email: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.cliente.findMany({ where, skip, take, orderBy: ORDEN_ALFABETICO, include: { ciudadRef: true } }),
      this.prisma.cliente.count({ where }),
    ]);

    return { items, total, page, pageSize };
  }

  async findOne(id: string) {
    const cliente = await this.prisma.cliente.findUnique({ where: { id }, include: { ciudadRef: true } });
    if (!cliente) {
      throw new NotFoundException("Cliente no encontrado.");
    }
    return cliente;
  }

  /** Todo movimiento de cartera (adelanto al aprobar, cobro de Cuenta por Cobrar, y su reverso si se
   * anuló una venta aprobada) ligado a alguna proforma de VENTA de este cliente — ver proformaId en
   * MovimientoCartera. Abarca varias carteras a la vez (el cliente pudo haber pagado en cualquiera),
   * por eso no hay un "Total" acumulado como en el libro de caja de una única cartera. */
  async findPagos(clienteId: string, query: QueryPagosClienteDto) {
    await this.findOne(clienteId);

    const { page, pageSize, skip, take } = getPagination({
      page: String(query.page ?? 1),
      pageSize: String(query.limit ?? 20),
    });

    const where: Prisma.MovimientoCarteraWhereInput = { proforma: { clienteId } };

    const [items, total] = await Promise.all([
      this.prisma.movimientoCartera.findMany({
        where,
        skip,
        take,
        orderBy: { fecha: "desc" },
        include: {
          cartera: { select: { id: true, nombre: true, moneda: true } },
          proforma: { select: { id: true, codigo: true } },
        },
      }),
      this.prisma.movimientoCartera.count({ where }),
    ]);

    return { items, total, page, pageSize };
  }

  async create(dto: CreateClienteDto, creadoPorId: string) {
    await validarClienteNoDuplicado(this.prisma, { email: dto.email });
    try {
      return await this.prisma.cliente.create({
        data: {
          tipo: dto.tipo ?? TipoCliente.NATURAL,
          nombre: normalizarNombreCliente(dto.nombre),
          email: dto.email?.trim().toLowerCase(),
          telefono: dto.telefono,
          ciudad: dto.ciudad,
          ciudadId: dto.ciudadId,
          origen: OrigenCliente.MANUAL,
          creadoPorId,
        },
        include: { ciudadRef: true },
      });
    } catch (error) {
      rethrowPrismaError(error, "Cliente");
    }
  }

  async update(id: string, dto: UpdateClienteDto) {
    await this.findOne(id);
    if (dto.email !== undefined) {
      await validarClienteNoDuplicado(this.prisma, { email: dto.email }, id);
    }
    try {
      return await this.prisma.cliente.update({
        where: { id },
        data: {
          ...dto,
          email: dto.email?.trim().toLowerCase(),
        },
        include: { ciudadRef: true },
      });
    } catch (error) {
      rethrowPrismaError(error, "Cliente");
    }
  }

  /** Nunca se borra el registro: se deshabilita marcando activo = false. */
  async remove(id: string) {
    await this.findOne(id);
    try {
      return await this.prisma.cliente.update({ where: { id }, data: { activo: false } });
    } catch (error) {
      rethrowPrismaError(error, "Cliente");
    }
  }

  async activar(id: string) {
    await this.findOne(id);
    try {
      return await this.prisma.cliente.update({ where: { id }, data: { activo: true }, include: { ciudadRef: true } });
    } catch (error) {
      rethrowPrismaError(error, "Cliente");
    }
  }
}
