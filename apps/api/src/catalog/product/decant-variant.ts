import { AttributeVariantMode, Prisma, UnidadVariante } from "@app/database";
import { generateUniqueEntityCode } from "../entity-code";

/** Nombre del valor de "Tamaño" (atributo con precio propio) al que se ata la variante Decants de cada perfume. */
export const VALOR_VARIANTE_DECANTS = "DECANTS";

/**
 * Todo producto de una categoría que permite decants (propia o heredada) nace con su variante Decants (unidad ML), sin stock
 * ni precios propios: recién tiene sentido venderla cuando se le agregan presentaciones. Idempotente: si el producto ya tiene
 * una variante ML no hace nada. Si la categoría no tiene ningún atributo con precio propio (no hay a qué atar la variante) tampoco.
 * Devuelve true si la creó.
 */
export async function ensureDecantVariant(tx: Prisma.TransactionClient, productId: string, categoryId: string): Promise<boolean> {
  const cadena: { id: string; permiteDecants: boolean }[] = [];
  for (let actual: string | null = categoryId; actual; ) {
    const cat: { id: string; permiteDecants: boolean; parentId: string | null } | null = await tx.category.findUnique({
      where: { id: actual },
      select: { id: true, permiteDecants: true, parentId: true },
    });
    if (!cat) break;
    cadena.push(cat);
    actual = cat.parentId;
  }
  if (!cadena.some((c) => c.permiteDecants)) return false;

  const yaTiene = await tx.productVariant.findFirst({ where: { productId, unidad: UnidadVariante.ML }, select: { id: true } });
  if (yaTiene) return false;

  const atributo = await tx.attribute.findFirst({
    where: { categoryId: { in: cadena.map((c) => c.id) }, variantMode: AttributeVariantMode.PRICED_VARIANT },
    orderBy: { name: "asc" },
    select: { id: true },
  });
  if (!atributo) return false;

  const valor = await tx.productVariantOptionValue.upsert({
    where: { productId_attributeId_value: { productId, attributeId: atributo.id, value: VALOR_VARIANTE_DECANTS } },
    create: { productId, attributeId: atributo.id, value: VALOR_VARIANTE_DECANTS },
    update: {},
  });
  const variantCode = await generateUniqueEntityCode(async (code) => Boolean(await tx.productVariant.findUnique({ where: { variantCode: code }, select: { id: true } })));
  await tx.productVariant.create({
    data: {
      productId,
      variantCode,
      // Una variante en ml no lleva precios propios: su costo sale de los frascos convertidos y su precio de cada presentación.
      purchasePrice: 0,
      utility: 0,
      discountBs: 0,
      unidad: UnidadVariante.ML,
      options: { create: [{ optionValueId: valor.id }] },
    },
  });
  return true;
}
