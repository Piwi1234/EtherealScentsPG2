/** Aviso de la campaña: «Envoltorio de regalo disponible en tu pedido» (se activa por campaña en Gestión → Campañas). */
export function AvisoRegaloCampana({ claro = false }: { claro?: boolean }) {
  return (
    <p className={`campana-regalo${claro ? " campana-regalo--claro" : ""}`}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="8" width="18" height="13" rx="1" />
        <path d="M12 8v13M3 12h18M12 8c-3-5-7-3-5 0M12 8c3-5 7-3 5 0" />
      </svg>
      <span>Envoltorio de regalo disponible en tu pedido</span>
    </p>
  );
}
