import { Prisma } from "@app/database";

/** Campos del empaque que acompañan a una presentación. */
export const empaqueSelect = { select: { id: true, nombre: true, costoBs: true } } satisfies Prisma.PresentacionVentaInclude["empaque"];

type ConEmpaque = { empaque: { id: string; nombre: string; costoBs: Prisma.Decimal } };

/**
 * El costo de empaque de una presentación es el de su empaque: se expone como `costoEmpaqueBs` (el nombre que ya usa la web)
 * junto con el empaque elegido, para que quien lea la presentación no tenga que ir a buscarlo.
 */
export function conCostoEmpaque<T extends ConEmpaque>(p: T): Omit<T, "empaque"> & { costoEmpaqueBs: Prisma.Decimal; empaque: { id: string; nombre: string } } {
  const { empaque, ...resto } = p;
  return { ...resto, costoEmpaqueBs: empaque.costoBs, empaque: { id: empaque.id, nombre: empaque.nombre } };
}

/** Empaque "Estándar" de un tamaño: el que toman por defecto las presentaciones nuevas. Si no existe todavía, se crea con costo 0. */
export async function empaqueEstandar(client: Prisma.TransactionClient | { empaqueDecant: Prisma.TransactionClient["empaqueDecant"] }, cantidadMl: number) {
  const existente = await client.empaqueDecant.findFirst({ where: { cantidadMl, esEstandar: true } });
  if (existente) return existente;
  return client.empaqueDecant.create({ data: { nombre: "Estándar", cantidadMl, esEstandar: true } });
}
