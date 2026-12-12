import { HISTORIA_CATEGORIA_LABELS, HistoriaBloqueImage, historiaParagraphs, renderHistoriaInline } from "../../../lib/historia-display";
import type { HistoriaDetalle } from "../../../lib/types";

/** Portada, índice y capítulos de una historia. Lo comparten la página pública y la vista previa de Gestión, así la vista previa
 * siempre se ve igual que lo publicado. Hay que renderizarlo dentro de un contenedor `.landing-page`. */
export function HistoriaCuerpo({ historia }: { historia: HistoriaDetalle }) {
  const portada = historia.bloques.find((b) => b.orden === 0) ?? historia.bloques[0];
  const capitulos = historia.bloques.filter((b) => b.orden !== 0).sort((a, b) => a.orden - b.orden);
  const title = portada?.texto1 || historia.titulo;

  return (
    <>
      <section className="landing-section" style={{ paddingBottom: 0 }}>
        <div className="landing-container">
          <div className="landing-historia-split landing-historia-split--on-surface">
            <div className="landing-historia-split-text">
              <p className="landing-historia-eyebrow">
                <span className="landing-historia-eyebrow-label">PORTADA · EL ORIGEN</span>
                <span className="landing-historia-eyebrow-sep">——</span>
                <span className="landing-historia-eyebrow-meta">
                  {historia.categorias.map((c) => HISTORIA_CATEGORIA_LABELS[c.categoria]).join(" · ")}
                </span>
              </p>
              <h1 className="landing-historia-title" style={{ fontSize: 46 }}>
                {title}
              </h1>
              {portada?.texto2 && <p className="landing-historia-name" style={{ fontSize: 21 }}>{portada.texto2}</p>}
              {portada?.texto3 && <p className="landing-historia-tagline" style={{ fontSize: 19 }}>{portada.texto3}</p>}
              <div className="landing-historia-body" style={{ fontSize: 17 }}>
                {historiaParagraphs(portada?.texto4 ?? null).map((p, i) => (
                  <p key={i}>{renderHistoriaInline(p)}</p>
                ))}
              </div>
            </div>
            <div className="landing-historia-split-image-wrap">
              <HistoriaBloqueImage
                imageUrl={portada?.imageUrl ?? null}
                mobileImageUrl={portada?.mobileImageUrl ?? null}
                alt={title}
                className="landing-historia-split-image"
              />
              <div className="landing-historia-split-fade" />
            </div>
          </div>
        </div>
      </section>

      {capitulos.length > 0 && (
        <section className="landing-historia-toc">
          <div className="landing-container landing-historia-toc-inner">
            <span className="landing-historia-toc-label">EN ESTA HISTORIA</span>
            {capitulos.map((cap, i) => (
              <a key={cap.id} href={`#capitulo-${i + 1}`}>
                <span className="landing-historia-toc-number">{String(i + 1).padStart(2, "0")}</span>
                {cap.texto1 || `Capítulo ${i + 1}`}
              </a>
            ))}
          </div>
        </section>
      )}

      {capitulos.map((cap, i) => (
        <section
          id={`capitulo-${i + 1}`}
          key={cap.id}
          className="landing-historia-chapter"
          style={{ background: i % 2 === 0 ? "var(--es-surface)" : "var(--es-bg)" }}
        >
          <div className="landing-container">
            <div className={`landing-historia-split${i % 2 === 1 ? " landing-historia-split--reverse" : ""}${i % 2 === 0 ? " landing-historia-split--on-surface" : ""}`}>
              <div className="landing-historia-split-text">
                <p className="landing-historia-eyebrow">
                  <span className="landing-historia-eyebrow-label">{String(i + 1).padStart(2, "0")}</span>
                  <span className="landing-historia-eyebrow-sep">——</span>
                  <span className="landing-historia-eyebrow-meta">{(cap.texto1 || "").toUpperCase()}</span>
                </p>
                <h2 className="landing-historia-title" style={{ fontSize: 32 }}>
                  {cap.texto1}
                </h2>
                {cap.texto2 && <p className="landing-historia-name">{cap.texto2}</p>}
                {cap.texto3 && <p className="landing-historia-tagline">{cap.texto3}</p>}
                <div className="landing-historia-body">
                  {historiaParagraphs(cap.texto4).map((p, pi) => (
                    <p key={pi}>{renderHistoriaInline(p)}</p>
                  ))}
                </div>
              </div>
              <div className="landing-historia-split-image-wrap">
                <HistoriaBloqueImage
                  imageUrl={cap.imageUrl}
                  mobileImageUrl={cap.mobileImageUrl}
                  alt={cap.texto1 ?? ""}
                  className="landing-historia-split-image"
                />
                <div className="landing-historia-split-fade" />
              </div>
            </div>
          </div>
        </section>
      ))}
    </>
  );
}
