import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from "@nestjs/common";
import { Rol } from "@app/database";
import { map } from "rxjs";

/** Campos de costo/utilidad que solo ve un ADMIN: el costo con el que se armó el precio de cada línea y la utilidad del catálogo. */
const CAMPOS_SOLO_ADMIN = new Set(["costoUnitarioUsd", "utility"]);

function sinCampos(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(sinCampos);
  // Solo objetos planos: los Decimal/Date de Prisma son instancias de clase y se dejan tal cual.
  if (valor !== null && typeof valor === "object" && Object.getPrototypeOf(valor) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(valor as Record<string, unknown>)
        .filter(([clave]) => !CAMPOS_SOLO_ADMIN.has(clave))
        .map(([clave, v]) => [clave, sinCampos(v)]),
    );
  }
  return valor;
}

/**
 * Las respuestas de proformas llevan el costo de cada línea y la utilidad de cada variante (para la columna «Utilidad» de las notas
 * Mayorista): se quitan para cualquier usuario que no sea ADMIN.
 */
@Injectable()
export class OcultarCostosInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const user = context.switchToHttp().getRequest<{ user?: { rol?: Rol } }>().user;
    return user?.rol === Rol.ADMIN ? next.handle() : next.handle().pipe(map(sinCampos));
  }
}
