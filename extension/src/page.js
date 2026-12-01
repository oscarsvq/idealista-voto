// Mundo MAIN de la página: localiza el google.maps.Map de idealista y le añade una capa Data con las
// zonas (secciones censales, o municipios/distritos si solo hay datos provisionales) coloreadas según el
// voto. Los datos llegan desde bridge.js.
(() => {
  "use strict";
  const TAG = "__idealistaVoto";
  const MIN_ZOOM_SEC = 11; // secciones: por debajo habría miles en pantalla
  const MIN_ZOOM_MUN = 8; // municipios y distritos
  const CLASS_ALPHA = [0.12, 0.32, 0.52, 0.74, 0.95]; // quintiles del modo "% de un partido"

  let meta = null;
  let cfg = null;
  const maps = new Set();
  const pending = new Map(); // key -> {promise, resolve}
  const cache = new Map(); // key -> datos ya recibidos
  let layer = null; // google.maps.Data de la capa
  let layerMap = null; // mapa al que pertenece `layer`
  const loadedGeo = new Map(); // geo/<año>/<nivel>/<CPRO> -> features añadidas a `layer`
  let legend = null;
  let tooltip = null;
  let hovered = null;
  let updateSeq = 0;

  const post = (msg) => window.postMessage({ [TAG]: msg }, location.origin);

  // ---------- Comunicación con bridge.js ----------
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || typeof e.data[TAG] !== "object") return;
    const msg = e.data[TAG];
    if (msg.type === "init") {
      // Nueva versión de los datos (catálogo remoto actualizado): los mismos ficheros pueden haber cambiado.
      if (meta && meta.built !== msg.meta.built) {
        cache.clear();
        for (const feats of loadedGeo.values()) for (const f of feats) layer?.remove(f);
        loadedGeo.clear();
      }
      meta = msg.meta;
      cfg = msg.cfg;
      scheduleUpdate(true);
    } else if (msg.type === "cfg") {
      cfg = msg.cfg;
      scheduleUpdate(true);
    } else if (msg.type === "data") {
      cache.set(msg.key, msg.data);
      pending.get(msg.key)?.resolve(msg.data);
      pending.delete(msg.key);
    }
  });
  post({ type: "hello" });

  function need(key) {
    if (cache.has(key)) return Promise.resolve(cache.get(key));
    let p = pending.get(key);
    if (!p) {
      p = {};
      p.promise = new Promise((r) => (p.resolve = r));
      pending.set(key, p);
      post({ type: "need", key });
    }
    return p.promise;
  }

  // ---------- Captura del mapa de Google ----------
  // Idealista crea el mapa con `new google.maps.Map(...)` tras cargar la API con callback. En vez de
  // sustituir el constructor (rompería `instanceof` en mapas ya creados) envolvemos métodos que
  // cualquier mapa usa en cuanto se crea o se mueve, y así obtenemos la instancia.
  function capture(m) {
    if (!m || maps.has(m)) return;
    maps.add(m);
    try {
      m.addListener("idle", () => scheduleUpdate(false));
    } catch {
      maps.delete(m); // mapa a medio construir: lo reintentará el siguiente método envuelto
      return;
    }
    scheduleUpdate(false);
  }

  function hookGoogleMaps(gm) {
    if (gm.__ivHooked) return;
    gm.__ivHooked = true;
    const proto = gm.Map.prototype;
    for (const k of ["addListener", "getBounds", "getZoom", "getCenter", "setCenter", "setZoom", "fitBounds", "panTo", "setOptions", "getDiv"]) {
      const orig = proto[k];
      if (typeof orig !== "function") continue;
      try {
        proto[k] = function (...args) {
          capture(this);
          return orig.apply(this, args);
        };
      } catch {
        /* propiedad no escribible: se ignora */
      }
    }
    for (const k of ["addListener", "addListenerOnce", "trigger"]) {
      const orig = gm.event?.[k];
      if (typeof orig !== "function") continue;
      gm.event[k] = function (inst, ...args) {
        if (inst instanceof gm.Map) capture(inst);
        return orig.call(this, inst, ...args);
      };
    }
  }

  (function waitForGoogle(start) {
    const gm = window.google?.maps;
    if (gm?.Map && gm?.Data) return hookGoogleMaps(gm);
    // Rápido al principio (la API carga en los primeros segundos), luego más espaciado.
    setTimeout(() => waitForGoogle(start), Date.now() - start < 15000 ? 20 : 500);
  })(Date.now());

  function mainMap() {
    let best = null;
    let bestArea = 0;
    for (const m of maps) {
      const div = m.getDiv?.();
      if (!div || !div.isConnected) {
        maps.delete(m);
        continue;
      }
      const area = div.offsetWidth * div.offsetHeight;
      if (area > bestArea) {
        best = m;
        bestArea = area;
      }
    }
    return best;
  }

  // ---------- TopoJSON -> GeoJSON ----------
  function topoToGeo(topo) {
    const { scale: [sx, sy], translate: [tx, ty] } = topo.transform;
    const arcs = topo.arcs.map((arc) => {
      let x = 0;
      let y = 0;
      return arc.map(([dx, dy]) => {
        x += dx;
        y += dy;
        return [x * sx + tx, y * sy + ty];
      });
    });
    const ring = (ids) => {
      const out = [];
      for (const i of ids) {
        const a = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
        for (let k = out.length ? 1 : 0; k < a.length; k++) out.push(a[k]);
      }
      return out;
    };
    const features = [];
    for (const g of topo.objects.s.geometries) {
      let geometry = null;
      if (g.type === "Polygon") geometry = { type: "Polygon", coordinates: g.arcs.map(ring) };
      else if (g.type === "MultiPolygon") geometry = { type: "MultiPolygon", coordinates: g.arcs.map((p) => p.map(ring)) };
      if (geometry) features.push({ type: "Feature", properties: g.properties, geometry });
    }
    return { type: "FeatureCollection", features };
  }

  // ---------- Elección por provincia ----------
  const byDateDesc = (a, b) => b.date.localeCompare(a.date);

  /** Devuelve prov -> elección a mostrar (con memo: se recrea cuando cambian ajustes o catálogo). */
  function electionPicker() {
    const memo = new Map();
    let fixed;
    if (cfg.cat !== "autonomicas") {
      const list = meta.elections.filter((e) => e.cat === cfg.cat).sort(byDateDesc);
      fixed = list.find((e) => e.id === cfg.election) || list[0] || null;
    }
    return (prov) => {
      if (fixed !== undefined) return fixed;
      if (!memo.has(prov)) {
        // Autonómicas: la más reciente de la comunidad a la que pertenece la provincia.
        memo.set(prov, meta.elections.filter((e) => e.cat === "autonomicas" && e.provinces?.includes(prov)).sort(byDateDesc)[0] || null);
      }
      return memo.get(prov);
    };
  }
  let pick = null;

  const geoKey = (el, prov) => `geo/${el.seccionado}/${el.level}/${prov}`;
  const resKey = (el, prov) => `${el.upgraded ? "up" : "res"}/${el.id}/${prov}`;
  const provinceIndex = () => Object.values(meta.geo)[0];

  /** {row, el, municipal}: `municipal` si la sección hereda el resultado de todo su municipio. */
  function lookup(c) {
    const el = pick(c.slice(0, 2));
    if (!el) return { row: null, el: null };
    const rows = cache.get(resKey(el, c.slice(0, 2)));
    if (!rows) return { row: null, el };
    if (rows[c]) return { row: rows[c], el, municipal: false };
    if (c.length === 10 && rows[c.slice(0, 5)]) return { row: rows[c.slice(0, 5)], el, municipal: true };
    return { row: null, el };
  }

  // fila: [censo, blanco, nulos, idx, votos, idx, votos, ...] ordenada por votos desc.
  function summarize(row) {
    let cand = 0;
    for (let i = 4; i < row.length; i += 2) cand += row[i];
    const valid = cand + row[1];
    return { censo: row[0], valid, voters: valid + row[2] };
  }

  function shareOf(row, idx, valid) {
    for (let i = 3; i < row.length; i += 2) if (row[i] === idx) return valid ? row[i + 1] / valid : 0;
    return 0;
  }

  const partyIdx = (el) => el.parties.findIndex((p) => p.s === cfg.party);

  function styleFn() {
    const base = { strokeColor: "#ffffff", strokeWeight: 0.6, strokeOpacity: 0.8, zIndex: 0, clickable: true };
    const empty = { ...base, fillOpacity: 0, strokeOpacity: 0.25 };
    const idxMemo = new Map();
    return (feature) => {
      const { row, el } = lookup(feature.getProperty("c"));
      if (!row || row.length < 5) return empty;
      const { valid } = summarize(row);
      if (!idxMemo.has(el.id)) idxMemo.set(el.id, partyIdx(el));
      const pIdx = idxMemo.get(el.id);
      const party = el.parties[pIdx];
      if (cfg.mode === "winner") {
        const share = valid ? row[4] / valid : 0;
        // Más opaco cuanto más holgada es la victoria (25 % -> tenue, ≥65 % -> pleno).
        const k = Math.min(1, Math.max(0.3, 0.3 + (share - 0.25) * 1.75));
        return { ...base, fillColor: el.parties[row[3]].c, fillOpacity: cfg.opacity * k };
      }
      if (!party) return empty; // el partido elegido no concurre aquí
      const share = shareOf(row, pIdx, valid);
      if (cfg.mode === "wins") {
        if (row[3] !== pIdx) return empty;
        const k = Math.min(1, Math.max(0.35, 0.35 + (share - 0.25) * 1.6));
        return { ...base, fillColor: party.c, fillOpacity: cfg.opacity * k };
      }
      const cls = party.q.filter((q) => share * 100 >= q).length;
      return { ...base, fillColor: party.c, fillOpacity: Math.min(1, cfg.opacity * 1.3 * CLASS_ALPHA[cls]) };
    };
  }

  function provincesInView(bounds) {
    const sw = bounds.getSouthWest();
    const ne = bounds.getNorthEast();
    return Object.entries(provinceIndex())
      .filter(([, { b }]) => b[0] <= ne.lng() && b[2] >= sw.lng() && b[1] <= ne.lat() && b[3] >= sw.lat())
      .map(([cpro]) => cpro);
  }

  // ---------- Ciclo de actualización ----------
  let scheduled = false;
  let styleDirty = true; // ajustes o catálogo cambiados: hay que recalcular el estilo de la capa
  function scheduleUpdate(needRestyle) {
    if (needRestyle) styleDirty = true;
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      update().catch((err) => console.warn("[idealista-voto]", err));
    }, 60);
  }

  function resetLayer(map) {
    if (layer) {
      layer.setMap(null);
      google.maps.event.clearInstanceListeners(layer);
    }
    layer = new google.maps.Data();
    layerMap = map;
    loadedGeo.clear();
    layer.addListener("mouseover", (e) => {
      hovered = e.feature;
      layer.revertStyle();
      layer.overrideStyle(e.feature, { strokeColor: "#111111", strokeWeight: 2, strokeOpacity: 1, zIndex: 1 });
      showTooltip(e.feature, e.domEvent);
    });
    layer.addListener("mouseout", () => {
      hovered = null;
      layer.revertStyle();
      hideTooltip();
    });
    map.getDiv().addEventListener("mousemove", (ev) => hovered && placeTooltip(ev));
    legend = null;
  }

  async function update() {
    const seq = ++updateSeq;
    const map = mainMap();
    if (!map || !meta || !cfg || !window.google?.maps) return;
    if (!cfg.enabled) {
      layer?.setMap(null);
      hideTooltip();
      if (legend) legend.hidden = true;
      return;
    }
    if (map !== layerMap) {
      resetLayer(map);
      styleDirty = true;
    }
    if (styleDirty) pick = electionPicker();
    ensureLegend(map);
    const zoom = map.getZoom();
    const bounds = map.getBounds();
    if (!bounds || zoom < MIN_ZOOM_MUN) {
      layer.setMap(null);
      renderLegend({ hint: "zoom" });
      return;
    }

    // Quitar contornos que ya no corresponden (otra elección con otro nivel de detalle).
    for (const [key, feats] of loadedGeo) {
      const el = pick(key.slice(-2));
      if (!el || geoKey(el, key.slice(-2)) !== key) {
        for (const f of feats) layer.remove(f);
        loadedGeo.delete(key);
      }
    }

    const view = { provs: [], missing: [], needZoom: false };
    for (const p of provincesInView(bounds)) {
      const el = pick(p);
      if (!el) view.missing.push(p);
      else if (el.level === "sec" && zoom < MIN_ZOOM_SEC) view.needZoom = true;
      else view.provs.push(p);
    }
    const keys = view.provs.flatMap((p) => [geoKey(pick(p), p), resKey(pick(p), p)]);
    if (keys.some((k) => !cache.has(k))) renderLegend({ ...view, loading: true });
    const data = await Promise.all(keys.map(need));
    if (seq !== updateSeq || map !== layerMap) return; // llegó otra actualización
    view.provs.forEach((p, i) => {
      const key = keys[2 * i];
      if (loadedGeo.has(key) || !data[2 * i]) return;
      loadedGeo.set(key, layer.addGeoJson(topoToGeo(data[2 * i]), { idPropertyName: "c" }));
    });
    // setStyle con una función nueva fuerza a recalcular todos los polígonos.
    if (styleDirty || !layer.getMap()) {
      layer.setStyle(styleFn());
      styleDirty = false;
    }
    if (layer.getMap() !== map) layer.setMap(map);
    renderLegend(view);
  }

  // ---------- Leyenda ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const fmtPct = (x) => `${(x * 100).toLocaleString("es-ES", { maximumFractionDigits: 1 })} %`;
  const fmtN = (n) => n.toLocaleString("es-ES");

  function ensureLegend(map) {
    if (legend && legend.__ivMap === map) {
      legend.hidden = false;
      return;
    }
    legend = document.createElement("div");
    legend.__ivMap = map;
    legend.style.cssText =
      "margin:0 0 24px 10px;background:rgba(255,255,255,.95);border-radius:8px;box-shadow:0 1px 6px rgba(0,0,0,.3);" +
      "font:12px/1.35 system-ui,Segoe UI,Arial,sans-serif;color:#222;padding:8px 10px;max-width:270px;";
    legend.addEventListener("click", (e) => {
      if (!e.target.dataset.ivHide) return;
      e.preventDefault();
      post({ type: "set", patch: { enabled: false } });
    });
    map.controls[google.maps.ControlPosition.LEFT_BOTTOM].push(legend);
  }

  function swatch(color, alpha = 0.85) {
    return `<span style="display:inline-block;width:12px;height:12px;border-radius:2px;vertical-align:-2px;margin-right:5px;background:${color};opacity:${alpha}"></span>`;
  }

  function describe(el) {
    if (el.level === "mun") {
      const where = `por municipio${Object.keys(el.names || {}).length ? " y distrito en grandes ciudades" : ""}`;
      return el.status === "pro" ? `provisional (noche electoral), ${where}` : where;
    }
    return el.detail === "mun" ? "por municipio" : "por sección censal";
  }

  function renderLegend({ provs = [], missing = [], needZoom = false, loading = false, hint } = {}) {
    if (!legend) return;
    const els = [...new Map(provs.map((p) => [pick(p).id, pick(p)])).values()];
    const head =
      `<div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline">` +
      `<b>Voto por zona</b><a href="#" data-iv-hide="1" title="Ocultar capa" style="color:#666;text-decoration:none">✕</a></div>` +
      els.map((el) => `<div style="color:#555">${esc(el.label)} · <i>${describe(el)}</i></div>`).join("");
    const notes = els.filter((el) => el.note).map((el) => `<span style="color:#777">${esc(el.note)}</span>`);
    if (hint === "zoom") notes.push("Acerca el mapa para ver el voto de cada zona.");
    if (needZoom) notes.push("Acerca más el mapa para ver las secciones censales.");
    for (const gap of meta.gaps || []) {
      if (gap.cat === cfg.cat && missing.some((p) => gap.provinces.includes(p))) notes.push(`${esc(gap.label)}: ${esc(gap.reason)}`);
    }
    const unexplained = missing.filter((p) => !(meta.gaps || []).some((g) => g.cat === cfg.cat && g.provinces.includes(p)));
    if (unexplained.length) {
      const names = unexplained.map((p) => provinceIndex()[p]?.n || p).join(", ");
      notes.push(`Sin datos oficiales detallados de esta elección en: ${esc(names)}.`);
    }
    if (loading) notes.push("Cargando…");
    const foot = `<div style="color:#777;margin-top:6px;font-size:11px">Fuente: Ministerio del Interior, gobiernos autonómicos e INE (contornos)</div>`;
    let body = "";
    const el0 = els[0];
    if (el0 && !loading) {
      if (cfg.mode === "winner") {
        const wins = new Map(); // siglas -> {color, secciones ganadas}
        for (const p of provs) {
          const el = pick(p);
          const rows = cache.get(resKey(el, p));
          if (!rows) continue;
          for (const row of Object.values(rows)) {
            if (row.length < 5) continue;
            const party = el.parties[row[3]];
            const w = wins.get(party.s) || { c: party.c, n: 0 };
            w.n++;
            wins.set(party.s, w);
          }
        }
        body =
          `<div style="margin:6px 0 3px">Partido más votado (más intenso = victoria más holgada):</div>` +
          [...wins.entries()]
            .sort((a, b) => b[1].n - a[1].n)
            .slice(0, 8)
            .map(([s, w]) => `<div>${swatch(w.c)}${esc(s)}</div>`)
            .join("");
      } else {
        const el = els.find((e) => partyIdx(e) >= 0);
        const party = el?.parties[partyIdx(el)];
        if (!party) {
          body = `<div style="margin-top:6px">${esc(cfg.party)} no concurrió en esta elección.</div>`;
        } else if (cfg.mode === "wins") {
          body = `<div style="margin-top:6px">${swatch(party.c)}Zonas donde <b>${esc(party.s)}</b> es el más votado</div>`;
        } else {
          const q = party.q.map((v) => v.toLocaleString("es-ES"));
          const labels = [`&lt; ${q[0]} %`, `${q[0]}–${q[1]} %`, `${q[1]}–${q[2]} %`, `${q[2]}–${q[3]} %`, `≥ ${q[3]} %`];
          body =
            `<div style="margin:6px 0 3px">% de voto a <b>${esc(party.s)}</b> (quintiles${els.length > 1 ? ` de ${esc(el.label)}` : ""}):</div>` +
            labels.map((l, i) => `<div>${swatch(party.c, Math.min(1, cfg.opacity * 1.3 * CLASS_ALPHA[i]))}${l}</div>`).join("");
        }
      }
    }
    const noteHtml = notes.map((n) => `<div style="margin-top:4px">${n}</div>`).join("");
    legend.innerHTML = head + body + noteHtml + foot;
  }

  // ---------- Tooltip ----------
  function ensureTooltip() {
    if (tooltip?.isConnected) return tooltip;
    tooltip = document.createElement("div");
    tooltip.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;background:#fff;color:#222;border-radius:8px;" +
      "box-shadow:0 2px 10px rgba(0,0,0,.35);padding:8px 10px;font:12px/1.4 system-ui,Segoe UI,Arial,sans-serif;" +
      "min-width:190px;max-width:290px;display:none";
    document.documentElement.appendChild(tooltip);
    return tooltip;
  }

  function zoneLabel(c, el) {
    if (c.length === 10) return `Distrito ${+c.slice(5, 7)} · Sección ${+c.slice(7)}`;
    if (c.length === 7) return `Distrito ${esc(el?.names?.[c] || +c.slice(5))}`;
    return "Todo el municipio";
  }

  function showTooltip(feature, ev) {
    const c = feature.getProperty("c");
    const { row, el, municipal } = lookup(c);
    const t = ensureTooltip();
    let html =
      `<div style="font-weight:600">${esc(feature.getProperty("m"))}</div>` +
      `<div style="color:#666;margin-bottom:4px">${zoneLabel(c, el)}${el ? ` · ${esc(el.label)}${el.status === "pro" ? " (provisional)" : ""}` : ""}</div>`;
    if (!row) {
      html += `<div>Sin resultados para esta zona.</div>`;
    } else {
      const s = summarize(row);
      if (municipal) html += `<div style="color:#a15c00;margin-bottom:4px">Resultado de todo el municipio (no hay desglose por sección).</div>`;
      if (s.censo) html += `<div style="color:#444;margin-bottom:4px">Participación ${fmtPct(s.voters / s.censo)} · ${fmtN(s.censo)} electores</div>`;
      for (let i = 3; i < row.length && i < 3 + 2 * 7; i += 2) {
        const p = el.parties[row[i]];
        html +=
          `<div style="display:flex;justify-content:space-between;gap:10px"><span>${swatch(p.c)}${esc(p.s)}</span>` +
          `<span><b>${fmtPct(row[i + 1] / s.valid)}</b> <span style="color:#888">${fmtN(row[i + 1])}</span></span></div>`;
      }
    }
    t.innerHTML = html;
    t.style.display = "block";
    if (ev) placeTooltip(ev);
  }

  function placeTooltip(ev) {
    if (!tooltip || tooltip.style.display === "none") return;
    const pad = 14;
    const w = tooltip.offsetWidth;
    const h = tooltip.offsetHeight;
    let x = ev.clientX + pad;
    let y = ev.clientY + pad;
    if (x + w > innerWidth) x = ev.clientX - w - pad;
    if (y + h > innerHeight) y = ev.clientY - h - pad;
    tooltip.style.left = `${Math.max(0, x)}px`;
    tooltip.style.top = `${Math.max(0, y)}px`;
  }

  function hideTooltip() {
    if (tooltip) tooltip.style.display = "none";
  }
})();
