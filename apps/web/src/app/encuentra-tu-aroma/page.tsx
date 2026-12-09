"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiGet } from "../../lib/api";
import { getContrastTextColor } from "../../lib/catalog-display";
import { contieneBusqueda } from "../../lib/busqueda";
import type { Attribute, Category, Page, Product } from "../../lib/types";
import { LandingNavbar } from "../../components/landing/LandingNavbar";
import { LandingFooter } from "../../components/landing/LandingFooter";
import { ProductCard } from "../../components/landing/ProductCard";
import { SeoBloque } from "../../components/landing/SeoBloque";

const MAX_ACORDES = 4;
const PAGE_SIZE = 12;
const ORDENES = [
  { value: "relevancia", label: "Más vendidos" },
  { value: "precio-asc", label: "Precio: menor a mayor" },
  { value: "precio-desc", label: "Precio: mayor a menor" },
  { value: "nombre-asc", label: "Nombre: A-Z" },
];

/** Arma el query de /catalog/products y /catalog/categories/:id/acorde-counts a partir de la selección. */
function buildAttrParams(acordesId: string | undefined, acordes: string[], dropdowns: Record<string, string>) {
  const params = new URLSearchParams();
  if (acordesId && acordes.length > 0) params.set(`attr[${acordesId}]`, acordes.join(","));
  for (const [attributeId, optionId] of Object.entries(dropdowns)) {
    if (optionId) params.set(`attr[${attributeId}]`, optionId);
  }
  return params;
}

export default function EncuentraTuAromaPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [attributes, setAttributes] = useState<Attribute[] | null>(null);
  const [acordes, setAcordes] = useState<string[]>([]);
  const [tipo, setTipo] = useState("");
  const [dropdowns, setDropdowns] = useState<Record<string, string>>({});
  const [orden, setOrden] = useState("relevancia");
  const [items, setItems] = useState<Product[]>([]);
  const [total, setTotal] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [ready, setReady] = useState(false);
  const [masAbierto, setMasAbierto] = useState(false);
  const [masBusqueda, setMasBusqueda] = useState("");
  const requestRef = useRef(0);

  const perfumes = categories.find((c) => c.parentId === null && c.slug === "perfumes") ?? null;
  const subcategories = useMemo(() => categories.filter((c) => perfumes && c.parentId === perfumes.id), [categories, perfumes]);
  const acordesAttribute = attributes?.find((a) => a.allowMultiple) ?? null;
  const destacados = useMemo(
    () => [...(acordesAttribute?.options ?? [])].filter((o) => o.destacadoHome).sort((a, b) => a.ordenDestacado - b.ordenDestacado),
    [acordesAttribute],
  );
  const todosAcordes = useMemo(
    () => [...(acordesAttribute?.options ?? [])].sort((a, b) => a.value.localeCompare(b.value, "es", { sensitivity: "base" })),
    [acordesAttribute],
  );
  // Pills visibles: los destacados y, además, los elegidos del listado completo (para poder quitarlos).
  const visibles = useMemo(
    () => [...destacados, ...acordes.filter((id) => !destacados.some((d) => d.id === id)).flatMap((id) => todosAcordes.filter((o) => o.id === id))],
    [destacados, acordes, todosAcordes],
  );
  const dropdownAttributes = attributes?.filter((a) => a.type === "SELECT" && a.variantMode === "NONE" && !a.allowMultiple) ?? [];
  const tipoCategory = subcategories.find((s) => s.slug === tipo) ?? null;
  const targetCategoryId = tipoCategory?.id ?? perfumes?.id ?? "";

  useEffect(() => {
    apiGet<Category[]>("/categories").then(setCategories).catch(() => {});
  }, []);

  useEffect(() => {
    if (!perfumes) return;
    apiGet<Attribute[]>(`/catalog/categories/${perfumes.id}/filters`).then(setAttributes).catch(() => setAttributes([]));
  }, [perfumes]);

  // Estado inicial desde la dirección (links compartidos y atajos del home): ?acordes=id,id&tipo=slug&f_<atributo>=opción&orden=...
  useEffect(() => {
    if (!attributes || ready) return;
    const q = new URLSearchParams(window.location.search);
    const validIds = new Set((attributes.find((a) => a.allowMultiple)?.options ?? []).map((o) => o.id));
    setAcordes((q.get("acordes") ?? "").split(",").filter((id) => validIds.has(id)).slice(0, MAX_ACORDES));
    setTipo(q.get("tipo") ?? "");
    const initial: Record<string, string> = {};
    q.forEach((value, key) => {
      if (key.startsWith("f_")) initial[key.slice(2)] = value;
    });
    setDropdowns(initial);
    const o = q.get("orden");
    if (o && ORDENES.some((x) => x.value === o)) setOrden(o);
    setReady(true);
  }, [attributes, ready]);

  // La selección queda en la dirección para poder compartirla y para que "Atrás" no la pierda.
  useEffect(() => {
    if (!ready) return;
    const q = new URLSearchParams();
    if (acordes.length > 0) q.set("acordes", acordes.join(","));
    if (tipo) q.set("tipo", tipo);
    for (const [attributeId, optionId] of Object.entries(dropdowns)) if (optionId) q.set(`f_${attributeId}`, optionId);
    if (orden !== "relevancia") q.set("orden", orden);
    const qs = q.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [ready, acordes, tipo, dropdowns, orden]);

  const fetchProducts = useCallback(
    async (page: number, append: boolean) => {
      if (!targetCategoryId) return;
      const myRequest = ++requestRef.current;
      setLoading(true);
      const params = buildAttrParams(acordesAttribute?.id, acordes, dropdowns);
      params.set("categoryId", targetCategoryId);
      params.set("page", String(page));
      params.set("pageSize", String(PAGE_SIZE));
      params.set("sortBy", orden);
      try {
        const result = await apiGet<Page<Product>>(`/catalog/products?${params.toString()}`);
        if (myRequest !== requestRef.current) return;
        setItems((prev) => (append ? [...prev, ...result.items] : result.items));
        setTotal(result.total);
        setPageNumber(page);
      } catch {
        if (myRequest !== requestRef.current) return;
        if (!append) {
          setItems([]);
          setTotal(0);
        }
      } finally {
        if (myRequest === requestRef.current) setLoading(false);
      }
    },
    [targetCategoryId, acordesAttribute?.id, acordes, dropdowns, orden],
  );

  useEffect(() => {
    if (!ready) return;
    fetchProducts(1, false);
  }, [ready, fetchProducts]);

  // Cantidad por acorde con los demás filtros: 0 = esa combinación no tiene perfumes.
  useEffect(() => {
    if (!ready || !targetCategoryId || !acordesAttribute) return;
    const params = buildAttrParams(acordesAttribute.id, acordes, dropdowns);
    let cancelled = false;
    apiGet<Record<string, number>>(`/catalog/categories/${targetCategoryId}/acorde-counts?${params.toString()}`)
      .then((c) => {
        if (!cancelled) setCounts(c);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ready, targetCategoryId, acordesAttribute, acordes, dropdowns]);

  function toggleAcorde(id: string) {
    setAcordes((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < MAX_ACORDES ? [...prev, id] : prev));
  }

  function clearAll() {
    setAcordes([]);
    setTipo("");
    setDropdowns({});
  }

  const selectedAcordes = acordes.flatMap((id) => todosAcordes.filter((o) => o.id === id));
  const summary: string[] = [
    ...selectedAcordes.map((o) => o.value),
    ...(tipoCategory ? [tipoCategory.name] : []),
    ...dropdownAttributes.flatMap((a) => {
      const option = a.options.find((o) => o.id === dropdowns[a.id]);
      return option ? [option.value] : [];
    }),
  ];
  const listado = selectedAcordes.map((o) => o.value.toLowerCase()).join(" + ");
  const remaining = total - items.length;

  return (
    <div className="landing-page">
      <LandingNavbar variant="dark" overlay={false} />

      <div className="landing-breadcrumb-bar">
        <div className="landing-container">
          <p className="landing-breadcrumb">
            <Link href="/home">Inicio</Link>
            <span>/</span>
            <span className="landing-breadcrumb-current">Encuentra tu aroma ideal</span>
          </p>
        </div>
      </div>

      <section className="landing-category-header">
        <div className="landing-container">
          <p className="landing-eyebrow">Descubre tu aroma</p>
          <h1>Encuentra tu aroma ideal</h1>
          <p className="landing-category-lead">Elige hasta {MAX_ACORDES} acordes y mira al instante los perfumes que coinciden.</p>
        </div>
      </section>

      <section className="landing-section landing-section--category">
        <div className="landing-container">
          <div className="aroma-panel">
            {todosAcordes.length > 0 && (
              <div className="aroma-group">
                <p className="aroma-label">
                  Acordes <span>({acordes.length}/{MAX_ACORDES})</span>
                </p>
                <div className="aroma-pills">
                  {visibles.map((option) => {
                    const active = acordes.includes(option.id);
                    const count = counts[option.id];
                    const sinResultados = !active && count === 0;
                    const lleno = !active && acordes.length >= MAX_ACORDES;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        className={`aroma-pill${active ? " aroma-pill--active" : ""}${sinResultados ? " aroma-pill--off" : ""}`}
                        onClick={() => toggleAcorde(option.id)}
                        disabled={sinResultados || lleno}
                        title={sinResultados ? "Sin perfumes con esta combinación" : lleno ? `Máximo ${MAX_ACORDES} acordes` : undefined}
                        style={active && option.color ? { background: option.color, borderColor: option.color, color: getContrastTextColor(option.color) } : undefined}
                      >
                        {option.color && <span className="landing-filter-swatch" style={{ background: option.color }} />}
                        {option.value}
                        {count !== undefined && <em>{count}</em>}
                        {active && !destacados.some((d) => d.id === option.id) && <span aria-label="Quitar">×</span>}
                      </button>
                    );
                  })}
                  {todosAcordes.length > visibles.length && (
                    <button type="button" className="aroma-pill aroma-pill--more" onClick={() => setMasAbierto((v) => !v)} aria-expanded={masAbierto}>
                      {masAbierto ? "− Menos acordes" : "+ Más acordes"}
                    </button>
                  )}
                </div>
                {masAbierto && (
                  <div className="aroma-more-panel">
                    <input
                      type="search"
                      className="landing-marcas-search aroma-more-search"
                      placeholder="Buscar acorde…"
                      value={masBusqueda}
                      onChange={(e) => setMasBusqueda(e.target.value)}
                    />
                    <div className="aroma-pills">
                      {todosAcordes
                        .filter((o) => !visibles.some((v) => v.id === o.id) && contieneBusqueda(o.value, masBusqueda))
                        .map((option) => {
                          const count = counts[option.id];
                          const sinResultados = count === 0;
                          const lleno = acordes.length >= MAX_ACORDES;
                          return (
                            <button
                              key={option.id}
                              type="button"
                              className={`aroma-pill${sinResultados ? " aroma-pill--off" : ""}`}
                              onClick={() => toggleAcorde(option.id)}
                              disabled={sinResultados || lleno}
                              title={sinResultados ? "Sin perfumes con esta combinación" : lleno ? `Máximo ${MAX_ACORDES} acordes` : undefined}
                            >
                              {option.value}
                              {count !== undefined && <em>{count}</em>}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {dropdownAttributes.map((attr) => (
              <div className="aroma-group" key={attr.id}>
                <p className="aroma-label">{attr.name}</p>
                <div className="aroma-chips">
                  <button type="button" className={`aroma-chip${!dropdowns[attr.id] ? " aroma-chip--active" : ""}`} onClick={() => setDropdowns((p) => ({ ...p, [attr.id]: "" }))}>
                    Todos
                  </button>
                  {attr.options.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className={`aroma-chip${dropdowns[attr.id] === option.id ? " aroma-chip--active" : ""}`}
                      onClick={() => setDropdowns((p) => ({ ...p, [attr.id]: option.id }))}
                    >
                      {option.value}
                    </button>
                  ))}
                </div>
              </div>
            ))}

            {subcategories.length > 0 && (
              <div className="aroma-group">
                <p className="aroma-label">Tipo de casa</p>
                <div className="aroma-chips">
                  <button type="button" className={`aroma-chip${!tipo ? " aroma-chip--active" : ""}`} onClick={() => setTipo("")}>
                    Todas
                  </button>
                  {subcategories.map((sub) => (
                    <button key={sub.id} type="button" className={`aroma-chip${tipo === sub.slug ? " aroma-chip--active" : ""}`} onClick={() => setTipo(sub.slug)}>
                      {sub.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {summary.length > 0 && (
            <div className="aroma-summary">
              <span>Tu selección:</span>
              {summary.map((label) => (
                <span className="aroma-summary-tag" key={label}>
                  {label}
                </span>
              ))}
              <button type="button" className="aroma-summary-clear" onClick={clearAll}>
                Limpiar
              </button>
            </div>
          )}

          <div className="aroma-bar">
            <p className="aroma-count">
              <b>{total}</b> {total === 1 ? "perfume" : "perfumes"}
              {listado ? ` con ${listado}` : ""}
            </p>
            <label className="aroma-sort">
              Ordenar
              <select className="landing-select" value={orden} onChange={(e) => setOrden(e.target.value)}>
                {ORDENES.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {items.length > 0 ? (
            <div className="landing-product-grid">
              {items.map((product) => (
                <ProductCard product={product} key={product.id} />
              ))}
            </div>
          ) : (
            !loading && <p className="landing-section-lead">Ningún perfume con esta combinación. Prueba quitar un filtro.</p>
          )}

          {remaining > 0 && (
            <button type="button" className="landing-btn landing-btn-primary aroma-more" onClick={() => fetchProducts(pageNumber + 1, true)} disabled={loading}>
              {loading ? "Cargando…" : `Ver más perfumes (${remaining})`}
            </button>
          )}
        </div>
      </section>

      <SeoBloque
        desplegable
        titulo="Perfumes por acorde en Bolivia"
        texto="En Ethereal Scents puedes encontrar tu perfume ideal según la familia olfativa que más te gusta: vainilla, ámbar, oud, floral, cítrico y más. Combina hasta cuatro acordes y filtra por género, concentración y tipo de casa para descubrir perfumes originales con los mejores precios en Bolivia."
        enlacesTitulo="Explora"
        enlaces={[
          { href: "/categoria/perfumes", label: "Todos los perfumes" },
          { href: "/marcas", label: "Marcas" },
          { href: "/decants", label: "Decants" },
        ]}
      />

      <LandingFooter />
    </div>
  );
}
