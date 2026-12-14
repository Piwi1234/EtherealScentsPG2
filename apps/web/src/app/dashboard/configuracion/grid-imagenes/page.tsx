"use client";

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  addCategoryCarouselImage,
  addHeroCarouselImage,
  addWeeklyCollectionBannerCarouselImage,
  apiGet,
  getHeroCarouselImages,
  getWeeklyCollectionBannerCarouselImages,
  moveHeroCarouselImage,
  moveWeeklyCollectionBannerCarouselImage,
  getPromoModal,
  removeCategoryCarouselImage,
  removeHeroCarouselImage,
  removeHeroCarouselImageMobile,
  removePromoModalImage,
  removeWeeklyCollectionBannerCarouselImage,
  removeWeeklyCollectionBannerCarouselImageMobile,
  setHeroCarouselImageMobile,
  setPromoModalEnabled,
  setPromoModalImage,
  setPromoModalUrl,
  setWeeklyCollectionBannerCarouselImageMobile,
  updateHeroCarouselImageUrl,
  updateWeeklyCollectionBannerCarouselImageUrl,
} from "../../../../lib/api";
import type { CarouselImage, Category } from "../../../../lib/types";
import { EstadoGuardadoLabel, GuardadoProvider, useGuardado } from "../../historias/historiaGuardado";
import { MEDIDAS, imgSrc, textoMedida, type Medida } from "./medidas";
import { VistaPreviaZona } from "./VistaPreviaZona";
import { ImagenConMedida, ZonaSubida } from "./ZonaSubida";

// site-hero: el Hero principal del home (categoryId null, singleton). feature: imagen de la tarjeta de cada categoría
// raíz en "Explora por categoría" del home (una sola). weekly-collection-banner: banner de "Colección de la semana"
// del home (categoryId null, singleton).
type SlotKind = "site-hero" | "feature" | "weekly-collection-banner";
// Zonas del home que se editan acá (el mapa de la izquierda).
type Zona = "hero" | "banner" | "cats" | "modal";
const ZONAS: Zona[] = ["hero", "banner", "cats", "modal"];
type EstadoZona = { nivel: "ok" | "warn" | "off"; texto: string };
type CarouselSlot = {
  key: string;
  kind: SlotKind;
  title: string;
  hint: string;
  pc: Medida;
  movil: Medida;
  images: CarouselImage[];
  categoryId: string | null;
};

/**
 * Imágenes usadas en las secciones visuales del home: Hero principal, banner de "Colección de la
 * semana", la imagen de cada categoría en "Explora por categoría" y el modal promocional. Si algo queda sin imagen, esa
 * sección muestra un degradado de relleno en su lugar.
 */
export default function GridImagenesPage() {
  return (
    <GuardadoProvider>
      <GridImagenes />
    </GuardadoProvider>
  );
}

function GridImagenes() {
  const { run } = useGuardado();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [heroImages, setHeroImages] = useState<CarouselImage[]>([]);
  const [weeklyCollectionBannerImages, setWeeklyCollectionBannerImages] = useState<CarouselImage[]>([]);
  const [promoModal, setPromoModal] = useState<{ enabled: boolean; imageUrl: string | null; url: string | null } | null>(null);
  const [error, setError] = useState("");
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [zona, setZona] = useState<Zona>("hero");

  // La zona abierta vive en la URL (?zona=cats...) para que recargar o volver atrás no la pierda.
  useEffect(() => {
    const z = new URLSearchParams(window.location.search).get("zona");
    if (z && (ZONAS as string[]).includes(z)) setZona(z as Zona);
  }, []);

  function elegirZona(z: Zona) {
    setZona(z);
    const q = new URLSearchParams(window.location.search);
    q.set("zona", z);
    window.history.replaceState(null, "", `${window.location.pathname}?${q.toString()}`);
  }

  function load() {
    const fallo = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
    apiGet<Category[]>("/categories").then(setCategories).catch(fallo);
    getHeroCarouselImages().then(setHeroImages).catch(fallo);
    getWeeklyCollectionBannerCarouselImages().then(setWeeklyCollectionBannerImages).catch(fallo);
    getPromoModal().then(setPromoModal).catch(fallo);
  }

  useEffect(load, []);

  /** Un cambio: se marca "Guardando…" arriba, la zona se bloquea mientras tanto y al terminar se vuelve a leer todo. */
  async function guardar(slotKey: string, fn: () => Promise<unknown>) {
    setBusySlot(slotKey);
    if (await run(fn)) load();
    setBusySlot(null);
  }

  const agregar = (kind: SlotKind, categoryId: string | null, file: File) =>
    kind === "site-hero"
      ? addHeroCarouselImage(file)
      : kind === "weekly-collection-banner"
        ? addWeeklyCollectionBannerCarouselImage(file)
        : addCategoryCarouselImage(categoryId!, file);

  const rootCategories = (categories ?? []).filter((c) => c.parentId === null);

  const homeSlots: CarouselSlot[] = [
    {
      key: "hero",
      kind: "site-hero",
      title: "Hero principal",
      categoryId: null,
      images: heroImages,
      pc: MEDIDAS.heroPc,
      movil: MEDIDAS.heroMovil,
      hint: "Imagen a pantalla completa arriba del home. Si hay más de una, rotan solas, y cada una puede llevar su propio link.",
    },
    {
      key: "weekly-collection-banner",
      kind: "weekly-collection-banner",
      title: "Banner de Colección de la semana",
      categoryId: null,
      images: weeklyCollectionBannerImages,
      pc: MEDIDAS.bannerPc,
      movil: MEDIDAS.bannerMovil,
      hint: 'Banner del bloque "Colección de la semana" (debajo de "Descuento y Ofertas"), arriba de las últimas tarjetas de la marca elegida en Marcas.',
    },
  ];

  const slotProps = (slot: CarouselSlot) => ({
    title: slot.title,
    hint: slot.hint,
    pc: slot.pc,
    movil: slot.movil,
    images: slot.images,
    busy: busySlot === slot.key,
    onAddMany: (files: File[]) =>
      guardar(slot.key, async () => {
        for (const file of files) await agregar(slot.kind, slot.categoryId, file);
      }),
    onRemove: (imageId: string) =>
      guardar(slot.key, () => (slot.kind === "site-hero" ? removeHeroCarouselImage(imageId) : removeWeeklyCollectionBannerCarouselImage(imageId))),
    // Reordenar arrastrando = mover de a un lugar tantas veces como haga falta (la API solo mueve de a uno).
    onMoveBy: (imageId: string, direction: "up" | "down", veces: number) =>
      guardar(slot.key, async () => {
        for (let i = 0; i < veces; i++) {
          if (slot.kind === "site-hero") await moveHeroCarouselImage(imageId, direction);
          else await moveWeeklyCollectionBannerCarouselImage(imageId, direction);
        }
      }),
    onSetUrl: (imageId: string, url: string | null) =>
      guardar(slot.key, () => (slot.kind === "site-hero" ? updateHeroCarouselImageUrl(imageId, url) : updateWeeklyCollectionBannerCarouselImageUrl(imageId, url))),
    onSetMobileImage: (imageId: string, file: File) =>
      guardar(slot.key, () => (slot.kind === "site-hero" ? setHeroCarouselImageMobile(imageId, file) : setWeeklyCollectionBannerCarouselImageMobile(imageId, file))),
    onRemoveMobileImage: (imageId: string) =>
      guardar(slot.key, () => (slot.kind === "site-hero" ? removeHeroCarouselImageMobile(imageId) : removeWeeklyCollectionBannerCarouselImageMobile(imageId))),
  });

  const conImagenCat = rootCategories.filter((c) => c.carouselImages.length > 0).length;
  const estados: Record<Zona, EstadoZona> = {
    hero: {
      nivel: heroImages.length > 0 ? "ok" : "off",
      texto: heroImages.length === 0 ? "Sin imágenes" : `${heroImages.length} ${heroImages.length === 1 ? "imagen" : "imágenes"}`,
    },
    banner: {
      nivel: weeklyCollectionBannerImages.length > 0 ? "ok" : "off",
      texto: weeklyCollectionBannerImages.length > 0 ? "Con banner" : "Sin banner",
    },
    cats: {
      nivel: rootCategories.length > 0 && conImagenCat === rootCategories.length ? "ok" : conImagenCat > 0 ? "warn" : "off",
      texto: `${conImagenCat} de ${rootCategories.length} con imagen`,
    },
    modal: {
      nivel: !promoModal || !promoModal.imageUrl ? "off" : promoModal.enabled ? "ok" : "warn",
      texto: !promoModal || !promoModal.imageUrl ? "Sin imagen" : promoModal.enabled ? "Activado" : "Desactivado",
    },
  };

  // Lo que conviene revisar: cada aviso lleva a su zona. La imagen móvil es opcional (usa la de PC), pero se avisa.
  const pendientes: { zona: Zona; texto: string }[] = [];
  const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);
  const sinMovilHero = heroImages.filter((i) => !i.mobileImageUrl).length;
  const sinMovilBanner = weeklyCollectionBannerImages.filter((i) => !i.mobileImageUrl).length;
  if (heroImages.length === 0) pendientes.push({ zona: "hero", texto: "El Hero no tiene imágenes: el home muestra un degradado." });
  else if (sinMovilHero > 0) pendientes.push({ zona: "hero", texto: `${sinMovilHero} ${plural(sinMovilHero, "imagen del Hero usa", "imágenes del Hero usan")} la de PC en el celular.` });
  if (weeklyCollectionBannerImages.length === 0) pendientes.push({ zona: "banner", texto: "Falta el banner de la Colección de la semana." });
  else if (sinMovilBanner > 0) pendientes.push({ zona: "banner", texto: "El banner usa la imagen de PC en el celular." });
  const catsSinImagen = rootCategories.filter((c) => c.carouselImages.length === 0).map((c) => c.name);
  if (catsSinImagen.length > 0) pendientes.push({ zona: "cats", texto: `Sin imagen en Explora por categoría: ${catsSinImagen.join(", ")}.` });
  if (promoModal?.imageUrl && !promoModal.enabled) pendientes.push({ zona: "modal", texto: "El modal tiene imagen pero está desactivado." });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="card" style={{ padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20 }}>Grid Imágenes</h1>
          <p className="cell-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
            Toca una zona del home para cambiar sus imágenes. Lo que quede sin imagen muestra un degradado en el sitio.
          </p>
        </div>
        <EstadoGuardadoLabel />
      </div>
      {error && <p className="error-text">{error}</p>}
      {!categories && !error && <p>Cargando...</p>}

      {categories && (
        <div className="gi-layout">
          <MapaHome zona={zona} estados={estados} pendientes={pendientes} onPick={elegirZona} />

          <div className="gi-editor">
            {zona === "hero" && <CarouselSlotEditor key="hero" {...slotProps(homeSlots[0])} />}
            {zona === "banner" && <CarouselSlotEditor key="banner" {...slotProps(homeSlots[1])} />}
            {zona === "cats" && (
              <CategoryTilesEditor
                categories={rootCategories}
                busySlot={busySlot}
                onSet={(cat, file) => guardar(`${cat.id}-feature`, () => addCategoryCarouselImage(cat.id, file))}
                onRemove={(cat, imageId) => guardar(`${cat.id}-feature`, () => removeCategoryCarouselImage(cat.id, imageId))}
              />
            )}
            {zona === "modal" && promoModal && (
              <PromoModalEditor
                promoModal={promoModal}
                busy={busySlot === "promo-modal"}
                onToggle={(enabled) => guardar("promo-modal", () => setPromoModalEnabled(enabled))}
                onSetImage={(file) => guardar("promo-modal", () => setPromoModalImage(file))}
                onRemoveImage={() => guardar("promo-modal", () => removePromoModalImage())}
                onSetUrl={(url) => guardar("promo-modal", () => setPromoModalUrl(url))}
              />
            )}
          </div>

          <VistaPreviaZona
            key={zona}
            zona={zona}
            heroImages={heroImages}
            bannerImages={weeklyCollectionBannerImages}
            categories={ordenarPrincipalPrimero(rootCategories)}
            promoModal={promoModal}
          />
        </div>
      )}
    </div>
  );
}

/** La categoría principal (la que contiene "perfum", si no la primera) va primero: así la ve la vista previa, igual que el home. */
function ordenarPrincipalPrimero(categories: Category[]): Category[] {
  const principal = categories.find((c) => /perfum/i.test(`${c.slug} ${c.name}`)) ?? categories[0];
  return principal ? [principal, ...categories.filter((c) => c.id !== principal.id)] : categories;
}

function BotonZona({
  id,
  titulo,
  zona,
  estado,
  onPick,
  children,
}: {
  id: Zona;
  titulo: string;
  zona: Zona;
  estado: EstadoZona;
  onPick: (z: Zona) => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`gi-zona${zona === id ? " is-active" : ""}`}
      aria-pressed={zona === id}
      aria-label={`${titulo}: ${estado.texto}`}
      onClick={() => onPick(id)}
    >
      <span className="gi-zona-head">
        <span className={`gi-dot gi-dot--${estado.nivel}`} aria-hidden="true" />
        <span className="gi-zona-title">{titulo}</span>
      </span>
      <span className="gi-zona-sub">{estado.texto}</span>
      {children}
    </button>
  );
}

/** Esquema del home: cada zona editable es un botón con su estado (punto verde/ámbar/gris); al tocarla se abre su editor. */
function MapaHome({
  zona,
  estados,
  pendientes,
  onPick,
}: {
  zona: Zona;
  estados: Record<Zona, EstadoZona>;
  pendientes: { zona: Zona; texto: string }[];
  onPick: (z: Zona) => void;
}) {
  return (
    <aside className="gi-map card" aria-label="Zonas del home">
      <p className="gi-map-title">Así se ve el home</p>
      <div className="gi-map-page">
        <div className="gi-map-bar" aria-hidden="true" />
        <BotonZona id="hero" titulo="Hero principal" zona={zona} estado={estados.hero} onPick={onPick} />
        <div className="gi-map-fixed" aria-hidden="true">
          Descuento y Ofertas (se arma solo)
        </div>
        <BotonZona id="banner" titulo="Colección de la semana" zona={zona} estado={estados.banner} onPick={onPick} />
        <BotonZona id="cats" titulo="Explora por categoría" zona={zona} estado={estados.cats} onPick={onPick}>
          <span className="gi-map-tiles" aria-hidden="true">
            <span style={{ flex: 2 }} />
            <span />
            <span />
          </span>
        </BotonZona>
        <div className="gi-map-bar" aria-hidden="true" />
      </div>
      <BotonZona id="modal" titulo="Modal promocional" zona={zona} estado={estados.modal} onPick={onPick} />

      <div className="gi-pend">
        <p className="gi-map-title">
          Pendientes
          {pendientes.length > 0 && <span className="gi-pend-count">{pendientes.length}</span>}
        </p>
        {pendientes.length === 0 ? (
          <p className="gi-pend-ok">Todo al día ✓</p>
        ) : (
          pendientes.map((p, i) => (
            <button key={i} type="button" className="gi-pend-item" onClick={() => onPick(p.zona)}>
              {p.texto}
            </button>
          ))
        )}
      </div>
    </aside>
  );
}

function Medidas({ pc, movil }: { pc: Medida; movil?: Medida }) {
  return (
    <div className="gi-chips">
      <span className="gi-chip">PC · {textoMedida(pc)} o más</span>
      {movil && <span className="gi-chip">Celular · {textoMedida(movil)} o más (opcional)</span>}
    </div>
  );
}

/** Modal promocional del sitio público: aparece con un delay (2,5s) al entrar al sitio, una sola vez
 * por imagen — localStorage guarda cuál fue la última que se vio (ver lib/promo-modal.ts), así que
 * una imagen nueva vuelve a mostrarse sola sin tener que "resetear" nada a mano. enabled en false, o
 * sin imagen cargada, no muestra nada en el sitio aunque esté prendido. */
function PromoModalEditor({
  promoModal,
  busy,
  onToggle,
  onSetImage,
  onRemoveImage,
  onSetUrl,
}: {
  promoModal: { enabled: boolean; imageUrl: string | null; url: string | null };
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onSetImage: (file: File) => void;
  onRemoveImage: () => void;
  onSetUrl: (url: string | null) => void;
}) {
  const [urlValue, setUrlValue] = useState(promoModal.url ?? "");

  useEffect(() => {
    setUrlValue(promoModal.url ?? "");
  }, [promoModal.url]);

  function commitUrl() {
    const trimmed = urlValue.trim();
    if (trimmed === (promoModal.url ?? "")) return;
    onSetUrl(trimmed || null);
  }

  return (
    <div className="card gi-panel">
      <div className="gi-panel-head">
        <div>
          <h2 className="gi-panel-title">Modal promocional</h2>
          <p className="gi-panel-hint">
            Aparece centrado sobre el sitio, con un breve retraso, una sola vez por imagen (si subes una nueva, vuelve a mostrarse). Sin imagen no se
            muestra nada aunque esté activado.
          </p>
        </div>
        <label className="gi-switch">
          <input type="checkbox" checked={promoModal.enabled} disabled={busy} onChange={(e) => onToggle(e.target.checked)} />
          {promoModal.enabled ? "Activado" : "Desactivado"}
        </label>
      </div>
      <Medidas pc={MEDIDAS.modal} />

      <div style={{ display: "flex", gap: 20, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ width: 200 }}>
          {promoModal.imageUrl ? (
            <>
              <ImagenConMedida src={imgSrc(promoModal.imageUrl)!} alt="Modal promocional" medida={MEDIDAS.modal} style={{ aspectRatio: "4 / 5" }} />
              <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
                <ZonaSubida compact disabled={busy} onFiles={(f) => onSetImage(f[0])}>
                  Cambiar
                </ZonaSubida>
                <button type="button" className="action-btn danger" disabled={busy} onClick={onRemoveImage}>
                  Quitar
                </button>
              </div>
            </>
          ) : (
            <ZonaSubida disabled={busy} onFiles={(f) => onSetImage(f[0])}>
              <strong>Arrastra la imagen aquí</strong>
              <span>o haz clic para elegirla</span>
            </ZonaSubida>
          )}
        </div>
        <div style={{ flex: 1, minWidth: 240 }}>
          <label className="cell-muted" style={{ fontSize: 12, display: "block", marginBottom: 4 }}>
            Link al hacer clic (opcional)
          </label>
          <input
            className="field"
            type="url"
            placeholder="https://…"
            value={urlValue}
            disabled={busy}
            onChange={(e) => setUrlValue(e.target.value)}
            onBlur={commitUrl}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                (e.target as HTMLInputElement).blur();
              }
            }}
            style={{ maxWidth: 380 }}
          />
        </div>
      </div>
    </div>
  );
}

function CarouselSlotEditor({
  title,
  hint,
  pc,
  movil,
  images,
  busy,
  onAddMany,
  onRemove,
  onMoveBy,
  onSetUrl,
  onSetMobileImage,
  onRemoveMobileImage,
}: {
  title: string;
  hint: string;
  pc: Medida;
  movil: Medida;
  images: CarouselImage[];
  busy: boolean;
  onAddMany: (files: File[]) => void;
  onRemove: (imageId: string) => void;
  onMoveBy: (imageId: string, direction: "up" | "down", veces: number) => void;
  onSetUrl: (imageId: string, url: string | null) => void;
  onSetMobileImage: (imageId: string, file: File) => void;
  onRemoveMobileImage: (imageId: string) => void;
}) {
  // Orden por arrastre: se agarra el asa de una fila y se suelta sobre otra (mismo esquema que el editor de historias).
  const origen = useRef<number | null>(null);
  const [destino, setDestino] = useState<number | null>(null);

  function soltar(e: DragEvent, hasta: number) {
    const desde = origen.current;
    origen.current = null;
    setDestino(null);
    if (desde === null || desde === hasta) return;
    e.preventDefault();
    onMoveBy(images[desde].id, hasta > desde ? "down" : "up", Math.abs(hasta - desde));
  }

  return (
    <div className="card gi-panel">
      <div>
        <h2 className="gi-panel-title">{title}</h2>
        <p className="gi-panel-hint">{hint}</p>
      </div>
      <Medidas pc={pc} movil={movil} />

      <ZonaSubida multiple disabled={busy} onFiles={onAddMany}>
        <strong>Arrastra imágenes aquí</strong>
        <span>o haz clic para elegir (puedes subir varias a la vez)</span>
      </ZonaSubida>

      {images.length === 0 && (
        <p className="cell-muted" style={{ fontSize: 13, margin: 0 }}>
          Sin imágenes todavía.
        </p>
      )}
      <div className="gi-rows">
        {images.map((image, index) => (
          <div
            key={image.id}
            className={`gi-row${destino === index ? " is-over" : ""}`}
            onDragOver={(e) => {
              if (origen.current === null) return;
              e.preventDefault();
              setDestino(index);
            }}
            onDrop={(e) => soltar(e, index)}
          >
            <div className="gi-row-top">
              <span
                className="gi-handle"
                draggable={!busy}
                title="Arrastra para cambiar el orden"
                aria-hidden="true"
                onDragStart={(e) => {
                  origen.current = index;
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", image.id);
                  const fila = e.currentTarget.closest(".gi-row");
                  if (fila) e.dataTransfer.setDragImage(fila, 20, 20);
                }}
                onDragEnd={() => {
                  origen.current = null;
                  setDestino(null);
                }}
              >
                ⋮⋮
              </span>
              <span className="gi-row-num">{index + 1}</span>
              <div className="gi-row-media">
                <div>
                  <p className="gi-row-label">PC</p>
                  <ImagenConMedida src={imgSrc(image.imageUrl)!} alt={`${title} ${index + 1} (PC)`} medida={pc} style={{ width: 200, aspectRatio: `${pc.w} / ${pc.h}` }} />
                </div>
                <div>
                  <p className="gi-row-label">Celular</p>
                  {image.mobileImageUrl ? (
                    <>
                      <ImagenConMedida src={imgSrc(image.mobileImageUrl)!} alt={`${title} ${index + 1} (celular)`} medida={movil} style={{ width: 120, aspectRatio: `${movil.w} / ${movil.h}` }} />
                      <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                        <ZonaSubida compact disabled={busy} onFiles={(f) => onSetMobileImage(image.id, f[0])}>
                          Cambiar
                        </ZonaSubida>
                        <button type="button" className="link-button" disabled={busy} onClick={() => onRemoveMobileImage(image.id)}>
                          Quitar
                        </button>
                      </div>
                    </>
                  ) : (
                    <ZonaSubida disabled={busy} onFiles={(f) => onSetMobileImage(image.id, f[0])}>
                      <span className="gi-movil-vacio" style={{ aspectRatio: `${movil.w} / ${movil.h}` }}>
                        + Subir para celular
                        <small>Usa la de PC</small>
                      </span>
                    </ZonaSubida>
                  )}
                </div>
              </div>
            </div>
            <div className="gi-row-bottom">
              <CarouselImageUrlInput image={image} busy={busy} onSave={(url) => onSetUrl(image.id, url)} />
              <div className="gi-row-actions">
                <button type="button" className="action-btn" disabled={busy || index === 0} onClick={() => onMoveBy(image.id, "up", 1)} aria-label="Mover antes" title="Mover antes">
                  ↑
                </button>
                <button
                  type="button"
                  className="action-btn"
                  disabled={busy || index === images.length - 1}
                  onClick={() => onMoveBy(image.id, "down", 1)}
                  aria-label="Mover después"
                  title="Mover después"
                >
                  ↓
                </button>
                <button type="button" className="action-btn danger" disabled={busy} onClick={() => onRemove(image.id)}>
                  Quitar
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Link opcional al que redirige la imagen en el sitio público al hacer click — se guarda al salir
 * del campo (blur) o con Enter, solo si cambió. Vacío = sin click, como era antes de este campo. */
function CarouselImageUrlInput({ image, busy, onSave }: { image: CarouselImage; busy: boolean; onSave: (url: string | null) => void }) {
  const [value, setValue] = useState(image.url ?? "");

  useEffect(() => {
    setValue(image.url ?? "");
  }, [image.url]);

  function commit() {
    const trimmed = value.trim();
    if (trimmed === (image.url ?? "")) return;
    onSave(trimmed || null);
  }

  return (
    <input
      className="field"
      type="url"
      placeholder="Link al hacer clic (opcional)"
      aria-label="Link al hacer clic"
      value={value}
      disabled={busy}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
      style={{ flex: 1, minWidth: 200 }}
    />
  );
}

/**
 * Imagen de cada categoría en el bloque "Explora por categoría" del home: una sola por categoría raíz. Subir otra
 * reemplaza la anterior; sin imagen, la tarjeta muestra un degradado azul.
 */
function CategoryTilesEditor({
  categories,
  busySlot,
  onSet,
  onRemove,
}: {
  categories: Category[];
  busySlot: string | null;
  onSet: (category: Category, file: File) => void;
  onRemove: (category: Category, imageId: string) => void;
}) {
  // Misma regla que el home: la principal es la que contiene "perfum" (si no, la primera).
  const principalId = (categories.find((c) => /perfum/i.test(`${c.slug} ${c.name}`)) ?? categories[0])?.id;
  return (
    <div className="card gi-panel">
      <div>
        <h2 className="gi-panel-title">Explora por categoría</h2>
        <p className="gi-panel-hint">
          Una imagen por categoría para su tarjeta del home. El nombre se muestra solo sobre la imagen, abajo: deja esa franja libre. En el celular se
          recortan los lados, así que deja el producto al centro. Subir otra imagen reemplaza la anterior.
        </p>
      </div>
      <div className="gi-chips">
        <span className="gi-chip">Principal · {textoMedida(MEDIDAS.catPrincipal)} o más</span>
        <span className="gi-chip">Las demás · {textoMedida(MEDIDAS.catOtra)} o más</span>
      </div>
      <div className="gi-tiles">
        {categories.map((cat) => {
          const imagen = cat.carouselImages[0] ?? null;
          const busy = busySlot === `${cat.id}-feature`;
          const principal = cat.id === principalId;
          const medida = principal ? MEDIDAS.catPrincipal : MEDIDAS.catOtra;
          return (
            <div key={cat.id} className="gi-tile" style={{ width: principal ? 300 : 240 }}>
              <p className="gi-tile-name">
                {cat.name} <span className="cell-muted">{principal ? "· principal" : ""}</span>
              </p>
              {imagen ? (
                <ImagenConMedida src={imgSrc(imagen.imageUrl)!} alt={cat.name} medida={medida} style={{ aspectRatio: `${medida.w} / ${medida.h}` }} />
              ) : (
                <div className="gi-thumb gi-thumb--vacio" style={{ aspectRatio: `${medida.w} / ${medida.h}` }}>
                  Sin imagen (se usa un degradado)
                </div>
              )}
              <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6 }}>
                <ZonaSubida compact disabled={busy} onFiles={(f) => onSet(cat, f[0])}>
                  {imagen ? "Cambiar" : "Subir imagen"}
                </ZonaSubida>
                {imagen && (
                  <button type="button" className="action-btn danger" disabled={busy} onClick={() => onRemove(cat, imagen.id)}>
                    Quitar
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
