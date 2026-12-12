"use client";

import Link from "next/link";
import { HISTORIA_CATEGORIA_LABELS, historiaImageSrc } from "../../../lib/historia-display";
import type { HistoriaResumen } from "../../../lib/types";

function slugTitulo(historia: HistoriaResumen): string {
  return historia.bloques[0]?.texto1 || historia.titulo;
}

/** "Historias relacionadas": compartida por la página pública y la vista previa del editor. */
export function HistoriaRelacionadas({ relacionadas }: { relacionadas: HistoriaResumen[] }) {
  if (relacionadas.length === 0) return null;
  return (
      <section className="landing-historia-related" style={{ background: "var(--es-bg)" }}>
        <div className="landing-container">
          <p className="landing-eyebrow">Sigue explorando</p>
          <h2 className="landing-section-title">Historias relacionadas</h2>
          <div className="landing-historia-related-grid" style={{ marginTop: 32 }}>
            {relacionadas.map((rel) => (
              <Link key={rel.id} href={`/historias/${rel.slug}`} className="landing-historia-related-card">
                <div className="landing-historia-card-image-wrap">
                  {historiaImageSrc(rel.bloques[0]?.imageUrl ?? null) && (
                    <img
                      className="landing-historia-card-image"
                      src={historiaImageSrc(rel.bloques[0]?.imageUrl ?? null)!}
                      alt={slugTitulo(rel)}
                    />
                  )}
                </div>
                <p className="landing-historia-related-category">
                  {rel.categorias.map((c) => HISTORIA_CATEGORIA_LABELS[c.categoria]).join(" · ")}
                </p>
                <p className="landing-historia-card-title">{slugTitulo(rel)}</p>
              </Link>
            ))}
          </div>
          <Link href="/historias" className="landing-historia-text-link">
            Ver todas las historias →
          </Link>
        </div>
      </section>
  );
}
