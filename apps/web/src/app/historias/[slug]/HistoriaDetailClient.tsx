"use client";

import { useState } from "react";
import Link from "next/link";
import { HISTORIA_CATEGORIA_LABELS, historiaImageSrc } from "../../../lib/historia-display";
import type { HistoriaDetalle, HistoriaResumen } from "../../../lib/types";
import { LandingNavbar } from "../../../components/landing/LandingNavbar";
import { LandingFooter } from "../../../components/landing/LandingFooter";
import { HistoriaCuerpo } from "./HistoriaCuerpo";
import { HistoriaSugerenciaSection } from "./HistoriaSugerenciaSection";

// Iría bueno importar SITE_ORIGIN de layout.tsx (como hace page.tsx, el server component de al
// lado) pero ESTE archivo es "use client" — ese import arrastra todo layout.tsx al bundle del
// cliente, generateMetadata (server-only) incluido, y rompe el build. Mismo valor, repetido nomás.
const SITE_ORIGIN = "https://www.etherealscents-bo.com";

function slugTitulo(historia: HistoriaResumen): string {
  return historia.bloques[0]?.texto1 || historia.titulo;
}

export function HistoriaDetailClient({
  historia,
  anterior,
  siguiente,
}: {
  historia: HistoriaDetalle;
  anterior: HistoriaResumen | null;
  siguiente: HistoriaResumen | null;
}) {
  const [copied, setCopied] = useState(false);

  const portada = historia.bloques.find((b) => b.orden === 0) ?? historia.bloques[0];
  const relacionadas = historia.relacionadas.map((r) => r.historiaB);

  // Antes usaba window.location.href en el cliente (y este mismo fallback solo en el server) —
  // daba un mismatch de hidratación apenas React comparaba el href del botón de WhatsApp entre
  // ambos renders. La URL de esta página ya es predecible (sin query params que conservar), así
  // que alcanza con construirla siempre igual en los dos lados.
  const url = `${SITE_ORIGIN}/historias/${historia.slug}`;
  const title = portada?.texto1 || historia.titulo;

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard puede no estar disponible (http sin TLS, permisos) — sin feedback de error, no es crítico.
    }
  }

  return (
    <div className="landing-page">
      <LandingNavbar variant="dark" overlay={false} />

      <div className="landing-breadcrumb-bar">
        <div className="landing-container">
          <p className="landing-breadcrumb">
            <Link href="/home">Inicio</Link>
            <span>/</span>
            <Link href="/historias">Historias</Link>
            <span>/</span>
            <span className="landing-breadcrumb-current">{title}</span>
          </p>
        </div>
      </div>

      <HistoriaCuerpo historia={historia} />

      <HistoriaSugerenciaSection historia={historia} />

      {relacionadas.length > 0 && (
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
      )}

      <section className="landing-historia-nav">
        <div className="landing-container landing-historia-nav-inner">
          {anterior ? (
            <Link href={`/historias/${anterior.slug}`}>
              <p className="landing-historia-nav-label">← Historia anterior</p>
              <p className="landing-historia-nav-title">{slugTitulo(anterior)}</p>
            </Link>
          ) : (
            <div />
          )}

          <div className="landing-historia-nav-actions">
            <a
              className="landing-btn landing-btn-primary"
              href={`https://wa.me/?text=${encodeURIComponent(`${title} — ${url}`)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              Compartir por WhatsApp
            </a>
            <button type="button" className="landing-btn landing-btn-outline-dark" onClick={handleCopyLink}>
              {copied ? "¡Copiado!" : "Copiar enlace"}
            </button>
          </div>

          {siguiente ? (
            <Link href={`/historias/${siguiente.slug}`} style={{ textAlign: "right" }}>
              <p className="landing-historia-nav-label">Siguiente historia →</p>
              <p className="landing-historia-nav-title">{slugTitulo(siguiente)}</p>
            </Link>
          ) : (
            <div style={{ textAlign: "right" }}>
              <p className="landing-historia-nav-label">SIGUIENTE HISTORIA →</p>
              <p className="landing-historia-nav-title landing-historia-nav-title--muted">Próximamente</p>
            </div>
          )}
        </div>
      </section>

      <LandingFooter />
    </div>
  );
}
