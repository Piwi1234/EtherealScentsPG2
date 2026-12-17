import { selectTipoCambioLote, tipoCambioDeLote } from "../almacenes/lote-tipo-cambio";
import { Injectable } from "@nestjs/common";
import { EstadoCuentaPorCobrar, EstadoEnvio, EstadoProforma, NaturalezaMovimiento, OrigenAsignacion, TipoProforma, UnidadVariante } from "@app/database";
import { PrismaService } from "../../common/prisma.service";

// Solo cuentan como "reales" las proformas aprobadas o completadas — ni borrador (todavía no pasó
// nada) ni anulada (se deshizo). Mismo criterio en toda esta clase.
const ESTADOS_REALES = [EstadoProforma.APROBADA, EstadoProforma.COMPLETADA];

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Primer día del mes, `meses` atrás (incluyendo el actual) — ej. meses=12 arranca hace 11 meses. */
function monthsAgoStart(meses: number): Date {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  d.setMonth(d.getMonth() - (meses - 1));
  return d;
}

function fillMonths(from: Date, meses: number, data: Map<string, number>): { mes: string; total: number }[] {
  const result: { mes: string; total: number }[] = [];
  const d = new Date(from);
  for (let i = 0; i < meses; i++) {
    const key = monthKey(d);
    result.push({ mes: key, total: round2(data.get(key) ?? 0) });
    d.setMonth(d.getMonth() + 1);
  }
  return result;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /** Ventas mensuales en Bs (opcionalmente filtrado por empresa) — últimos `meses` meses. */
  async ventasMensuales(empresaId: string | undefined, meses: number) {
    const from = monthsAgoStart(meses);
    const detalles = await this.prisma.proformaDetalle.findMany({
      where: {
        proforma: { tipo: TipoProforma.VENTA, estado: { in: ESTADOS_REALES }, fecha: { gte: from }, empresaId },
      },
      select: { subtotal: true, proforma: { select: { fecha: true } } },
    });
    const byMonth = new Map<string, number>();
    for (const d of detalles) {
      const key = monthKey(d.proforma.fecha);
      byMonth.set(key, (byMonth.get(key) ?? 0) + Number(d.subtotal));
    }
    return fillMonths(from, meses, byMonth);
  }

  /** Compras mensuales en Bs — los montos de compra se cargan en $ (precioCompra + costos), se
   * convierten con el tipo de cambio propio de CADA proforma de compra (tipoCambioProf), no el del
   * sistema (así no cambian retroactivamente si el tipo de cambio general se actualiza después). */
  async comprasMensuales(empresaId: string | undefined, meses: number) {
    const from = monthsAgoStart(meses);
    const detalles = await this.prisma.proformaDetalle.findMany({
      where: {
        proforma: { tipo: TipoProforma.COMPRA, estado: { in: ESTADOS_REALES }, fecha: { gte: from }, empresaId },
      },
      select: { subtotal: true, proforma: { select: { fecha: true, tipoCambioProf: true } } },
    });
    const byMonth = new Map<string, number>();
    for (const d of detalles) {
      const tc = Number(d.proforma.tipoCambioProf ?? 0);
      const key = monthKey(d.proforma.fecha);
      byMonth.set(key, (byMonth.get(key) ?? 0) + Number(d.subtotal) * tc);
    }
    return fillMonths(from, meses, byMonth);
  }

  /** Cantidad de productos por categoría (la propia del producto, no la raíz). */
  async productosPorCategoria() {
    const products = await this.prisma.product.findMany({ select: { category: { select: { id: true, name: true } } } });
    const byCategory = new Map<string, { categoriaId: string; categoria: string; total: number }>();
    for (const p of products) {
      const existing = byCategory.get(p.category.id);
      if (existing) existing.total += 1;
      else byCategory.set(p.category.id, { categoriaId: p.category.id, categoria: p.category.name, total: 1 });
    }
    return Array.from(byCategory.values()).sort((a, b) => b.total - a.total);
  }

  /**
   * Stock en unidades por categoría (la propia del producto, igual que "Productos por categoría"), sumando todos los almacenes:
   * físico = disponible + reservado; "en tránsito" aparte (todavía no es físico). Las variantes de decants (unidad ML) no se mezclan
   * con las unidades — su stock son ml — y se devuelven aparte en `decantsMl`.
   */
  async stockPorCategoria() {
    const filas = await this.prisma.stock.findMany({
      select: {
        cantidadFisica: true,
        cantidadReservada: true,
        cantidadEnTransito: true,
        variante: { select: { unidad: true, product: { select: { category: { select: { id: true, name: true } } } } } },
      },
    });
    const porCategoria = new Map<string, { categoriaId: string; categoria: string; fisico: number; disponible: number; reservado: number; enTransito: number }>();
    const decantsMl = { fisico: 0, disponible: 0, reservado: 0 };
    for (const f of filas) {
      if (f.variante.unidad === UnidadVariante.ML) {
        decantsMl.fisico += f.cantidadFisica;
        decantsMl.reservado += f.cantidadReservada;
        decantsMl.disponible += f.cantidadFisica - f.cantidadReservada;
        continue;
      }
      const cat = f.variante.product.category;
      const actual = porCategoria.get(cat.id) ?? { categoriaId: cat.id, categoria: cat.name, fisico: 0, disponible: 0, reservado: 0, enTransito: 0 };
      actual.fisico += f.cantidadFisica;
      actual.reservado += f.cantidadReservada;
      actual.disponible += f.cantidadFisica - f.cantidadReservada;
      actual.enTransito += f.cantidadEnTransito;
      porCategoria.set(cat.id, actual);
    }
    const categorias = Array.from(porCategoria.values())
      .filter((c) => c.fisico > 0 || c.enTransito > 0)
      .sort((a, b) => b.fisico - a.fisico || b.enTransito - a.enTransito);
    const totales = categorias.reduce(
      (t, c) => ({ fisico: t.fisico + c.fisico, disponible: t.disponible + c.disponible, reservado: t.reservado + c.reservado, enTransito: t.enTransito + c.enTransito }),
      { fisico: 0, disponible: 0, reservado: 0, enTransito: 0 },
    );
    return { categorias, totales, decantsMl };
  }

  async proformasAprobadas(from: Date, to: Date) {
    return this.prisma.proforma.count({ where: { estado: EstadoProforma.APROBADA, fecha: { gte: from, lte: to } } });
  }

  async proformasCompletadasPorMes(from: Date, to: Date) {
    const proformas = await this.prisma.proforma.findMany({
      where: { estado: EstadoProforma.COMPLETADA, fecha: { gte: from, lte: to } },
      select: { fecha: true },
    });
    const byMonth = new Map<string, number>();
    for (const p of proformas) {
      const key = monthKey(p.fecha);
      byMonth.set(key, (byMonth.get(key) ?? 0) + 1);
    }
    return Array.from(byMonth.entries())
      .map(([mes, total]) => ({ mes, total }))
      .sort((a, b) => a.mes.localeCompare(b.mes));
  }

  async ventasPorCategoria(from: Date, to: Date) {
    const detalles = await this.prisma.proformaDetalle.findMany({
      where: { proforma: { tipo: TipoProforma.VENTA, estado: { in: ESTADOS_REALES }, fecha: { gte: from, lte: to } } },
      select: { subtotal: true, variante: { select: { product: { select: { category: { select: { id: true, name: true } } } } } } },
    });
    const byCategory = new Map<string, { categoria: string; total: number }>();
    for (const d of detalles) {
      const cat = d.variante.product.category;
      const val = Number(d.subtotal);
      const existing = byCategory.get(cat.id);
      if (existing) existing.total += val;
      else byCategory.set(cat.id, { categoria: cat.name, total: val });
    }
    return Array.from(byCategory.values())
      .map((c) => ({ ...c, total: round2(c.total) }))
      .sort((a, b) => b.total - a.total);
  }

  /**
   * Productos más vendidos agrupados por categoría de primer nivel (la raíz de la que cuelga la categoría del producto), en unidades
   * y Bs. Cuenta ventas aprobadas o completadas (igual que el resto del dashboard) y deja afuera los decants (sus líneas van en ml).
   * Sin rango, todo el tiempo. Cada categoría trae hasta 100 productos por unidades más los 100 primeros por monto; la pantalla reordena.
   */
  async masVendidosPorCategoria(rango: { from: Date | null; to: Date | null }) {
    const [categorias, detalles] = await Promise.all([
      this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } }),
      this.prisma.proformaDetalle.findMany({
        where: {
          presentacionVentaId: null,
          proforma: {
            tipo: TipoProforma.VENTA,
            estado: { in: ESTADOS_REALES },
            ...(rango.from && rango.to ? { fecha: { gte: rango.from, lt: rango.to } } : {}),
          },
        },
        select: {
          cantidad: true,
          subtotal: true,
          variante: { select: { product: { select: { id: true, name: true, categoryId: true, brand: { select: { name: true } } } } } },
        },
      }),
    ]);
    const porId = new Map(categorias.map((c) => [c.id, c]));
    const raiz = (id: string) => {
      let actual = porId.get(id);
      for (let i = 0; actual?.parentId && i < 10; i++) actual = porId.get(actual.parentId) ?? actual;
      return actual;
    };
    type Fila = { productoId: string; producto: string; marca: string | null; unidades: number; total: number };
    const porCategoria = new Map<string, { categoriaId: string; categoria: string; unidades: number; total: number; productos: Map<string, Fila> }>();
    for (const d of detalles) {
      const p = d.variante.product;
      const cat = raiz(p.categoryId);
      if (!cat) continue;
      const g = porCategoria.get(cat.id) ?? { categoriaId: cat.id, categoria: cat.name, unidades: 0, total: 0, productos: new Map<string, Fila>() };
      const fila = g.productos.get(p.id) ?? { productoId: p.id, producto: p.name, marca: p.brand?.name ?? null, unidades: 0, total: 0 };
      fila.unidades += d.cantidad;
      fila.total += Number(d.subtotal);
      g.productos.set(p.id, fila);
      g.unidades += d.cantidad;
      g.total += Number(d.subtotal);
      porCategoria.set(cat.id, g);
    }
    return Array.from(porCategoria.values())
      .map((g) => ({
        categoriaId: g.categoriaId,
        categoria: g.categoria,
        unidades: g.unidades,
        total: round2(g.total),
        productos: (() => {
          const todos = Array.from(g.productos.values()).map((f) => ({ ...f, total: round2(f.total) }));
          const porUnidades = [...todos].sort((a, b) => b.unidades - a.unidades || b.total - a.total).slice(0, 100);
          const porMonto = [...todos].sort((a, b) => b.total - a.total || b.unidades - a.unidades).slice(0, 100);
          return Array.from(new Map([...porUnidades, ...porMonto].map((f) => [f.productoId, f])).values());
        })(),
      }))
      .sort((a, b) => b.unidades - a.unidades);
  }

  /**
   * Ingresos y gastos por tipo de movimiento, agrupados por cuenta (moneda; no se convierten entre sí). Suma todas las carteras de la
   * cuenta y junta los tipos por nombre. Los traspasos no cuentan (mueven plata propia entre carteras). Los movimientos de ventas sin
   * tipo manual se muestran como "Cobros de ventas" (ingreso) o "Devoluciones de ventas" (gasto). Con mes, trae también los totales
   * del mes anterior para comparar.
   */
  async finanzasPorTipo(rango: { from: Date | null; to: Date | null }, carteraId?: string) {
    const monedas = ["BS", "USD", "USDT", "GS", "CLP"] as const;
    const leer = (r: { from: Date | null; to: Date | null }) =>
      this.prisma.movimientoCartera.findMany({
        where: { traspasoId: null, ...(r.from && r.to ? { fecha: { gte: r.from, lt: r.to } } : {}) },
        select: { monto: true, naturaleza: true, proformaId: true, carteraId: true, tipoMovimiento: { select: { nombre: true } }, cartera: { select: { moneda: true, nombre: true } } },
      });
    const mesAnterior = rango.from && rango.to ? { from: new Date(rango.from.getFullYear(), rango.from.getMonth() - 1, 1), to: rango.from } : null;
    const [todos, todosAnteriores, carterasDb] = await Promise.all([
      leer(rango),
      mesAnterior ? leer(mesAnterior) : Promise.resolve(null),
      this.prisma.cartera.findMany({ select: { id: true, nombre: true, moneda: true, activo: true }, orderBy: { nombre: "asc" } }),
    ]);
    // Con carteraId, solo la cuenta (moneda) de esa cartera se limita a ella; las demás cuentas quedan completas.
    const monedaFiltrada = carterasDb.find((c) => c.id === carteraId)?.moneda ?? null;
    const aplica = (m: (typeof todos)[number]) => !carteraId || m.cartera.moneda !== monedaFiltrada || m.carteraId === carteraId;
    const movimientos = todos.filter(aplica);
    const anteriores = todosAnteriores ? todosAnteriores.filter(aplica) : null;

    const nombreDelTipo = (m: (typeof movimientos)[number]) =>
      m.tipoMovimiento?.nombre.trim() ||
      (m.proformaId ? (m.naturaleza === NaturalezaMovimiento.INGRESO ? "Cobros de ventas" : "Devoluciones de ventas") : "Sin tipo");

    return monedas.map((moneda) => {
      const lado = (naturaleza: NaturalezaMovimiento) => {
        const tipos = new Map<string, { tipo: string; monto: number; movimientos: number }>();
        for (const m of movimientos) {
          if (m.cartera.moneda !== moneda || m.naturaleza !== naturaleza) continue;
          const tipo = nombreDelTipo(m);
          const fila = tipos.get(tipo) ?? { tipo, monto: 0, movimientos: 0 };
          fila.monto += Number(m.monto);
          fila.movimientos += 1;
          tipos.set(tipo, fila);
        }
        const lista = Array.from(tipos.values())
          .map((t) => ({ ...t, monto: round2(t.monto) }))
          .sort((a, b) => b.monto - a.monto);
        return { total: round2(lista.reduce((n, t) => n + t.monto, 0)), tipos: lista };
      };
      const anteriorTotal = (naturaleza: NaturalezaMovimiento) =>
        anteriores ? round2(anteriores.filter((m) => m.cartera.moneda === moneda && m.naturaleza === naturaleza).reduce((n, m) => n + Number(m.monto), 0)) : null;
      // Carteras de la cuenta con lo que movieron en el período (siempre sin filtrar, para poder elegir entre ellas).
      const carteras = carterasDb
        .filter((c) => c.moneda === moneda)
        .map((c) => {
          const propios = todos.filter((m) => m.carteraId === c.id);
          const suma = (n: NaturalezaMovimiento) => round2(propios.filter((m) => m.naturaleza === n).reduce((t, m) => t + Number(m.monto), 0));
          return { id: c.id, nombre: c.nombre, activo: c.activo, ingresos: suma(NaturalezaMovimiento.INGRESO), gastos: suma(NaturalezaMovimiento.GASTO), movimientos: propios.length };
        })
        .filter((c) => c.activo || c.movimientos > 0)
        .map(({ activo: _activo, ...c }) => c);
      return {
        moneda,
        carteras,
        ingresos: lado(NaturalezaMovimiento.INGRESO),
        gastos: lado(NaturalezaMovimiento.GASTO),
        anterior: anteriores ? { ingresos: anteriorTotal(NaturalezaMovimiento.INGRESO), gastos: anteriorTotal(NaturalezaMovimiento.GASTO) } : null,
      };
    });
  }

  /** Top 10 clientes por total comprado en un mes puntual ("YYYY-MM"). */
  async topClientes(month: string) {
    const [y, m] = month.split("-").map(Number);
    const from = new Date(y, m - 1, 1);
    const to = new Date(y, m, 1);
    const detalles = await this.prisma.proformaDetalle.findMany({
      where: {
        proforma: { tipo: TipoProforma.VENTA, estado: { in: ESTADOS_REALES }, fecha: { gte: from, lt: to } },
      },
      select: { subtotal: true, proforma: { select: { cliente: { select: { id: true, nombre: true } } } } },
    });
    const byClient = new Map<string, { cliente: string; total: number }>();
    for (const d of detalles) {
      const cli = d.proforma.cliente;
      if (!cli) continue;
      const val = Number(d.subtotal);
      const existing = byClient.get(cli.id);
      if (existing) existing.total += val;
      else byClient.set(cli.id, { cliente: cli.nombre, total: val });
    }
    return Array.from(byClient.values())
      .map((c) => ({ ...c, total: round2(c.total) }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);
  }

  /** Margen bruto = ingresos (venta) - costo real de lo vendido (lotes consumidos, ver
   * LoteCompraConsumo). Solo cuenta el costo de líneas ya asignadas a un lote real (origen=STOCK) —
   * una venta con procura pendiente (sin lote consumido todavía) no tiene costo registrado aún, así
   * que su margen queda temporalmente inflado hasta que se completa la compra que la cubre. */
  async margenBruto(from: Date, to: Date) {
    const ventas = await this.prisma.proformaDetalle.findMany({
      where: { proforma: { tipo: TipoProforma.VENTA, estado: { in: ESTADOS_REALES }, fecha: { gte: from, lte: to } } },
      select: {
        subtotal: true,
        cantidad: true,
        costoEmpaqueBs: true,
        presentacionVenta: { select: { cantidadMl: true } },
        proforma: { select: { fecha: true } },
      },
    });
    const ingresosPorMes = new Map<string, number>();
    const costosPorMes = new Map<string, number>();
    for (const v of ventas) {
      const key = monthKey(v.proforma.fecha);
      ingresosPorMes.set(key, (ingresosPorMes.get(key) ?? 0) + Number(v.subtotal));
      // Decants: además de los ml consumidos, cada presentación vendida lleva su empaque (ya en Bs, copiado al vender).
      if (v.presentacionVenta && Number(v.costoEmpaqueBs) > 0) {
        const presentaciones = v.cantidad / v.presentacionVenta.cantidadMl;
        costosPorMes.set(key, (costosPorMes.get(key) ?? 0) + presentaciones * Number(v.costoEmpaqueBs));
      }
    }

    const consumos = await this.prisma.loteCompraConsumo.findMany({
      where: {
        asignacion: {
          proformaDetalle: {
            proforma: { tipo: TipoProforma.VENTA, estado: { in: ESTADOS_REALES }, fecha: { gte: from, lte: to } },
          },
        },
      },
      select: {
        cantidad: true,
        loteCompra: { select: { costoUnitario: true, ...selectTipoCambioLote } },
        asignacion: { select: { proformaDetalle: { select: { proforma: { select: { fecha: true } } } } } },
      },
    });
    for (const c of consumos) {
      const key = monthKey(c.asignacion.proformaDetalle.proforma.fecha);
      const tc = tipoCambioDeLote(c.loteCompra) ?? 0;
      const costo = c.cantidad * Number(c.loteCompra.costoUnitario) * tc;
      costosPorMes.set(key, (costosPorMes.get(key) ?? 0) + costo);
    }

    const months = Array.from(new Set([...ingresosPorMes.keys(), ...costosPorMes.keys()])).sort();
    return months.map((mes) => {
      const ingresos = ingresosPorMes.get(mes) ?? 0;
      const costos = costosPorMes.get(mes) ?? 0;
      return { mes, ingresos: round2(ingresos), costos: round2(costos), margen: round2(ingresos - costos) };
    });
  }

  async comprasPorProveedorYCategoria(from: Date, to: Date) {
    // El proveedor es por línea, no por proforma entera (una misma compra puede traer productos de
    // varios) — se agrupa directo por detalle.proveedor, el tipo de cambio sigue siendo el del
    // documento completo (ver ProformaDetalle.proveedorId / Proforma.tipoCambioProf en schema.prisma).
    const detalles = await this.prisma.proformaDetalle.findMany({
      where: { proforma: { tipo: TipoProforma.COMPRA, estado: { in: ESTADOS_REALES }, fecha: { gte: from, lte: to } } },
      select: {
        subtotal: true,
        variante: { select: { product: { select: { category: { select: { name: true } } } } } },
        proveedor: { select: { id: true, nombre: true } },
        proforma: { select: { tipoCambioProf: true } },
      },
    });
    const byKey = new Map<string, { proveedor: string; categoria: string; total: number }>();
    for (const d of detalles) {
      const proveedor = d.proveedor?.nombre ?? "Sin proveedor";
      const categoria = d.variante.product.category.name;
      const key = `${proveedor}|${categoria}`;
      const val = Number(d.subtotal) * Number(d.proforma.tipoCambioProf ?? 0);
      const existing = byKey.get(key);
      if (existing) existing.total += val;
      else byKey.set(key, { proveedor, categoria, total: val });
    }
    return Array.from(byKey.values())
      .map((r) => ({ ...r, total: round2(r.total) }))
      .sort((a, b) => b.total - a.total);
  }

  /** Valoriza el stock a costo promedio ponderado por variante (a partir de los lotes con
   * cantidadDisponible > 0) — no hay un costo "reservado" propio a nivel de lote, así que la
   * separación disponible/reservado se hace aplicando ese mismo costo promedio a cada porción de
   * Stock.cantidadFisica/cantidadReservada. */
  async stockValorizado() {
    const lotes = await this.prisma.loteCompra.findMany({
      where: { cantidadDisponible: { gt: 0 } },
      select: {
        varianteId: true,
        cantidadDisponible: true,
        costoUnitario: true,
        ...selectTipoCambioLote,
      },
    });
    const costoPorVariante = new Map<string, { unidades: number; valorTotal: number }>();
    for (const l of lotes) {
      const tc = tipoCambioDeLote(l) ?? 0;
      const valor = l.cantidadDisponible * Number(l.costoUnitario) * tc;
      const existing = costoPorVariante.get(l.varianteId);
      if (existing) {
        existing.unidades += l.cantidadDisponible;
        existing.valorTotal += valor;
      } else {
        costoPorVariante.set(l.varianteId, { unidades: l.cantidadDisponible, valorTotal: valor });
      }
    }

    const stock = await this.prisma.stock.findMany({ select: { varianteId: true, cantidadFisica: true, cantidadReservada: true } });
    let disponibleBs = 0;
    let reservadoBs = 0;
    for (const s of stock) {
      const c = costoPorVariante.get(s.varianteId);
      const costoUnit = c && c.unidades > 0 ? c.valorTotal / c.unidades : 0;
      disponibleBs += (s.cantidadFisica - s.cantidadReservada) * costoUnit;
      reservadoBs += s.cantidadReservada * costoUnit;
    }
    return { disponibleBs: round2(disponibleBs), reservadoBs: round2(reservadoBs) };
  }

  async saldosCartera() {
    const carteras = await this.prisma.cartera.findMany({
      where: { activo: true },
      select: { id: true, nombre: true, moneda: true, saldoActual: true },
      orderBy: { nombre: "asc" },
    });
    return carteras.map((c) => ({ id: c.id, nombre: c.nombre, moneda: c.moneda, saldo: Number(c.saldoActual) }));
  }

  /** Ingresos y egresos por cartera y por mes — en la moneda propia de cada cartera (monto no se
   * convierte entre monedas, a diferencia de compras/ventas que siempre son en Bs). */
  async ingresosEgresos(from: Date, to: Date) {
    const movimientos = await this.prisma.movimientoCartera.findMany({
      where: { fecha: { gte: from, lte: to } },
      select: { monto: true, naturaleza: true, fecha: true, cartera: { select: { id: true, nombre: true, moneda: true } } },
    });
    const byKey = new Map<string, { carteraId: string; cartera: string; moneda: string; mes: string; ingresos: number; egresos: number }>();
    for (const m of movimientos) {
      const mes = monthKey(m.fecha);
      const key = `${m.cartera.id}|${mes}`;
      const existing = byKey.get(key) ?? {
        carteraId: m.cartera.id,
        cartera: m.cartera.nombre,
        moneda: m.cartera.moneda,
        mes,
        ingresos: 0,
        egresos: 0,
      };
      if (m.naturaleza === NaturalezaMovimiento.INGRESO) existing.ingresos += Number(m.monto);
      else existing.egresos += Number(m.monto);
      byKey.set(key, existing);
    }
    return Array.from(byKey.values())
      .map((r) => ({ ...r, ingresos: round2(r.ingresos), egresos: round2(r.egresos) }))
      .sort((a, b) => a.mes.localeCompare(b.mes) || a.cartera.localeCompare(b.cartera));
  }

  async cuentasPorCobrar() {
    const result = await this.prisma.cuentaPorCobrar.aggregate({
      where: { estado: EstadoCuentaPorCobrar.PENDIENTE },
      _sum: { montoAdeudado: true },
      _count: true,
    });
    return { totalBs: round2(Number(result._sum.montoAdeudado ?? 0)), cantidad: result._count };
  }

  /** Lo que está esperando una acción: faltantes sin compra, envíos, borradores, compras sin envío y ventas (listas o esperando mercadería). */
  async pendientes() {
    const [pedidosSinCompra, enviosEnTransito, piezasEnTransito, enviosArmando, borradoresVenta, borradoresCompra, borradorMasViejo, ventasListas, ventasEsperando, comprasSinEnvio, solicitudesSinComprar, ventasConStockLibre] = await Promise.all([
      this.prisma.proformaDetalleAsignacion.count({
        where: {
          origen: OrigenAsignacion.PROCURA,
          cantidad: { gt: 0 },
          compraDetalleId: null,
          proformaDetalle: { proforma: { estado: EstadoProforma.APROBADA, tipo: TipoProforma.VENTA } },
        },
      }),
      this.prisma.envio.count({ where: { estado: EstadoEnvio.EN_TRANSITO } }),
      // Piezas que viajan: lo despachado y todavía no recibido.
      this.prisma.$queryRaw<{ piezas: bigint | null }[]>`
        SELECT SUM(i."cantidad" - i."cantidad_recibida") AS "piezas"
        FROM "envio_items" i JOIN "envios" e ON e."id" = i."envio_id"
        WHERE e."estado" = 'EN_TRANSITO'
      `,
      this.prisma.envio.count({ where: { estado: EstadoEnvio.ARMANDO } }),
      this.prisma.proforma.count({ where: { estado: EstadoProforma.BORRADOR, tipo: TipoProforma.VENTA } }),
      this.prisma.proforma.count({ where: { estado: EstadoProforma.BORRADOR, tipo: TipoProforma.COMPRA } }),
      this.prisma.proforma.findFirst({ where: { estado: EstadoProforma.BORRADOR }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
      // Ventas aprobadas listas para completar: todo reservado en stock físico (sin faltante ni tránsito pendiente).
      this.prisma.proforma.count({
        where: {
          estado: EstadoProforma.APROBADA,
          tipo: TipoProforma.VENTA,
          NOT: { detalles: { some: { asignaciones: { some: { origen: { in: [OrigenAsignacion.PROCURA, OrigenAsignacion.EN_TRANSITO] }, cantidad: { gt: 0 } } } } } },
        },
      }),
      // Ventas aprobadas que esperan mercadería: con faltante o con reservas en tránsito.
      this.prisma.proforma.count({
        where: {
          estado: EstadoProforma.APROBADA,
          tipo: TipoProforma.VENTA,
          detalles: { some: { asignaciones: { some: { origen: { in: [OrigenAsignacion.PROCURA, OrigenAsignacion.EN_TRANSITO] }, cantidad: { gt: 0 } } } } },
        },
      }),
      // Unidades ya recogidas que todavía no entraron a ningún envío (por línea: recogido - en envíos, sin bajar de 0).
      this.prisma.$queryRaw<{ unidades: bigint | null; compras: bigint }[]>`
        SELECT COALESCE(SUM(x."pendiente"), 0) AS "unidades", COUNT(DISTINCT x."proforma_id") AS "compras"
        FROM (
          SELECT d."proforma_id",
                 GREATEST(
                   COALESCE((SELECT SUM(rl."cantidad") FROM "recojo_lineas" rl WHERE rl."compra_detalle_id" = d."id"), 0)
                   - COALESCE((SELECT SUM(i."cantidad") FROM "envio_items" i JOIN "envios" e ON e."id" = i."envio_id" WHERE i."compra_detalle_id" = d."id" AND e."estado" <> 'ANULADO'), 0),
                   0) AS "pendiente"
          FROM "proforma_detalles" d
          JOIN "proformas" p ON p."id" = d."proforma_id"
          WHERE p."estado" = 'APROBADA' AND p."tipo" = 'COMPRA'
        ) x
        WHERE x."pendiente" > 0
      `,
      // Líneas de solicitudes de stock abiertas que todavía no tienen compra.
      this.prisma.solicitudStockLinea.count({ where: { compraDetalleId: null, solicitud: { estado: "ABIERTA" } } }),
      // Ventas con faltante sin compra ligada para las que ya hay stock libre (físico o en tránsito) sin reservar.
      this.prisma.$queryRaw<{ ventas: bigint }[]>`
        SELECT COUNT(DISTINCT p."id") AS "ventas"
        FROM "proforma_detalle_asignaciones" a
        JOIN "proforma_detalles" d ON d."id" = a."proforma_detalle_id"
        JOIN "proformas" p ON p."id" = d."proforma_id"
        JOIN "stock" s ON s."variante_id" = d."variante_id" AND s."almacen_id" = p."almacen_id"
        WHERE a."cantidad" > 0 AND p."estado" = 'APROBADA' AND p."tipo" = 'VENTA'
          AND (
            (a."origen" = 'PROCURA' AND a."compra_detalle_id" IS NULL
              AND ((s."cantidad_fisica" - s."cantidad_reservada") > 0 OR (s."cantidad_en_transito" - s."cantidad_reservada_transito") > 0))
            OR (a."origen" = 'EN_TRANSITO' AND (s."cantidad_fisica" - s."cantidad_reservada") > 0)
          )
      `,
    ]);
    const diasBorradorMasViejo = borradorMasViejo ? Math.floor((Date.now() - borradorMasViejo.createdAt.getTime()) / 86400000) : 0;
    return {
      pedidosSinCompra,
      enviosEnTransito,
      piezasEnTransito: Number(piezasEnTransito[0]?.piezas ?? 0),
      enviosArmando,
      borradoresVenta,
      borradoresCompra,
      diasBorradorMasViejo,
      ventasListas,
      ventasEsperando,
      ventasConStockLibre: Number(ventasConStockLibre[0]?.ventas ?? 0),
      comprasSinEnvio: Number(comprasSinEnvio[0]?.compras ?? 0),
      unidadesSinEnviar: Number(comprasSinEnvio[0]?.unidades ?? 0),
      solicitudesSinComprar,
    };
  }
}
