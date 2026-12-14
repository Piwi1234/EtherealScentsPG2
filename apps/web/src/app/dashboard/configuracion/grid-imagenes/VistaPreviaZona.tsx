"use client";

import { useState } from "react";
import type { CarouselImage, Category } from "../../../../lib/types";
import { imgSrc } from "./medidas";

type Dispositivo = "pc" | "movil";
export type ZonaPrevia = "hero" | "banner" | "cats" | "modal";

/**
 * Vista previa de la zona que se está editando, con la imagen real en la proporción real que tiene en el home (PC o móvil).
 * Es un esquema de la sección —no el home entero—: sirve para ver el recorte antes de subir otra imagen.
 */
export function VistaPreviaZona({
  zona,
  heroImages,
  bannerImages,
  categories,
  promoModal,
}: {
  zona: ZonaPrevia;
  heroImages: CarouselImage[];
  bannerImages: CarouselImage[];
  categories: Category[];
  promoModal: { enabled: boolean; imageUrl: string | null } | null;
}) {
  const [dispositivo, setDispositivo] = useState<Dispositivo>("pc");
  const [indice, setIndice] = useState(0);
  const movil = dispositivo === "movil";

  const lista = zona === "hero" ? heroImages : zona === "banner" ? bannerImages : [];
  const actual = lista[Math.min(indice, Math.max(lista.length - 1, 0))] ?? null;
  const urlActual = actual ? (movil && actual.mobileImageUrl ? actual.mobileImageUrl : actual.imageUrl) : null;
  const usaLaDePc = movil && actual !== null && !actual.mobileImageUrl;

  return (
    <aside className="card gi-prev" aria-label="Vista previa">
      <div className="gi-prev-head">
        <span className="gi-prev-title">Vista previa</span>
        <div className="gi-seg" role="group" aria-label="Dispositivo">
          <button type="button" className={!movil ? "is-active" : undefined} aria-pressed={!movil} onClick={() => setDispositivo("pc")}>
            PC
          </button>
          <button type="button" className={movil ? "is-active" : undefined} aria-pressed={movil} onClick={() => setDispositivo("movil")}>
            Celular
          </button>
        </div>
      </div>

      <div className="gi-prev-stage">
        <div className={`gi-prev-frame${movil ? " is-movil" : ""}`}>
          <div className="gi-prev-nav" aria-hidden="true" />

          {(zona === "hero" || zona === "banner") && (
            <>
              <div
                className="gi-prev-img"
                style={{ aspectRatio: zona === "hero" ? (movil ? "4 / 3" : "2400 / 816") : movil ? "4 / 3" : "4 / 1" }}
              >
                {urlActual ? <img src={imgSrc(urlActual)!} alt="Vista previa de la imagen" /> : <span>Sin imagen: se ve un degradado</span>}
              </div>
              <div className="gi-prev-fake" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            </>
          )}

          {zona === "cats" && (
            <div className={`gi-prev-cats${movil ? " is-movil" : ""}`}>
              {categories.map((cat, i) => {
                const imagen = cat.carouselImages[0]?.imageUrl ?? null;
                const principal = i === 0;
                return (
                  <div key={cat.id} className={`gi-prev-cat${principal ? " is-principal" : ""}`} style={{ aspectRatio: principal ? "7 / 6" : "16 / 9" }}>
                    {imagen && <img src={imgSrc(imagen)!} alt="" />}
                    <span>{cat.name}</span>
                  </div>
                );
              })}
            </div>
          )}

          {zona === "modal" && (
            <div className="gi-prev-modal">
              {promoModal?.imageUrl ? (
                <div className="gi-prev-modal-card" style={{ aspectRatio: "4 / 5" }}>
                  <img src={imgSrc(promoModal.imageUrl)!} alt="Vista previa del modal" />
                </div>
              ) : (
                <span className="gi-prev-modal-vacio">Sin imagen: no se muestra nada</span>
              )}
              {promoModal?.imageUrl && !promoModal.enabled && <span className="gi-prev-aviso">Desactivado: no se muestra en el sitio</span>}
            </div>
          )}
        </div>
      </div>

      {lista.length > 1 && (
        <div className="gi-prev-dots" role="group" aria-label="Imagen a ver">
          {lista.map((img, i) => (
            <button key={img.id} type="button" className={i === indice ? "is-active" : undefined} aria-pressed={i === indice} onClick={() => setIndice(i)}>
              {i + 1}
            </button>
          ))}
        </div>
      )}
      {usaLaDePc && <p className="gi-prev-nota">Esta imagen no tiene versión para celular: se usa la de PC, recortada a 4:3.</p>}
      {zona === "cats" && movil && <p className="gi-prev-nota">En el celular las tarjetas se recortan a los lados.</p>}
    </aside>
  );
}
