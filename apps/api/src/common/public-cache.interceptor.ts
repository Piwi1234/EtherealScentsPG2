import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import type { Response } from "express";
import type { Observable } from "rxjs";

/**
 * Cache-Control corto para las lecturas públicas del catálogo (sin usuario ni datos por sesión): el
 * navegador reutiliza la respuesta unos segundos y, pasado ese tiempo, la sirve mientras pide una
 * nueva en segundo plano. Un cambio hecho en gestión se ve en menos de ~15 s (hasta ~1 min con el
 * refresco en segundo plano). Solo se aplica a las rutas donde se registra con @UseInterceptors.
 */
@Injectable()
export class PublicCacheInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = context.switchToHttp().getResponse<Response>();
    res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=45");
    return next.handle();
  }
}
