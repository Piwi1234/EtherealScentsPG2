"use client";

import { useEffect, useState, type ReactNode } from "react";

export type PfTab = { id: string; label: string; badge?: string | number; warn?: boolean; content: ReactNode };

/**
 * Pestañas de una proforma larga: cada sección en su pestaña en vez de apilarlas todas. Se mantienen montadas
 * (solo se ocultan) para no perder lo que cada sección tiene cargado, y la pestaña queda en la URL (?tab=).
 */
export function ProformaTabs({ tabs, inicial }: { tabs: PfTab[]; inicial?: string }) {
  const [activa, setActiva] = useState(inicial ?? tabs[0]?.id ?? "");

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && tabs.some((x) => x.id === t)) setActiva(t);
    // Solo al montar: después manda el estado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function elegir(id: string) {
    setActiva(id);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", id);
    window.history.replaceState(null, "", url);
  }

  const actual = tabs.some((t) => t.id === activa) ? activa : tabs[0]?.id;
  return (
    <div className="pf-tabs-wrap">
      <div className="pf-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`pf-tab-${t.id}`} aria-selected={t.id === actual} aria-controls={`pf-panel-${t.id}`} className={`pf-tab${t.id === actual ? " on" : ""}`} onClick={() => elegir(t.id)}>
            {t.label}
            {t.badge !== undefined && <span className={`pf-tab-badge${t.warn ? " warn" : ""}`}>{t.badge}</span>}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`pf-panel-${t.id}`} aria-labelledby={`pf-tab-${t.id}`} hidden={t.id !== actual}>
          {t.content}
        </div>
      ))}
    </div>
  );
}
