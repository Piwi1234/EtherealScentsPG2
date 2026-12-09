import { useRef } from "react";
import type { TouchEvent } from "react";

const SWIPE_THRESHOLD_PX = 40;

/**
 * Swipe táctil horizontal para carruseles con flechas: devuelve los handlers para el contenedor.
 * Solo guarda el punto inicial (touchstart) y lo compara al soltar (touchend), sin preventDefault,
 * así no se pelea con el scroll vertical de la página; ignora gestos más verticales que horizontales.
 * Mismo criterio que ImageCarousel.
 */
export function useSwipe(onPrev: () => void, onNext: () => void) {
  const startRef = useRef<{ x: number; y: number } | null>(null);

  return {
    onTouchStart(e: TouchEvent) {
      startRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    },
    onTouchEnd(e: TouchEvent) {
      const start = startRef.current;
      startRef.current = null;
      if (!start) return;
      const dx = e.changedTouches[0].clientX - start.x;
      const dy = e.changedTouches[0].clientY - start.y;
      if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) return;
      if (dx < 0) onNext();
      else onPrev();
    },
  };
}
