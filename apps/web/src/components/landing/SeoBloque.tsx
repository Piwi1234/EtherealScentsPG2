import Link from "next/link";
import { SeoDesplegable } from "./SeoDesplegable";

/**
 * Bloque de contenido para buscadores al pie de las páginas de categoría y de marca: título (h2), párrafos, enlaces a
 * páginas relacionadas y preguntas frecuentes. El texto viene de Gestión (párrafos separados por una línea en blanco).
 */
export function SeoBloque({
  titulo,
  texto,
  enlaces,
  enlacesTitulo,
  faq,
  desplegable = false,
}: {
  titulo: string;
  texto: string;
  enlaces?: { href: string; label: string }[];
  enlacesTitulo?: string;
  faq?: { pregunta: string; respuesta: string }[] | null;
  /** Texto recogido por defecto (un <details>: el contenido sigue en el HTML para buscadores) en vez de un bloque siempre visible. */
  desplegable?: boolean;
}) {
  const parrafos = texto.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const contenido = (
    <>
      {parrafos.map((p, i) => (
        <p key={i} className="landing-seo-texto">
          {p}
        </p>
      ))}
      {enlaces && enlaces.length > 0 && (
        <div className="landing-seo-enlaces">
          {enlacesTitulo && <span className="landing-seo-enlaces-titulo">{enlacesTitulo}</span>}
          {enlaces.map((e) => (
            <Link key={e.href} href={e.href} className="landing-seo-enlace">
              {e.label}
            </Link>
          ))}
        </div>
      )}
    </>
  );

  if (desplegable) {
    return (
      <section className="landing-seo landing-seo--desplegable">
        <div className="landing-container landing-seo-inner">
          <SeoDesplegable titulo={titulo}>{contenido}</SeoDesplegable>
        </div>
      </section>
    );
  }

  return (
    <section className="landing-section landing-seo">
      <div className="landing-container landing-seo-inner">
        <h2 className="landing-seo-titulo">{titulo}</h2>
        {parrafos.map((p, i) => (
          <p key={i} className="landing-seo-texto">
            {p}
          </p>
        ))}
        {enlaces && enlaces.length > 0 && (
          <div className="landing-seo-enlaces">
            {enlacesTitulo && <span className="landing-seo-enlaces-titulo">{enlacesTitulo}</span>}
            {enlaces.map((e) => (
              <Link key={e.href} href={e.href} className="landing-seo-enlace">
                {e.label}
              </Link>
            ))}
          </div>
        )}
        {faq && faq.length > 0 && (
          <div className="landing-seo-faq">
            <h3 className="landing-seo-faq-titulo">Preguntas frecuentes</h3>
            {faq.map((f) => (
              <details key={f.pregunta} className="landing-seo-faq-item">
                <summary>{f.pregunta}</summary>
                <p>{f.respuesta}</p>
              </details>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
