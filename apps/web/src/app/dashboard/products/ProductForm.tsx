"use client";

import { Fragment, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { TAMANOS_DECANT_ML } from "@app/shared";
import { contieneBusqueda } from "../../../lib/busqueda";
import {
  API_ORIGIN,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiUpload,
  ApiError,
  createPresentacion,
  getDecantCostoMl,
  getEmpaquesDecant,
  getPresentaciones,
  updatePresentacion,
} from "../../../lib/api";
import { consumeFlashMessage, getProductsListQuery, setFlashMessage } from "../../../lib/flash";
import { ordenarVariantes } from "../../../lib/variant-order";
import type {
  Attribute,
  Brand,
  Category,
  EstadoVariante,
  ExchangeRateResponse,
  EmpaqueDecant,
  PresentacionVenta,
  Product,
  ProductVariant,
  UnidadVariante,
} from "../../../lib/types";
import { Modal } from "../../../components/Modal";

// Imágenes subidas antes de la migración a R2 tienen imageUrl relativo ("/uploads/..."); las nuevas
// ya vienen con la URL pública completa.
function productImageSrc(imageUrl: string | null): string | null {
  if (!imageUrl) return null;
  return imageUrl.startsWith("http") ? imageUrl : `${API_ORIGIN}${imageUrl}`;
}

/** Precio Final Bs siempre se redondea hacia arriba al múltiplo de 5 más cercano. Misma regla que el backend. */
function roundUpToFive(value: number): number {
  return Math.ceil(value / 5) * 5;
}

// Oferta Flash: el admin siempre carga la hora en GMT-4 (la zona horaria de la tienda), sin importar
// en qué huso esté su propia computadora — se convierte a UTC acá mismo, antes de mandarlo al backend.
const GMT4_OFFSET_MS = 4 * 60 * 60 * 1000;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** dateStr "YYYY-MM-DD" + timeStr "HH:mm" (hora de pared en GMT-4) -> instante UTC en ISO. */
function gmt4ToUtcIso(dateStr: string, timeStr: string, seconds = 0): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  // Date.UTC toma los componentes tal cual (como si fueran UTC); sumar el offset de GMT-4 corrige
  // eso para que el resultado sea el instante UTC real que corresponde a esa hora de pared.
  return new Date(Date.UTC(y, m - 1, d, hh, mm, seconds) + GMT4_OFFSET_MS).toISOString();
}

/** Instante UTC en ISO -> { date, time } de su hora de pared equivalente en GMT-4 (para precargar el form). */
function utcIsoToGmt4Parts(iso: string): { date: string; time: string } {
  const gmt4Ms = new Date(iso).getTime() - GMT4_OFFSET_MS;
  const d = new Date(gmt4Ms);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

/** "YYYY-MM-DD" del día de hoy en GMT-4 — default del campo Fecha al activar un temporizador nuevo. */
function todayInGmt4(): string {
  const d = new Date(Date.now() - GMT4_OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

type VariantFormState = {
  optionsByAttribute: Record<string, string>;
  purchasePrice: string;
  utility: string;
  discountBs: string;
  unidad: UnidadVariante;
};

const EMPTY_VARIANT_FORM: VariantFormState = {
  optionsByAttribute: {},
  purchasePrice: "",
  utility: "0",
  discountBs: "0",
  unidad: "PZA",
};

/** Badge de un valor propio del producto (ej. "100 ML") con su texto editable — click para
 * renombrar, blur/Enter confirma, Esc cancela. Mismo criterio que CarouselImageUrlInput (otro lado
 * del panel): commit solo si cambió de verdad, nunca en cada tecla. */
function EditableValueBadge({ value, onSave, onRemove }: { value: string; onSave: (next: string) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  function commit() {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onSave(trimmed);
    else setDraft(value);
  }

  if (editing) {
    return (
      <span className="badge" style={{ padding: "2px 4px" }}>
        <input
          autoFocus
          className="field"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") {
              setDraft(value);
              setEditing(false);
            }
          }}
          style={{ fontSize: 12, padding: "2px 6px", width: `${Math.max(6, draft.length + 1)}ch` }}
        />
      </span>
    );
  }

  return (
    <span className="badge">
      <button
        type="button"
        className="link-button"
        title="Click para renombrar"
        onClick={() => setEditing(true)}
        style={{ color: "inherit", font: "inherit", padding: 0 }}
      >
        {value}
      </button>
      <button type="button" className="link-button danger" style={{ marginLeft: 6, fontSize: 12 }} onClick={onRemove}>
        ×
      </button>
    </span>
  );
}

export function ProductForm({ initialProduct }: { initialProduct?: Product }) {
  const router = useRouter();
  const editing = initialProduct ?? null;

  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);

  const [name, setName] = useState(editing?.name ?? "");
  const [descripcion, setDescripcion] = useState(editing?.descripcion ?? "");
  const [brandId, setBrandId] = useState(editing?.brandId ?? "");
  // Selección en 2 pasos: categoría raíz y, si tiene, subcategoría. `categoryId` es la que
  // efectivamente se guarda en el producto (la subcategoría, o la raíz si no tiene hijas).
  const [rootCategoryId, setRootCategoryId] = useState(editing ? editing.category.parentId ?? editing.category.id : "");
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? "");
  const [purchasePrice, setPurchasePrice] = useState(editing?.purchasePrice ?? "");
  const [utility, setUtility] = useState(editing?.utility ?? "0");
  const [discountBs, setDiscountBs] = useState(editing?.discountBs ?? "0");
  // Oferta Flash: "endOfDay" y "exact" son solo del formulario (no se guardan como tales) — al
  // editar, si la hora de pared en GMT-4 guardada es 23:59 se asume "endOfDay", si no "exact".
  const initialFlashParts = editing?.ofertaFlashHasta ? utcIsoToGmt4Parts(editing.ofertaFlashHasta) : null;
  const [flashMode, setFlashMode] = useState<"none" | "exact" | "endOfDay">(
    !initialFlashParts ? "none" : initialFlashParts.time === "23:59" ? "endOfDay" : "exact",
  );
  const [flashDate, setFlashDate] = useState(initialFlashParts?.date ?? todayInGmt4());
  const [flashTime, setFlashTime] = useState(initialFlashParts?.time ?? "20:00");
  const [exchangeRate, setExchangeRate] = useState(0);
  const [attributeDefs, setAttributeDefs] = useState<Attribute[]>([]);
  const [attributeValues, setAttributeValues] = useState<Record<string, string>>({});
  // Atributos SELECT normales con allowMultiple (ej. Acordes): el producto elige 1+ opciones de la
  // lista compartida de la categoría. Botones coloreados, no un <select>.
  const [multiSelectValues, setMultiSelectValues] = useState<Record<string, Set<string>>>({});
  // Filtro de texto por atributo (ej. Acordes puede tener decenas de opciones) — ver el campo de
  // búsqueda más abajo. Los ya elegidos quedan siempre visibles aunque no matcheen la búsqueda, para
  // no "perderlos" de vista mientras se busca el siguiente.
  const [multiSelectSearch, setMultiSelectSearch] = useState<Record<string, string>>({});
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(productImageSrc(editing?.imageUrl ?? null));
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [flashMessage, setLocalFlashMessage] = useState<string | null>(null);

  const [currentProduct, setCurrentProduct] = useState<Product | null>(editing);
  const [variantForm, setVariantForm] = useState<VariantFormState>(EMPTY_VARIANT_FORM);
  const [variantError, setVariantError] = useState("");
  const [variantSubmitting, setVariantSubmitting] = useState(false);
  const [variantRowError, setVariantRowError] = useState<Record<string, string>>({});

  // Valores propios del producto para atributos MULTI_VALUE ("Sabor") y PRICED_VARIANT ("Tamaño"):
  // inputs de "agregar valor" (por atributo) y su error, separados por sección.
  const [newMultiValue, setNewMultiValue] = useState<Record<string, string>>({});
  const [multiValueError, setMultiValueError] = useState("");
  const [newVariantValue, setNewVariantValue] = useState<Record<string, string>>({});
  const [variantValueError, setVariantValueError] = useState("");

  // Presentaciones (subvariantes) de una variante ML — se gestionan en un modal aparte, por variante.
  const [presentacionesVarianteId, setPresentacionesVarianteId] = useState<string | null>(null);
  const [presentaciones, setPresentaciones] = useState<PresentacionVenta[]>([]);
  // Empaques por tamaño (su costo se configura en la página de Decants).
  const [empaques, setEmpaques] = useState<EmpaqueDecant[]>([]);
  // Tamaños marcados para crear de una vez (de la lista fija TAMANOS_DECANT_ML), con su precio y empaque.
  const [nuevosTamanos, setNuevosTamanos] = useState<Record<number, { precio: string; empaque: string }>>({});
  // Costo promedio por ml (Bs) de los ml que hay en la variante Decants: sirve para mostrar el margen de cada presentación.
  const [costoMlBs, setCostoMlBs] = useState<number | null>(null);
  const [presentacionError, setPresentacionError] = useState("");
  const [presentacionSubmitting, setPresentacionSubmitting] = useState(false);

  // Oferta Flash por variante (categorías con precio propio) — se edita en un modal aparte, por
  // variante, igual que Presentaciones arriba.
  const [flashModalVariantId, setFlashModalVariantId] = useState<string | null>(null);
  const [variantFlashMode, setVariantFlashMode] = useState<"none" | "exact" | "endOfDay">("none");
  const [variantFlashDate, setVariantFlashDate] = useState("");
  const [variantFlashTime, setVariantFlashTime] = useState("20:00");
  const [variantFlashError, setVariantFlashError] = useState("");
  const [variantFlashSubmitting, setVariantFlashSubmitting] = useState(false);

  // Descuento por presentación de decant (monto en Bs + temporizador opcional) — modal aparte, encima del de Presentaciones.
  const [descPresentacion, setDescPresentacion] = useState<PresentacionVenta | null>(null);
  const [descValor, setDescValor] = useState("");
  const [descMode, setDescMode] = useState<"none" | "exact" | "endOfDay">("none");
  const [descDate, setDescDate] = useState("");
  const [descTime, setDescTime] = useState("20:00");
  const [descError, setDescError] = useState("");
  const [descSubmitting, setDescSubmitting] = useState(false);

  const rootCategoryOptions = categories.filter((cat) => cat.parentId === null);
  const subCategoryOptions = categories.filter((cat) => cat.parentId === rootCategoryId);

  // Las marcas solo se asignan a subcategorías (nunca a categorías raíz). Si ya se eligió una
  // subcategoría puntual, se filtra por esa; si solo hay categoría raíz, por cualquiera de sus
  // subcategorías.
  const isSubCategorySelected = Boolean(categoryId) && categoryId !== rootCategoryId;
  const relevantCategoryIdsForBrands = isSubCategorySelected ? [categoryId] : subCategoryOptions.map((cat) => cat.id);
  const availableBrands = rootCategoryId
    ? brands.filter((brand) => brand.categories.some((bc) => relevantCategoryIdsForBrands.includes(bc.categoryId)))
    : [];

  // Atributos normales (un valor), múltiples sin precio (ej. sabores) y con precio propio (ej. tamaño).
  const regularAttrs = attributeDefs.filter((def) => def.variantMode === "NONE");
  const multiValueAttrs = attributeDefs.filter((def) => def.variantMode === "MULTI_VALUE");
  const pricedVariantAttrs = attributeDefs.filter((def) => def.variantMode === "PRICED_VARIANT");
  const hasAttributes = regularAttrs.length > 0 || multiValueAttrs.length > 0 || pricedVariantAttrs.length > 0;

  useEffect(() => {
    apiGet<Category[]>("/categories").then(setCategories).catch(() => {});
    apiGet<Brand[]>("/brands").then(setBrands).catch(() => {});
    apiGet<ExchangeRateResponse>("/settings/exchange-rate").then((data) => setExchangeRate(data.exchangeRate)).catch(() => {});
  }, []);

  // Si venimos de crear un producto con variantes con precio propio (se redirige acá mismo, a
  // editar, para poder cargarlas de una), mostramos el mensaje de éxito pendiente.
  useEffect(() => {
    const message = consumeFlashMessage();
    if (!message) return;
    setLocalFlashMessage(message);
    const timeout = setTimeout(() => setLocalFlashMessage(null), 4000);
    return () => clearTimeout(timeout);
  }, []);

  async function loadAttributesFor(id: string): Promise<Attribute[]> {
    if (!id) {
      setAttributeDefs([]);
      return [];
    }
    const attrs = await apiGet<Attribute[]>(`/categories/${id}/attributes`);
    setAttributeDefs(attrs);
    return attrs;
  }

  // Carga inicial (modo edición): atributos de la categoría del producto + valores ya guardados.
  // Los MULTI_VALUE/PRICED_VARIANT no pasan por acá: viven en editing.variantOptionValues, que ya
  // está embebido en `currentProduct` desde el arranque.
  useEffect(() => {
    if (!editing) return;
    loadAttributesFor(editing.categoryId).then(() => {
      const values: Record<string, string> = {};
      const multiSelect: Record<string, Set<string>> = {};
      for (const pv of editing.attributeValues) {
        if (pv.attribute.allowMultiple) {
          if (pv.optionId) {
            const set = multiSelect[pv.attributeId] ?? new Set<string>();
            set.add(pv.optionId);
            multiSelect[pv.attributeId] = set;
          }
          continue;
        }
        if (pv.optionId) values[pv.attributeId] = pv.optionId;
        else if (pv.valueText !== null) values[pv.attributeId] = pv.valueText;
        else if (pv.valueNumber !== null) values[pv.attributeId] = pv.valueNumber;
        else if (pv.valueBoolean !== null) values[pv.attributeId] = String(pv.valueBoolean);
      }
      setAttributeValues(values);
      setMultiSelectValues(multiSelect);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.id]);

  function handleImageSelect(file: File | null) {
    if (imagePreview?.startsWith("blob:")) URL.revokeObjectURL(imagePreview);
    setImageFile(file);
    setImagePreview(file ? URL.createObjectURL(file) : productImageSrc(editing?.imageUrl ?? null));
  }

  function toggleMultiSelectValue(attributeId: string, optionId: string) {
    setMultiSelectValues((prev) => {
      const next = new Set(prev[attributeId] ?? []);
      next.has(optionId) ? next.delete(optionId) : next.add(optionId);
      return { ...prev, [attributeId]: next };
    });
  }

  async function handleRootCategoryChange(id: string) {
    setRootCategoryId(id);
    setAttributeValues({});
    setMultiSelectValues({});
    setVariantForm(EMPTY_VARIANT_FORM);
    setNewMultiValue({});
    setNewVariantValue({});
    setBrandId("");
    const children = categories.filter((cat) => cat.parentId === id);
    if (children.length === 0) {
      // Categoría raíz sin subcategorías: se usa directamente.
      setCategoryId(id);
      await loadAttributesFor(id);
    } else {
      setCategoryId("");
      setAttributeDefs([]);
    }
  }

  async function handleSubCategoryChange(id: string) {
    setCategoryId(id);
    setVariantForm(EMPTY_VARIANT_FORM);
    setNewMultiValue({});
    setNewVariantValue({});
    // La marca se conserva si también pertenece a la subcategoría nueva.
    const brandStillValid = brands.some(
      (brand) => brand.id === brandId && brand.categories.some((bc) => bc.categoryId === id),
    );
    if (!brandStillValid) setBrandId("");
    // Los atributos heredados de la categoría raíz (Acordes, etc.) siguen aplicando: se conservan
    // los valores de los atributos que la subcategoría nueva también tiene.
    const attrs = await loadAttributesFor(id);
    const keep = new Set(attrs.map((attr) => attr.id));
    setAttributeValues((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => keep.has(key))));
    setMultiSelectValues((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => keep.has(key))));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");

    if (!categoryId) {
      setFormError("Elegí una categoría (y subcategoría, si corresponde).");
      return;
    }

    const missing = regularAttrs
      .filter((def) => !def.allowMultiple)
      .filter((def) => def.isRequired && !attributeValues[def.id]);
    const missingMultiSelect = regularAttrs
      .filter((def) => def.allowMultiple)
      .filter((def) => def.isRequired && !(multiSelectValues[def.id]?.size));
    if (missing.length > 0 || missingMultiSelect.length > 0) {
      setFormError(`Falta completar: ${[...missing, ...missingMultiSelect].map((m) => m.name).join(", ")}`);
      return;
    }

    if (pricedVariantAttrs.length === 0 && flashMode !== "none" && !flashDate) {
      setFormError("Elegí una fecha para la Oferta Flash (o quitale el temporizador).");
      return;
    }
    if (pricedVariantAttrs.length === 0 && flashMode === "exact" && !flashTime) {
      setFormError("Elegí una hora para la Oferta Flash.");
      return;
    }

    setSubmitting(true);
    try {
      const regularPayload = regularAttrs
        .filter((def) => !def.allowMultiple)
        .filter((def) => attributeValues[def.id])
        .map((def) => {
          const raw = attributeValues[def.id];
          if (def.type === "SELECT") return { attributeId: def.id, optionId: raw };
          if (def.type === "NUMBER") return { attributeId: def.id, valueNumber: Number(raw) };
          if (def.type === "BOOLEAN") return { attributeId: def.id, valueBoolean: raw === "true" };
          return { attributeId: def.id, valueText: raw };
        });
      const multiSelectPayload = regularAttrs
        .filter((def) => def.allowMultiple)
        .flatMap((def) => Array.from(multiSelectValues[def.id] ?? []).map((optionId) => ({ attributeId: def.id, optionId })));

      // Si la categoría tiene atributos con precio propio, el precio (tanto $ como Bs) se carga por
      // variante: pedirlo acá también sería redundante. Ojo: hay que OMITIR purchasePrice (no mandar
      // 0), porque el backend lo valida como número positivo cuando el campo está presente.
      const usesPricedVariants = pricedVariantAttrs.length > 0;
      // Igual que purchasePrice/discountBs: si la categoría tiene variantes con precio propio, la
      // Oferta Flash se carga por variante (tabla de arriba) y este campo del producto no aplica.
      const ofertaFlashHasta = usesPricedVariants
        ? undefined
        : flashMode === "none"
          ? null
          : flashMode === "endOfDay"
            ? gmt4ToUtcIso(flashDate, "23:59", 59)
            : gmt4ToUtcIso(flashDate, flashTime);
      const payload = {
        name,
        purchasePrice: usesPricedVariants ? undefined : Number(purchasePrice),
        utility: usesPricedVariants ? undefined : Number(utility || 0),
        discountBs: usesPricedVariants ? undefined : Number(discountBs || 0),
        brandId: brandId || undefined,
        categoryId,
        attributeValues: [...regularPayload, ...multiSelectPayload],
        ofertaFlashHasta,
        // Solo categorías con descripción (Kits): en las demás no se manda y el producto queda sin ella.
        descripcion: categories.find((cat) => cat.id === categoryId)?.usaDescripcion ? descripcion.trim() : undefined,
      };

      const saved = editing
        ? await apiPatch<Product>(`/products/${editing.id}`, payload)
        : await apiPost<Product>("/products", payload);

      if (imageFile) {
        await apiUpload(`/products/${saved.id}/image`, imageFile);
      }

      setFlashMessage(editing ? "Producto editado correctamente." : "Producto creado correctamente.");

      // Si el producto usa atributos con variante (múltiple o con precio propio) y recién se creó,
      // seguimos en la edición para poder cargarle sus propios valores de una: esos valores necesitan
      // que el producto ya exista, así que si volviéramos al listado, habría que volver a entrar a mano.
      const usesVariants = usesPricedVariants || multiValueAttrs.length > 0;
      if (usesVariants && !editing) {
        router.push(`/dashboard/products/${saved.id}/edit`);
      } else {
        // URL explícita (no router.back()): la navegación post-guardado necesita un destino fijo
        // para que el remount dispare el mensaje de éxito y recargue la lista con el cambio recién
        // hecho — ver getProductsListQuery/setProductsListQuery en lib/flash.ts.
        const listQuery = getProductsListQuery();
        router.push(listQuery ? `/dashboard/products?${listQuery}` : "/dashboard/products");
      }
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  /** Agrega un valor propio del producto (sabor, tamaño, etc.) para un atributo con variante. */
  async function handleAddVariantValue(attributeId: string, rawValue: string, onSuccess: () => void, setError: (msg: string) => void) {
    if (!currentProduct || !rawValue.trim()) return;
    setError("");
    try {
      const updated = await apiPost<Product>(`/products/${currentProduct.id}/variant-options`, {
        attributeId,
        value: rawValue.trim(),
      });
      setCurrentProduct(updated);
      onSuccess();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    }
  }

  async function handleRemoveVariantValue(optionValueId: string, setError: (msg: string) => void) {
    if (!currentProduct) return;
    setError("");
    try {
      await apiDelete(`/products/${currentProduct.id}/variant-options/${optionValueId}`);
      const updated = await apiGet<Product>(`/products/${currentProduct.id}`);
      setCurrentProduct(updated);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    }
  }

  /** Renombra un valor propio del producto (ej. "100 ML" -> "100ml") — a diferencia de las opciones
   * de un atributo SELECT simple (Configuración → Atributos), estos valores ya son propios de ESTE
   * producto (ProductVariantOptionValue, no AttributeOption), así que el cambio no afecta a ningún
   * otro producto que comparta el mismo atributo. */
  async function handleUpdateVariantValue(optionValueId: string, value: string, setError: (msg: string) => void) {
    if (!currentProduct || !value.trim()) return;
    setError("");
    try {
      const updated = await apiPatch<Product>(`/products/${currentProduct.id}/variant-options/${optionValueId}`, {
        value: value.trim(),
      });
      setCurrentProduct(updated);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    }
  }

  async function handleAddVariant() {
    if (!currentProduct) return;
    setVariantError("");

    const optionValueIds = pricedVariantAttrs
      .filter((def) => variantForm.optionsByAttribute[def.id])
      .map((def) => variantForm.optionsByAttribute[def.id]);
    if (optionValueIds.length === 0) {
      setVariantError("Elegí al menos un valor para la variante.");
      return;
    }
    const esMl = variantForm.unidad === "ML";
    if (!esMl && !variantForm.purchasePrice) {
      setVariantError("Ingresá el precio de compra de la variante.");
      return;
    }

    setVariantSubmitting(true);
    try {
      // Decants (ml): sin precios propios; el costo viene de los frascos convertidos y el precio de cada presentación.
      const updated = await apiPost<Product>(
        `/products/${currentProduct.id}/variants`,
        esMl
          ? { unidad: variantForm.unidad, optionValueIds }
          : {
              purchasePrice: Number(variantForm.purchasePrice),
              utility: Number(variantForm.utility || 0),
              discountBs: Number(variantForm.discountBs || 0),
              unidad: variantForm.unidad,
              optionValueIds,
            },
      );
      setCurrentProduct(updated);
      setVariantForm(EMPTY_VARIANT_FORM);
    } catch (e) {
      setVariantError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setVariantSubmitting(false);
    }
  }

  async function handleDeleteVariant(variantId: string) {
    if (!currentProduct || !confirm("¿Eliminar esta variante?")) return;
    try {
      await apiDelete(`/products/${currentProduct.id}/variants/${variantId}`);
      const updated = await apiGet<Product>(`/products/${currentProduct.id}`);
      setCurrentProduct(updated);
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  /** Precio de compra/Utilidad/Descuento editables sin recrear la variante — cada campo su propio PATCH. */
  async function handleUpdateVariantField(
    variantId: string,
    field: "purchasePrice" | "utility" | "discountBs",
    raw: string,
  ) {
    if (!currentProduct) return;
    const value = Number(raw);
    if (Number.isNaN(value)) return;
    setVariantRowError((prev) => ({ ...prev, [variantId]: "" }));
    try {
      const updated = await apiPatch<Product>(`/products/${currentProduct.id}/variants/${variantId}`, { [field]: value });
      setCurrentProduct(updated);
    } catch (e) {
      setVariantRowError((prev) => ({
        ...prev,
        [variantId]: e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e),
      }));
    }
  }

  async function handleUpdateVariantEstado(variantId: string, estado: EstadoVariante) {
    if (!currentProduct) return;
    setVariantRowError((prev) => ({ ...prev, [variantId]: "" }));
    try {
      const updated = await apiPatch<Product>(`/products/${currentProduct.id}/variants/${variantId}`, { estado });
      setCurrentProduct(updated);
    } catch (e) {
      setVariantRowError((prev) => ({
        ...prev,
        [variantId]: e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e),
      }));
    }
  }

  function openVariantFlashModal(variant: ProductVariant) {
    const parts = variant.ofertaFlashHasta ? utcIsoToGmt4Parts(variant.ofertaFlashHasta) : null;
    setFlashModalVariantId(variant.id);
    setVariantFlashMode(!parts ? "none" : parts.time === "23:59" ? "endOfDay" : "exact");
    setVariantFlashDate(parts?.date ?? todayInGmt4());
    setVariantFlashTime(parts?.time ?? "20:00");
    setVariantFlashError("");
  }

  async function handleSaveVariantFlash() {
    if (!currentProduct || !flashModalVariantId) return;
    if (variantFlashMode !== "none" && !variantFlashDate) {
      setVariantFlashError("Elegí una fecha.");
      return;
    }
    if (variantFlashMode === "exact" && !variantFlashTime) {
      setVariantFlashError("Elegí una hora.");
      return;
    }
    const ofertaFlashHasta =
      variantFlashMode === "none"
        ? null
        : variantFlashMode === "endOfDay"
          ? gmt4ToUtcIso(variantFlashDate, "23:59", 59)
          : gmt4ToUtcIso(variantFlashDate, variantFlashTime);
    setVariantFlashSubmitting(true);
    setVariantFlashError("");
    try {
      const updated = await apiPatch<Product>(`/products/${currentProduct.id}/variants/${flashModalVariantId}`, {
        ofertaFlashHasta,
      });
      setCurrentProduct(updated);
      setFlashModalVariantId(null);
    } catch (e) {
      setVariantFlashError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setVariantFlashSubmitting(false);
    }
  }

  /** Sube inmediatamente (no queda pendiente al submit del form, a diferencia de la imagen del
   * producto): la variante ya existe en este punto, no hace falta esperar a nada más. */
  async function handleUploadVariantImage(variantId: string, file: File) {
    if (!currentProduct) return;
    setVariantRowError((prev) => ({ ...prev, [variantId]: "" }));
    try {
      const updated = await apiUpload<Product>(`/products/${currentProduct.id}/variants/${variantId}/image`, file);
      setCurrentProduct(updated);
    } catch (e) {
      setVariantRowError((prev) => ({
        ...prev,
        [variantId]: e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e),
      }));
    }
  }

  function loadPresentaciones(varianteId: string) {
    getEmpaquesDecant().then(setEmpaques).catch(() => {});
    getPresentaciones(varianteId).then(setPresentaciones);
  }

  function openPresentaciones(varianteId: string) {
    setPresentacionesVarianteId(varianteId);
    setNuevosTamanos({});
    setCostoMlBs(null);
    setPresentacionError("");
    loadPresentaciones(varianteId);
    getDecantCostoMl(varianteId)
      .then((r) => setCostoMlBs(r.costoMlBs))
      .catch(() => {});
  }

  async function handleUpdatePresentacionPrecio(presentacion: PresentacionVenta, valor: string) {
    if (!presentacionesVarianteId || valor.trim() === "" || Number(valor) === Number(presentacion.precioVentaBs)) return;
    try {
      await updatePresentacion(presentacion.id, { precioVentaBs: Number(valor) });
    } catch (e) {
      setPresentacionError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    }
    loadPresentaciones(presentacionesVarianteId);
  }

  /** Descuento que vale ahora en una presentación (0 si no tiene o ya venció). */
  function descuentoVigente(p: PresentacionVenta): number {
    const d = Number(p.descuentoBs ?? 0);
    if (!(d > 0)) return 0;
    if (p.ofertaFlashHasta && new Date(p.ofertaFlashHasta).getTime() <= Date.now()) return 0;
    return d;
  }

  function openDescuento(p: PresentacionVenta) {
    const parts = p.ofertaFlashHasta ? utcIsoToGmt4Parts(p.ofertaFlashHasta) : null;
    setDescPresentacion(p);
    setDescValor(Number(p.descuentoBs ?? 0) > 0 ? String(Number(p.descuentoBs)) : "");
    setDescMode(!parts ? "none" : parts.time === "23:59" ? "endOfDay" : "exact");
    setDescDate(parts?.date ?? todayInGmt4());
    setDescTime(parts?.time ?? "20:00");
    setDescError("");
  }

  async function handleSaveDescuento() {
    if (!descPresentacion || !presentacionesVarianteId) return;
    const valor = descValor.trim() === "" ? 0 : Number(descValor);
    if (!Number.isFinite(valor) || valor < 0) {
      setDescError("El descuento tiene que ser un monto en Bs (0 o más).");
      return;
    }
    if (valor > Number(descPresentacion.precioVentaBs)) {
      setDescError(`El descuento no puede ser mayor que el precio (Bs ${Number(descPresentacion.precioVentaBs).toFixed(2)}).`);
      return;
    }
    if (valor > 0 && descMode !== "none" && !descDate) {
      setDescError("Elegí una fecha.");
      return;
    }
    if (valor > 0 && descMode === "exact" && !descTime) {
      setDescError("Elegí una hora.");
      return;
    }
    const ofertaFlashHasta =
      valor === 0 || descMode === "none" ? null : descMode === "endOfDay" ? gmt4ToUtcIso(descDate, "23:59", 59) : gmt4ToUtcIso(descDate, descTime);
    setDescSubmitting(true);
    setDescError("");
    try {
      await updatePresentacion(descPresentacion.id, { descuentoBs: valor, ofertaFlashHasta });
      setDescPresentacion(null);
      loadPresentaciones(presentacionesVarianteId);
    } catch (e) {
      setDescError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setDescSubmitting(false);
    }
  }

  /** Empaques activos de un tamaño (más el actual de la presentación aunque esté desactivado), el estándar primero. */
  function empaquesDe(cantidadMl: number, actualId?: string) {
    return empaques.filter((e) => e.cantidadMl === cantidadMl && (e.activo || e.id === actualId));
  }

  async function handleCambiarEmpaque(presentacion: PresentacionVenta, empaqueId: string) {
    if (!presentacionesVarianteId || empaqueId === presentacion.empaque?.id) return;
    try {
      await updatePresentacion(presentacion.id, { empaqueId });
    } catch (e) {
      setPresentacionError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    }
    loadPresentaciones(presentacionesVarianteId);
  }

  async function handleAddPresentacion(e: React.FormEvent) {
    e.preventDefault();
    if (!presentacionesVarianteId) return;
    setPresentacionError("");
    const elegidos = TAMANOS_DECANT_ML.filter((ml) => nuevosTamanos[ml]);
    if (elegidos.length === 0) {
      setPresentacionError("Marcá al menos un tamaño.");
      return;
    }
    const sinPrecio = elegidos.filter((ml) => !nuevosTamanos[ml].precio.trim());
    if (sinPrecio.length > 0) {
      setPresentacionError(`Falta el precio de: ${sinPrecio.map((ml) => `${ml} ML`).join(", ")}.`);
      return;
    }
    setPresentacionSubmitting(true);
    const fallidos: string[] = [];
    for (const ml of elegidos) {
      const { precio, empaque } = nuevosTamanos[ml];
      try {
        await createPresentacion(presentacionesVarianteId, {
          cantidadMl: ml,
          precioVentaBs: Number(precio),
          empaqueId: empaque || undefined,
        });
        // Lo creado sale de la selección; lo que falle se queda para reintentar.
        setNuevosTamanos((prev) => {
          const { [ml]: _creado, ...resto } = prev;
          return resto;
        });
      } catch (e) {
        fallidos.push(`${ml} ML: ${e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (fallidos.length > 0) setPresentacionError(fallidos.join(" · "));
    loadPresentaciones(presentacionesVarianteId);
    setPresentacionSubmitting(false);
  }

  async function handleActivatePresentacion(presentacion: PresentacionVenta) {
    if (!presentacionesVarianteId) return;
    try {
      await updatePresentacion(presentacion.id, { activo: true });
      loadPresentaciones(presentacionesVarianteId);
    } catch (e) {
      alert(e instanceof ApiError ? e.message : String(e));
    }
  }

  async function handleDeactivatePresentacion(presentacion: PresentacionVenta) {
    if (!presentacionesVarianteId || !confirm(`¿Desactivar la presentación de ${presentacion.cantidadMl} ML?`)) return;
    try {
      await updatePresentacion(presentacion.id, { activo: false });
      loadPresentaciones(presentacionesVarianteId);
    } catch (e) {
      alert(e instanceof ApiError ? e.message : String(e));
    }
  }

  // Vista previa en vivo: misma fórmula que calcula el backend.
  // Precio $ = Precio de compra + costos heredados de la categoría + utilidad.
  const selectedCategory = categories.find((cat) => cat.id === categoryId);
  // La unidad ML (Decants) solo se ofrece en categorías con "Permite decants", propio o heredado de la categoría padre.
  const categoriaPermiteDecants = (() => {
    let cur = selectedCategory;
    while (cur) {
      if (cur.permiteDecants) return true;
      const parentId: string | null = cur.parentId;
      cur = parentId ? categories.find((cat) => cat.id === parentId) : undefined;
    }
    return false;
  })();
  const logisticsCostPreview = Number(selectedCategory?.logisticsCost ?? 0);
  const shippingCostPreview = Number(selectedCategory?.shippingCost ?? 0);
  const securityCostPreview = Number(selectedCategory?.securityCost ?? 0);
  const pricePreview =
    Number(purchasePrice || 0) + logisticsCostPreview + shippingCostPreview + securityCostPreview + Number(utility || 0);
  // Precio May Bs = (compra + costos May de la categoría + utilidad) * tipo de cambio (un costo May vacío usa el normal);
  // Precio Final Bs = (Precio $ * tipo de cambio) - Descuento, redondeado hacia arriba a múltiplo de 5.
  // Mismas fórmulas que el backend (Descuento en Bs).
  const logisticsMayPreview = Number(selectedCategory?.logisticsCostMay ?? selectedCategory?.logisticsCost ?? 0);
  const shippingMayPreview = Number(selectedCategory?.shippingCostMay ?? selectedCategory?.shippingCost ?? 0);
  const securityMayPreview = Number(selectedCategory?.securityCostMay ?? selectedCategory?.securityCost ?? 0);
  const costosMayPreview = logisticsMayPreview + shippingMayPreview + securityMayPreview;
  const wholesaleBsPreview = (Number(purchasePrice || 0) + costosMayPreview + Number(utility || 0)) * exchangeRate;
  const finalBsPreview = roundUpToFive(pricePreview * exchangeRate - Number(discountBs || 0));

  const variantPricePreview =
    Number(variantForm.purchasePrice || 0) +
    logisticsCostPreview +
    shippingCostPreview +
    securityCostPreview +
    Number(variantForm.utility || 0);
  const variantWholesaleBsPreview = (Number(variantForm.purchasePrice || 0) + costosMayPreview + Number(variantForm.utility || 0)) * exchangeRate;
  const variantFinalBsPreview = roundUpToFive(variantPricePreview * exchangeRate - Number(variantForm.discountBs || 0));

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h1 style={{ margin: 0, fontSize: 20 }}>{editing ? "Editar producto" : "Nuevo producto"}</h1>
        {/* router.back() en vez de push: vuelve a la entrada de historial del listado tal como había
            quedado (filtros, página) en vez de a la URL "en blanco" — ver el sync a la URL en
            dashboard/products/page.tsx. */}
        <button type="button" className="link-button" onClick={() => router.back()}>
          Volver
        </button>
      </div>

      {editing && (
        <p style={{ margin: "-12px 0 20px", fontSize: 12, color: "var(--muted)" }}>
          ID Producto: <span style={{ fontFamily: "monospace" }}>{editing.productCode}</span>
        </p>
      )}

      {flashMessage && (
        <div className="success-banner">
          <span>{flashMessage}</span>
          <button type="button" className="link-button" style={{ margin: 0 }} onClick={() => setLocalFlashMessage(null)}>
            Cerrar
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        {/* 1. Datos generales: Categoría → Subcategoría, Marca en una fila; Nombre en la suya debajo,
            más ancho porque el nombre del producto suele ser bastante más largo que el resto. */}
        <div className="form-section">
          <h2 className="section-label">Datos generales</h2>
          <div className="grid-3">
            <div>
              <label>Categoría</label>
              <select
                className="field"
                value={rootCategoryId}
                onChange={(e) => handleRootCategoryChange(e.target.value)}
                required
              >
                <option value="">— Elegir —</option>
                {rootCategoryOptions.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
            </div>
            {rootCategoryId && subCategoryOptions.length > 0 && (
              <div>
                <label>Subcategoría</label>
                <select
                  className="field"
                  value={categoryId === rootCategoryId ? "" : categoryId}
                  onChange={(e) => handleSubCategoryChange(e.target.value)}
                  required
                >
                  <option value="">— Elegir —</option>
                  {subCategoryOptions.map((cat) => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label>Marca</label>
              <select
                className="field"
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
                disabled={!rootCategoryId}
              >
                <option value="">— Sin marca —</option>
                {availableBrands.map((brand) => (
                  <option key={brand.id} value={brand.id}>{brand.name}</option>
                ))}
              </select>
              {!rootCategoryId && (
                <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--muted)" }}>Elegí una categoría primero.</p>
              )}
            </div>
          </div>
          <div style={{ marginTop: 14, maxWidth: "32.5%" }}>
            <label>Nombre</label>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          {categories.find((cat) => cat.id === categoryId)?.usaDescripcion && (
            <div style={{ marginTop: 14, maxWidth: "65%" }}>
              <label>Descripción</label>
              <textarea className="field" rows={5} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} placeholder="Qué trae el kit, tamaños, para quién es..." />
              <p className="cell-muted" style={{ fontSize: 12, marginTop: 4 }}>Se muestra en la página del producto. Una línea en blanco separa los párrafos.</p>
            </div>
          )}
        </div>

        {/* 4. Atributos: propios de la categoría, múltiples, y variantes con precio propio */}
        {categoryId && hasAttributes && (
          <div className="form-section">
            <h2 className="section-label">Atributos</h2>

            {regularAttrs.length > 0 && (
              <div className="grid-3" style={{ marginBottom: multiValueAttrs.length > 0 || pricedVariantAttrs.length > 0 ? 14 : 0 }}>
                {regularAttrs.map((def) => (
                  <div key={def.id} style={def.allowMultiple ? { gridColumn: "1 / -1" } : undefined}>
                    <label>
                      {def.name}{def.isRequired ? " *" : ""}
                      {def.inherited ? <span className="badge badge-muted" style={{ marginLeft: 6 }}>Heredado</span> : null}
                    </label>
                    {def.type === "SELECT" && def.allowMultiple && (
                      <>
                        {def.options.length > 8 && (
                          <input
                            className="field"
                            type="search"
                            placeholder={`Buscar en ${def.name.toLowerCase()}...`}
                            value={multiSelectSearch[def.id] ?? ""}
                            onChange={(e) => setMultiSelectSearch((prev) => ({ ...prev, [def.id]: e.target.value }))}
                            style={{ marginBottom: 8 }}
                          />
                        )}
                        <div className="pill-group">
                          {(() => {
                            const term = (multiSelectSearch[def.id] ?? "").trim();
                            // Los ya elegidos quedan siempre visibles, matcheen o no la búsqueda —
                            // ver el comentario de multiSelectSearch, más arriba. La búsqueda ignora mayúsculas y acentos
                            // ("ambar" encuentra "Ámbar"); la ñ sigue siendo ñ.
                            const visible = def.options.filter(
                              (opt) => multiSelectValues[def.id]?.has(opt.id) || !term || contieneBusqueda(opt.value, term),
                            );
                            if (visible.length === 0) {
                              return <span style={{ color: "var(--muted)", fontSize: 13 }}>Sin resultados para &quot;{multiSelectSearch[def.id]}&quot;.</span>;
                            }
                            return visible.map((opt) => {
                              const selected = multiSelectValues[def.id]?.has(opt.id) ?? false;
                              return (
                                <button
                                  type="button"
                                  key={opt.id}
                                  className={`color-pill${selected ? " selected" : ""}`}
                                  style={selected ? { background: opt.color ?? "#c9a96e" } : undefined}
                                  onClick={() => toggleMultiSelectValue(def.id, opt.id)}
                                >
                                  {opt.value}
                                </button>
                              );
                            });
                          })()}
                        </div>
                      </>
                    )}
                    {def.type === "SELECT" && !def.allowMultiple && (
                      <select
                        className="field"
                        value={attributeValues[def.id] ?? ""}
                        onChange={(e) => setAttributeValues((prev) => ({ ...prev, [def.id]: e.target.value }))}
                      >
                        <option value="">— Elegir —</option>
                        {def.options.map((opt) => (
                          <option key={opt.id} value={opt.id}>{opt.value}</option>
                        ))}
                      </select>
                    )}
                    {def.type === "BOOLEAN" && (
                      <select
                        className="field"
                        value={attributeValues[def.id] ?? ""}
                        onChange={(e) => setAttributeValues((prev) => ({ ...prev, [def.id]: e.target.value }))}
                      >
                        <option value="">— Sin especificar —</option>
                        <option value="true">Sí</option>
                        <option value="false">No</option>
                      </select>
                    )}
                    {def.type === "NUMBER" && (
                      <input
                        className="field"
                        type="number"
                        value={attributeValues[def.id] ?? ""}
                        onChange={(e) => setAttributeValues((prev) => ({ ...prev, [def.id]: e.target.value }))}
                      />
                    )}
                    {def.type === "TEXT" && (
                      <input
                        className="field"
                        value={attributeValues[def.id] ?? ""}
                        onChange={(e) => setAttributeValues((prev) => ({ ...prev, [def.id]: e.target.value }))}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}

            {multiValueAttrs.length > 0 && (
              <div className="subsection" style={{ marginBottom: pricedVariantAttrs.length > 0 ? 14 : 0 }}>
                <p className="subsection-title">Valores múltiples (sin precio)</p>
                {!currentProduct ? (
                  <p className="subsection-hint" style={{ marginBottom: 0 }}>
                    Guardá el producto primero; después vas a poder agregarle sus propios valores acá mismo (editando).
                  </p>
                ) : (
                  <div className="grid-2">
                    {multiValueAttrs.map((def) => {
                      const values = currentProduct.variantOptionValues
                          .filter((v) => v.attributeId === def.id)
                          .sort((a, b) => a.value.localeCompare(b.value, "es", { numeric: true, sensitivity: "base" }));
                      return (
                        <div key={def.id}>
                          <label>
                            {def.name}{def.isRequired ? " *" : ""} <span className="badge badge-muted">Múltiple</span>
                          </label>
                          <div className="checkbox-group-items" style={{ marginBottom: 8 }}>
                            {values.length === 0 && (
                              <span style={{ color: "var(--muted)", fontSize: 13 }}>Sin valores todavía.</span>
                            )}
                            {values.map((v) => (
                              <EditableValueBadge
                                key={v.id}
                                value={v.value}
                                onSave={(next) => handleUpdateVariantValue(v.id, next, setMultiValueError)}
                                onRemove={() => handleRemoveVariantValue(v.id, setMultiValueError)}
                              />
                            ))}
                          </div>
                          <div style={{ display: "flex", gap: 8 }}>
                            <input
                              className="field"
                              value={newMultiValue[def.id] ?? ""}
                              onChange={(e) => setNewMultiValue((prev) => ({ ...prev, [def.id]: e.target.value }))}
                              placeholder="Ej: Menta"
                            />
                            <button
                              type="button"
                              className="button"
                              onClick={() =>
                                handleAddVariantValue(
                                  def.id,
                                  newMultiValue[def.id] ?? "",
                                  () => setNewMultiValue((prev) => ({ ...prev, [def.id]: "" })),
                                  setMultiValueError,
                                )
                              }
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {multiValueError && <p className="error-text" style={{ gridColumn: "1 / -1" }}>{multiValueError}</p>}
                  </div>
                )}
              </div>
            )}

            {pricedVariantAttrs.length > 0 && (
              <div className="subsection">
                <p className="subsection-title">Variantes con precio propio</p>
                <p className="subsection-hint">
                  Esta categoría fija el precio por variante, así que no se pide Precio de compra/Utilidad del
                  producto en general (sería redundante).
                </p>

                {!currentProduct && (
                  <p className="subsection-hint" style={{ marginBottom: 0 }}>
                    Guardá el producto primero; después vas a poder agregarle sus propios valores y variantes acá mismo (editando).
                  </p>
                )}

                {currentProduct && (
                  <>
                    {/* Valores propios por atributo con precio propio (ej. Tamaño: 50 ML, 100 ML) */}
                    <div className="grid-2" style={{ marginBottom: 14 }}>
                      {pricedVariantAttrs.map((def) => {
                        const values = currentProduct.variantOptionValues.filter((v) => v.attributeId === def.id);
                        return (
                          <div key={def.id}>
                            <label style={{ fontSize: 12, color: "var(--muted)" }}>{def.name}</label>
                            <div className="checkbox-group-items" style={{ marginBottom: 8 }}>
                              {values.length === 0 && (
                                <span style={{ color: "var(--muted)", fontSize: 13 }}>Sin valores todavía.</span>
                              )}
                              {values.map((v) => (
                                <EditableValueBadge
                                  key={v.id}
                                  value={v.value}
                                  onSave={(next) => handleUpdateVariantValue(v.id, next, setVariantValueError)}
                                  onRemove={() => handleRemoveVariantValue(v.id, setVariantValueError)}
                                />
                              ))}
                            </div>
                            <div style={{ display: "flex", gap: 8 }}>
                              <input
                                className="field"
                                value={newVariantValue[def.id] ?? ""}
                                onChange={(e) => setNewVariantValue((prev) => ({ ...prev, [def.id]: e.target.value }))}
                                placeholder="Ej: 50 ML"
                              />
                              <button
                                type="button"
                                className="button"
                                onClick={() =>
                                  handleAddVariantValue(
                                    def.id,
                                    newVariantValue[def.id] ?? "",
                                    () => setNewVariantValue((prev) => ({ ...prev, [def.id]: "" })),
                                    setVariantValueError,
                                  )
                                }
                              >
                                +
                              </button>
                            </div>
                          </div>
                        );
                      })}
                      {variantValueError && <p className="error-text" style={{ gridColumn: "1 / -1" }}>{variantValueError}</p>}
                    </div>

                    {currentProduct.variants.length > 0 && (
                      <div style={{ overflowX: "auto", marginBottom: 14 }}>
                        <table className="table variant-table">
                          <thead>
                            <tr>
                              <th>Imagen</th>
                              <th>Disponible</th>
                              <th>ID</th>
                              <th>Combinación</th>
                              <th>Unidad</th>
                              <th>Compra</th>
                              <th>Utilidad</th>
                              <th>Precio $</th>
                              <th>May Bs</th>
                              <th>Desc. Bs</th>
                              <th>Final Bs</th>
                              <th>Oferta Flash</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {ordenarVariantes(currentProduct.variants).map((variant) => (
                              <Fragment key={variant.id}>
                                <tr>
                                  <td data-label="Imagen">
                                    {variant.unidad === "PZA" ? (
                                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                        {productImageSrc(variant.imageUrl) ? (
                                          <img
                                            src={productImageSrc(variant.imageUrl)!}
                                            alt=""
                                            style={{ width: 28, height: 28, objectFit: "cover", borderRadius: 4, border: "1px solid var(--color-divider, var(--line))" }}
                                          />
                                        ) : (
                                          <span className="cell-muted" style={{ fontSize: 11 }}>Sin imagen</span>
                                        )}
                                        <input
                                          type="file"
                                          className="variant-field-sm"
                                          accept="image/jpeg,image/png,image/webp,image/gif"
                                          style={{ fontSize: 11 }}
                                          onChange={(e) => {
                                            const file = e.target.files?.[0];
                                            if (file) handleUploadVariantImage(variant.id, file);
                                          }}
                                        />
                                      </div>
                                    ) : (
                                      <span className="cell-muted">—</span>
                                    )}
                                  </td>
                                  <td data-label="Disponible">
                                    <select
                                      className="field variant-field-md"
                                      value={variant.estado}
                                      onChange={(e) => handleUpdateVariantEstado(variant.id, e.target.value as EstadoVariante)}
                                    >
                                      <option value="DISPONIBLE">Disponible</option>
                                      <option value="NO_DISPONIBLE">No disponible</option>
                                      <option value="PREVENTA">Preventa</option>
                                    </select>
                                  </td>
                                  <td data-label="ID">{variant.variantCode}</td>
                                  <td data-label="Combinación">
                                    {variant.options
                                      .map((o) => `${o.optionValue.attribute.name}: ${o.optionValue.value}`)
                                      .join(" · ")}
                                  </td>
                                  <td data-label="Unidad">
                                    <span className={`badge ${variant.unidad === "ML" ? "badge-accent" : "badge-muted"}`}>
                                      {variant.unidad === "ML" ? "Ml" : "Pza"}
                                    </span>
                                    {variant.unidad === "ML" && (
                                      <button
                                        type="button"
                                        className="link-button"
                                        style={{ marginLeft: 8, fontSize: 12 }}
                                        onClick={() => openPresentaciones(variant.id)}
                                      >
                                        Presentaciones
                                      </button>
                                    )}
                                  </td>
                                  {variant.unidad === "ML" ? (
                                    <td data-label="Precios" colSpan={7} className="cell-muted" style={{ fontSize: 12 }}>
                                      Sin precios propios: el costo sale de los frascos convertidos y el precio, de cada presentación.
                                    </td>
                                  ) : (
                                    <>
                                  <td data-label="Compra">
                                    <input
                                      className="field variant-field-sm"
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      defaultValue={variant.purchasePrice}
                                      onBlur={(e) => handleUpdateVariantField(variant.id, "purchasePrice", e.target.value)}
                                    />
                                  </td>
                                  <td data-label="Utilidad">
                                    <input
                                      className="field variant-field-sm"
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      defaultValue={variant.utility}
                                      onBlur={(e) => handleUpdateVariantField(variant.id, "utility", e.target.value)}
                                    />
                                  </td>
                                  <td data-label="Precio $">${variant.price.toFixed(2)}</td>
                                  <td data-label="May Bs">Bs {variant.wholesalePriceBs.toFixed(2)}</td>
                                  <td data-label="Desc. Bs">
                                    <input
                                      className="field variant-field-sm"
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      defaultValue={variant.discountBs}
                                      onBlur={(e) => handleUpdateVariantField(variant.id, "discountBs", e.target.value)}
                                    />
                                  </td>
                                  <td data-label="Final Bs">Bs {variant.finalPriceBs.toFixed(2)}</td>
                                  <td data-label="Oferta Flash">
                                    <button
                                      type="button"
                                      className="link-button"
                                      onClick={() => openVariantFlashModal(variant)}
                                    >
                                      {variant.ofertaFlashHasta ? "Activa ⚡" : "Sin temporizador"}
                                    </button>
                                  </td>
                                    </>
                                  )}
                                  <td>
                                    {variant.unidad === "ML" ? (
                                      <span className="cell-muted" style={{ fontSize: 12 }} title="La variante Decants viene con el perfume; para dejar de vender decants, desactiva sus presentaciones.">
                                        Fija
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        className="link-button danger"
                                        onClick={() => handleDeleteVariant(variant.id)}
                                      >
                                        Eliminar
                                      </button>
                                    )}
                                  </td>
                                </tr>
                                {variantRowError[variant.id] && (
                                  <tr>
                                    <td colSpan={12} className="error-text" style={{ fontSize: 12 }}>
                                      {variantRowError[variant.id]}
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    <div
                      className="grid-3"
                      style={{
                        background: "var(--color-surface, var(--surface))",
                        padding: 12,
                        borderRadius: 8,
                        border: "1px solid var(--color-divider, var(--line))",
                      }}
                    >
                      {pricedVariantAttrs.map((def) => {
                        const values = currentProduct.variantOptionValues
                          .filter((v) => v.attributeId === def.id)
                          .sort((a, b) => a.value.localeCompare(b.value, "es", { numeric: true, sensitivity: "base" }));
                        // Solo se ofrecen los valores que aún no tienen variante: una variante es una combinación exacta de valores
                        // (el servidor rechaza repetirla), así que un valor se oculta si, junto con lo ya elegido en los demás atributos,
                        // formaría una combinación que ya existe. El valor elegido en este select siempre se mantiene visible.
                        const key = (ids: string[]) => [...ids].sort().join("|");
                        const combinacionesCreadas = new Set(currentProduct.variants.map((variant) => key(variant.options.map((o) => o.optionValueId))));
                        const otrosElegidos = pricedVariantAttrs
                          .filter((other) => other.id !== def.id && variantForm.optionsByAttribute[other.id])
                          .map((other) => variantForm.optionsByAttribute[other.id]);
                        const elegido = variantForm.optionsByAttribute[def.id];
                        const disponibles = values.filter((v) => v.id === elegido || !combinacionesCreadas.has(key([...otrosElegidos, v.id])));
                        return (
                          <div key={def.id}>
                            <label style={{ fontSize: 12, color: "var(--muted)" }}>{def.name}</label>
                            <select
                              className="field"
                              value={variantForm.optionsByAttribute[def.id] ?? ""}
                              onChange={(e) =>
                                setVariantForm((prev) => ({
                                  ...prev,
                                  optionsByAttribute: { ...prev.optionsByAttribute, [def.id]: e.target.value },
                                }))
                              }
                            >
                              <option value="">{disponibles.length === 0 ? "— Todas creadas —" : "— Elegir —"}</option>
                              {disponibles.map((v) => (
                                <option key={v.id} value={v.id}>{v.value}</option>
                              ))}
                            </select>
                          </div>
                        );
                      })}
                      {categoriaPermiteDecants && !currentProduct?.variants.some((v) => v.unidad === "ML") && (
                        <div>
                          <label style={{ fontSize: 12, color: "var(--muted)" }}>Unidad</label>
                          <select
                            className="field"
                            value={variantForm.unidad}
                            onChange={(e) => setVariantForm((prev) => ({ ...prev, unidad: e.target.value as UnidadVariante }))}
                          >
                            <option value="PZA">Pieza (de siempre)</option>
                            <option value="ML">Decants en ml (se vende solo por presentaciones)</option>
                          </select>
                        </div>
                      )}
                      {variantForm.unidad === "ML" ? (
                        <p className="cell-muted" style={{ gridColumn: "1 / -1", fontSize: 12, margin: 0 }}>
                          Una variante en ml no lleva precio de compra, utilidad ni descuento: el costo por ml sale del frasco que conviertas en
                          Existencias (más el empaque de cada presentación) y el precio de venta se fija en sus presentaciones.
                        </p>
                      ) : (
                        <>
                      <div>
                        <label style={{ fontSize: 12, color: "var(--muted)" }}>Precio de compra</label>
                        <input
                          className="field"
                          type="number"
                          min="0"
                          step="0.01"
                          value={variantForm.purchasePrice}
                          onChange={(e) => setVariantForm((prev) => ({ ...prev, purchasePrice: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: 12, color: "var(--muted)" }}>Utilidad</label>
                        <input
                          className="field"
                          type="number"
                          step="0.01"
                          value={variantForm.utility}
                          onChange={(e) => setVariantForm((prev) => ({ ...prev, utility: e.target.value }))}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: 12, color: "var(--muted)" }}>Descuento Bs</label>
                        <input
                          className="field"
                          type="number"
                          min="0"
                          step="0.01"
                          value={variantForm.discountBs}
                          onChange={(e) => setVariantForm((prev) => ({ ...prev, discountBs: e.target.value }))}
                        />
                      </div>
                      <div className="price-stats" style={{ gridColumn: "1 / -1", marginTop: 4 }}>
                        <div className="price-stat">
                          <span className="price-stat-label">Precio $</span>
                          <span className="price-stat-value">${variantPricePreview.toFixed(2)}</span>
                        </div>
                        <div className="price-stat">
                          <span className="price-stat-label">May Bs</span>
                          <span className="price-stat-value">Bs {variantWholesaleBsPreview.toFixed(2)}</span>
                        </div>
                        <div className="price-stat price-stat-final">
                          <span className="price-stat-label">Final Bs</span>
                          <span className="price-stat-value">Bs {variantFinalBsPreview.toFixed(2)}</span>
                        </div>
                      </div>
                        </>
                      )}
                      {variantError && <p className="error-text" style={{ gridColumn: "1 / -1" }}>{variantError}</p>}
                      <button
                        type="button"
                        className="button"
                        onClick={handleAddVariant}
                        disabled={variantSubmitting}
                        style={{ gridColumn: "1 / -1", justifyContent: "center" }}
                      >
                        {variantSubmitting ? "Agregando..." : "+ Agregar variante"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* 5. Costos y precios + 6. Imagen: lado a lado — la imagen no necesita todo el ancho, y
            apilarlas debajo de todo lo demás desperdiciaba el espacio que da un formulario ancho. */}
        <div className="form-section">
          <div className="form-columns">
            <div>
              {selectedCategory ? (
                <>
                  <h2 className="section-label">Costos y precios de &quot;{selectedCategory.name}&quot;</h2>
                  <p className="cost-breakdown-line">
                    Costos heredados — Logística: ${logisticsCostPreview.toFixed(2)} · Envío: ${shippingCostPreview.toFixed(2)} ·
                    Seguridad: ${securityCostPreview.toFixed(2)}
                  </p>
                  <p className="cost-breakdown-line">
                    Costos May (mayorista) — Logística: ${logisticsMayPreview.toFixed(2)} · Envío: ${shippingMayPreview.toFixed(2)} ·
                    Seguridad: ${securityMayPreview.toFixed(2)}
                  </p>

                  {pricedVariantAttrs.length === 0 ? (
                    <>
                      <div className="grid-2" style={{ marginTop: 14, marginBottom: 10 }}>
                        <div>
                          <label>Precio de compra</label>
                          <input
                            className="field"
                            type="number"
                            min="0"
                            step="0.01"
                            value={purchasePrice}
                            onChange={(e) => setPurchasePrice(e.target.value)}
                            required
                          />
                        </div>
                        <div>
                          <label>Utilidad</label>
                          <input
                            className="field"
                            type="number"
                            step="0.01"
                            value={utility}
                            onChange={(e) => setUtility(e.target.value)}
                          />
                        </div>
                      </div>
                      <div className="grid-2">
                        <div>
                          <label>Descuento Bs</label>
                          <input
                            className="field"
                            type="number"
                            min="0"
                            step="0.01"
                            value={discountBs}
                            onChange={(e) => setDiscountBs(e.target.value)}
                          />
                        </div>
                      </div>
                      <p className="cost-breakdown-line" style={{ marginTop: 10 }}>
                        Tipo de cambio: 1 $ = {exchangeRate} Bs
                      </p>
                      <div className="price-stats">
                        <div className="price-stat">
                          <span className="price-stat-label">Precio $</span>
                          <span className="price-stat-value">${pricePreview.toFixed(2)}</span>
                        </div>
                        <div className="price-stat">
                          <span className="price-stat-label">May Bs</span>
                          <span className="price-stat-value">Bs {wholesaleBsPreview.toFixed(2)}</span>
                        </div>
                        <div className="price-stat price-stat-final">
                          <span className="price-stat-label">Final Bs</span>
                          <span className="price-stat-value">Bs {finalBsPreview.toFixed(2)}</span>
                        </div>
                      </div>
                      {currentProduct && currentProduct.variants[0] && (
                        <div style={{ marginTop: 14, maxWidth: 220 }}>
                          <label>Disponible</label>
                          <select
                            className="field"
                            value={currentProduct.variants[0].estado}
                            onChange={(e) => handleUpdateVariantEstado(currentProduct.variants[0].id, e.target.value as EstadoVariante)}
                          >
                            <option value="DISPONIBLE">Disponible</option>
                            <option value="NO_DISPONIBLE">No disponible</option>
                            <option value="PREVENTA">Preventa</option>
                          </select>
                        </div>
                      )}
                    </>
                  ) : (
                    <p style={{ margin: "10px 0 0", fontSize: 13, color: "var(--muted)" }}>
                      El precio de compra, la utilidad y los precios en Bs se cargan por variante (sección Atributos, arriba).
                    </p>
                  )}
                </>
              ) : (
                <>
                  <h2 className="section-label">Costos y precios</h2>
                  <p className="cell-muted" style={{ fontSize: 13 }}>Elegí una categoría para ver los costos y precios.</p>
                </>
              )}
            </div>

            <div>
              <h2 className="section-label">Imagen</h2>
              <div className="image-uploader">
                {imagePreview ? (
                  <img src={imagePreview} alt="Vista previa" />
                ) : (
                  <div className="image-uploader-placeholder">Sin imagen</div>
                )}
                <input
                  className="field"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={(e) => handleImageSelect(e.target.files?.[0] ?? null)}
                  style={{ background: "transparent", border: 0, padding: 0 }}
                />
              </div>
            </div>
          </div>
        </div>

        {pricedVariantAttrs.length === 0 ? (
          <div className="card" style={{ marginTop: 20 }}>
            <h2 className="section-label">Oferta Flash</h2>
            <p className="cell-muted" style={{ fontSize: 13, margin: "0 0 14px" }}>
              Mientras el temporizador esté activo, el producto aparece en el filtro "Ofertas Flash" del home. La
              hora se interpreta siempre en GMT-4 (la zona horaria de la tienda).
            </p>
            <div className="grid-2">
              <div>
                <label>Temporizador</label>
                <select
                  className="field"
                  value={flashMode}
                  onChange={(e) => setFlashMode(e.target.value as "none" | "exact" | "endOfDay")}
                >
                  <option value="none">Sin temporizador</option>
                  <option value="exact">Hasta una hora exacta</option>
                  <option value="endOfDay">Hasta el final del día (23:59:59)</option>
                </select>
              </div>
              {flashMode !== "none" && (
                <div>
                  <label>Fecha (GMT-4)</label>
                  <input className="field" type="date" value={flashDate} onChange={(e) => setFlashDate(e.target.value)} />
                </div>
              )}
            </div>
            {flashMode === "exact" && (
              <div style={{ marginTop: 12, maxWidth: 220 }}>
                <label>Hora (GMT-4)</label>
                <input className="field" type="time" value={flashTime} onChange={(e) => setFlashTime(e.target.value)} />
              </div>
            )}
          </div>
        ) : (
          <p className="cell-muted" style={{ fontSize: 13, marginTop: 20 }}>
            Este producto tiene variantes con precio propio: la Oferta Flash se configura por variante, en la
            columna "Oferta Flash" de la tabla de variantes (arriba).
          </p>
        )}

        {formError && <p className="error-text">{formError}</p>}
        <div className="form-actions">
          <button type="button" className="link-button" onClick={() => router.back()}>
            Cancelar
          </button>
          <button type="submit" className="button" disabled={submitting}>
            {submitting ? "Guardando..." : "Guardar"}
          </button>
        </div>
      </form>

      {presentacionesVarianteId && (
        <Modal title="Presentaciones de venta" onClose={() => setPresentacionesVarianteId(null)} maxWidth={720}>
          {presentaciones.length === 0 ? (
            <p className="cell-muted" style={{ fontSize: 13 }}>Ninguna todavía.</p>
          ) : (
            <div className="table-scroll" style={{ marginBottom: 12 }}>
              <table className="table table-minimal table-compact">
                <thead>
                  <tr>
                    <th>Presentación</th>
                    <th className="num">Precio Bs</th>
                    <th className="num">Descuento</th>
                    <th className="num">Empaque Bs</th>
                    <th className="num">Costo Bs</th>
                    <th className="num">Margen Bs</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {presentaciones.map((p) => {
                    const costo = costoMlBs === null ? null : costoMlBs * p.cantidadMl + Number(p.costoEmpaqueBs);
                    const descuento = descuentoVigente(p);
                    const margen = costo === null ? null : Number(p.precioVentaBs) - descuento - costo;
                    return (
                      <tr key={`${p.id}-${p.precioVentaBs}-${p.costoEmpaqueBs}-${p.descuentoBs}-${p.ofertaFlashHasta}`} style={p.activo ? undefined : { opacity: 0.5 }}>
                        <td>
                          {p.cantidadMl} ML
                          {!p.activo && <span className="badge badge-muted" style={{ marginLeft: 8 }}>Inactiva</span>}
                        </td>
                        <td className="num">
                          <input
                            className="field variant-field-sm"
                            type="number"
                            min={0}
                            step="0.01"
                            defaultValue={p.precioVentaBs}
                            disabled={!p.activo}
                            onBlur={(e) => handleUpdatePresentacionPrecio(p, e.target.value)}
                          />
                        </td>
                        <td className="num">
                          <button type="button" className="link-button" disabled={!p.activo} onClick={() => openDescuento(p)}>
                            {descuento > 0 ? `− Bs ${descuento.toFixed(2)}${p.ofertaFlashHasta ? " ⚡" : ""}` : "Agregar"}
                          </button>
                        </td>
                        <td className="num">
                          <select
                            className="field variant-field-sm"
                            value={p.empaque?.id ?? ""}
                            disabled={!p.activo}
                            onChange={(e) => handleCambiarEmpaque(p, e.target.value)}
                            aria-label={`Empaque de ${p.cantidadMl} ML`}
                          >
                            {empaquesDe(p.cantidadMl, p.empaque?.id).map((em) => (
                              <option key={em.id} value={em.id}>
                                {em.nombre} · Bs {Number(em.costoBs).toFixed(2)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="num">{costo === null ? "—" : costo.toFixed(2)}</td>
                        <td className="num" style={margen !== null && margen < 0 ? { color: "var(--danger, #c64232)" } : undefined}>
                          {margen === null ? "—" : margen.toFixed(2)}
                        </td>
                        <td>
                          {p.activo ? (
                            <button type="button" className="link-button" onClick={() => handleDeactivatePresentacion(p)}>
                              Desactivar
                            </button>
                          ) : (
                            <button type="button" className="link-button" onClick={() => handleActivatePresentacion(p)}>
                              Activar
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="cell-muted" style={{ fontSize: 12, margin: "6px 0 0" }}>
                {costoMlBs === null
                  ? "Costo y margen aparecen cuando hay ml en stock (convierte un frasco a decants)."
                  : `Costo = ml × costo promedio por ml (Bs ${costoMlBs.toFixed(4)}) + empaque. Margen = precio (con su descuento, si tiene) − costo.`}
              </p>
            </div>
          )}
          <form className="form-grid" onSubmit={handleAddPresentacion}>
            {(() => {
              // Tamaños que esta variante aún no tiene (activos o no: no se puede repetir un tamaño).
              const libres = TAMANOS_DECANT_ML.filter((ml) => !presentaciones.some((p) => p.cantidadMl === ml));
              if (libres.length === 0) return <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>Ya están todos los tamaños de decant creados.</p>;
              return (
                <>
                  <div>
                    <label>Tamaños a crear</label>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {libres.map((ml) => {
                        const marcado = Boolean(nuevosTamanos[ml]);
                        return (
                          <button
                            key={ml}
                            type="button"
                            className={marcado ? "button" : "action-btn"}
                            aria-pressed={marcado}
                            onClick={() =>
                              setNuevosTamanos((prev) => {
                                if (prev[ml]) {
                                  const { [ml]: _quitado, ...resto } = prev;
                                  return resto;
                                }
                                return { ...prev, [ml]: { precio: "", empaque: "" } };
                              })
                            }
                          >
                            {ml} ML
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {libres.filter((ml) => nuevosTamanos[ml]).map((ml) => {
                    // Costo de los ml de esta presentación (ml × costo promedio por ml) y precio base = ese costo + el empaque.
                    const costoMl = costoMlBs === null ? null : costoMlBs * ml;
                    const empaqueElegido = empaquesDe(ml).find((e) => e.id === nuevosTamanos[ml].empaque) ?? empaquesDe(ml).find((e) => e.esEstandar);
                    const empaque = Number(empaqueElegido?.costoBs ?? 0);
                    const precioBase = costoMl === null ? null : costoMl + empaque;
                    const precio = Number(nuevosTamanos[ml].precio || 0);
                    return (
                    <div key={ml} style={{ display: "grid", gap: 6 }}>
                    <div className="grid-3" style={{ alignItems: "end" }}>
                      <div>
                        <label>Tamaño</label>
                        <div className="field" style={{ display: "flex", alignItems: "center" }}>{ml} ML</div>
                      </div>
                      <div>
                        <label>Empaque</label>
                        <select
                          className="field"
                          value={nuevosTamanos[ml].empaque || empaquesDe(ml).find((e) => e.esEstandar)?.id || ""}
                          onChange={(e) => setNuevosTamanos((prev) => ({ ...prev, [ml]: { ...prev[ml], empaque: e.target.value } }))}
                        >
                          {empaquesDe(ml).length === 0 && <option value="">Estándar · Bs 0.00</option>}
                          {empaquesDe(ml).map((em) => (
                            <option key={em.id} value={em.id}>
                              {em.nombre} · Bs {Number(em.costoBs).toFixed(2)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label>Precio de venta Bs</label>
                        <input
                          className="field"
                          type="number"
                          min="0"
                          step="0.01"
                          value={nuevosTamanos[ml].precio}
                          onChange={(e) => setNuevosTamanos((prev) => ({ ...prev, [ml]: { ...prev[ml], precio: e.target.value } }))}
                        />
                      </div>
                    </div>
                    <p className="cell-muted" style={{ margin: 0, fontSize: 12 }}>
                      {costoMl === null || precioBase === null ? (
                        "Costo y precio base aparecen cuando hay ml en stock (convierte un frasco a decants)."
                      ) : (
                        <>
                          Costo de {ml} ml: <strong>Bs {costoMl.toFixed(2)}</strong> · Precio base (ml + empaque): <strong>Bs {precioBase.toFixed(2)}</strong>
                          {precio > 0 && (
                            <>
                              {" "}· Margen:{" "}
                              <strong style={precio - precioBase < 0 ? { color: "var(--danger, #c64232)" } : undefined}>Bs {(precio - precioBase).toFixed(2)}</strong>
                            </>
                          )}
                        </>
                      )}
                    </p>
                    </div>
                    );
                  })}
                </>
              );
            })()}
            {presentacionError && <p className="error-text">{presentacionError}</p>}
            <div className="form-actions">
              <button type="submit" className="button" disabled={presentacionSubmitting}>
                {presentacionSubmitting
                  ? "Agregando..."
                  : Object.keys(nuevosTamanos).length > 1
                    ? `+ Agregar ${Object.keys(nuevosTamanos).length} presentaciones`
                    : "+ Agregar presentación"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {descPresentacion && (
        <Modal title={`Descuento de ${descPresentacion.cantidadMl} ML`} onClose={() => setDescPresentacion(null)}>
          <p className="cell-muted" style={{ fontSize: 13, margin: "0 0 14px" }}>
            Precio normal: Bs {Number(descPresentacion.precioVentaBs).toFixed(2)}. El descuento se resta de ese precio y se ve tachado en la página pública
            de Decants. La hora se interpreta siempre en GMT-4 (la zona horaria de la tienda).
          </p>
          <div className="grid-2">
            <div>
              <label>Descuento (Bs)</label>
              <input className="field" type="number" min={0} step="0.01" value={descValor} onChange={(e) => setDescValor(e.target.value)} placeholder="0 = sin descuento" />
            </div>
            <div>
              <label>Temporizador</label>
              <select className="field" value={descMode} onChange={(e) => setDescMode(e.target.value as "none" | "exact" | "endOfDay")}>
                <option value="none">Sin vencimiento</option>
                <option value="exact">Hasta una hora exacta</option>
                <option value="endOfDay">Hasta el final del día (23:59:59)</option>
              </select>
            </div>
          </div>
          {descMode !== "none" && (
            <div className="grid-2" style={{ marginTop: 12 }}>
              <div>
                <label>Fecha (GMT-4)</label>
                <input className="field" type="date" value={descDate} onChange={(e) => setDescDate(e.target.value)} />
              </div>
              {descMode === "exact" && (
                <div>
                  <label>Hora (GMT-4)</label>
                  <input className="field" type="time" value={descTime} onChange={(e) => setDescTime(e.target.value)} />
                </div>
              )}
            </div>
          )}
          {Number(descValor) > 0 && Number(descValor) <= Number(descPresentacion.precioVentaBs) && (
            <p style={{ fontSize: 13, margin: "12px 0 0" }}>
              Precio final: <strong>Bs {(Number(descPresentacion.precioVentaBs) - Number(descValor)).toFixed(2)}</strong>
            </p>
          )}
          {descError && <p className="error-text">{descError}</p>}
          <div className="form-actions">
            <button type="button" className="link-button" onClick={() => setDescPresentacion(null)}>
              Cancelar
            </button>
            <button type="button" className="button" disabled={descSubmitting} onClick={handleSaveDescuento}>
              {descSubmitting ? "Guardando..." : "Guardar"}
            </button>
          </div>
        </Modal>
      )}

      {flashModalVariantId && (
        <Modal title="Oferta Flash de la variante" onClose={() => setFlashModalVariantId(null)}>
          <p className="cell-muted" style={{ fontSize: 13, margin: "0 0 14px" }}>
            La hora se interpreta siempre en GMT-4 (la zona horaria de la tienda).
          </p>
          <div className="grid-2">
            <div>
              <label>Temporizador</label>
              <select
                className="field"
                value={variantFlashMode}
                onChange={(e) => setVariantFlashMode(e.target.value as "none" | "exact" | "endOfDay")}
              >
                <option value="none">Sin temporizador</option>
                <option value="exact">Hasta una hora exacta</option>
                <option value="endOfDay">Hasta el final del día (23:59:59)</option>
              </select>
            </div>
            {variantFlashMode !== "none" && (
              <div>
                <label>Fecha (GMT-4)</label>
                <input
                  className="field"
                  type="date"
                  value={variantFlashDate}
                  onChange={(e) => setVariantFlashDate(e.target.value)}
                />
              </div>
            )}
          </div>
          {variantFlashMode === "exact" && (
            <div style={{ marginTop: 12, maxWidth: 220 }}>
              <label>Hora (GMT-4)</label>
              <input
                className="field"
                type="time"
                value={variantFlashTime}
                onChange={(e) => setVariantFlashTime(e.target.value)}
              />
            </div>
          )}
          {variantFlashError && <p className="error-text">{variantFlashError}</p>}
          <div className="form-actions">
            <button type="button" className="link-button" onClick={() => setFlashModalVariantId(null)}>
              Cancelar
            </button>
            <button type="button" className="button" disabled={variantFlashSubmitting} onClick={handleSaveVariantFlash}>
              {variantFlashSubmitting ? "Guardando..." : "Guardar"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
