// Mundo MAIN de la página: localiza el google.maps.Map de idealista y le añade una capa Data con las
// zonas (secciones censales, o municipios/distritos si solo hay datos provisionales) coloreadas según el
// voto. Los datos llegan desde bridge.js.
//
// La capa no es "clicable": así todos los eventos de ratón (clics, doble clic, el dibujo de zonas de
// idealista) siguen llegando al mapa. La ficha de cada zona se calcula a partir del `mousemove` del mapa
// buscando el polígono bajo el cursor.
(() => {
  "use strict";
  const TAG = "__idealistaVoto";
  const MIN_ZOOM_SEC = 11; // secciones: por debajo habría miles en pantalla
  const MIN_ZOOM_MUN = 8; // municipios y distritos
  const MAX_LOADED = 8; // provincias con polígonos en la capa; las menos recientes se descargan
  const CLASS_ALPHA = [0.12, 0.32, 0.52, 0.74, 0.95]; // quintiles del modo "% de un partido"

  let meta = null;
  let cfg = null;
  const maps = new Set();
  const pending = new Map(); // key -> {promise, resolve}
  const cache = new Map(); // key -> datos ya recibidos
  let layer = null; // google.maps.Data de la capa
  let layerMap = null; // mapa al que pertenece `layer`
  let mapListeners = [];
  // geo/<año>/<nivel>/<CPRO> -> { box, items: [{ f: Data.Feature, box, polys }] }, en orden de uso (LRU)
  const loaded = new Map();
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
        for (const key of [...loaded.keys()]) unload(key);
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

  // ---------- TopoJSON -> GeoJSON (+ cajas y anillos para localizar la zona bajo el cursor) ----------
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
    const items = [];
    for (const g of topo.objects.s.geometries) {
      let polys;
      if (g.type === "Polygon") polys = [g.arcs.map(ring)];
      else if (g.type === "MultiPolygon") polys = g.arcs.map((p) => p.map(ring));
      else continue;
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const rings of polys) {
        for (const [x, y] of rings[0]) {
          if (x < box[0]) box[0] = x;
          if (y < box[1]) box[1] = y;
          if (x > box[2]) box[2] = x;
          if (y > box[3]) box[3] = y;
        }
      }
      const geometry = g.type === "Polygon" ? { type: "Polygon", coordinates: polys[0] } : { type: "MultiPolygon", coordinates: polys };
      features.push({ type: "Feature", properties: g.properties, geometry });
      items.push({ box, polys });
    }
    return { geojson: { type: "FeatureCollection", features }, items };
  }

  const inBox = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  function inRing(r, x, y) {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
    }
    return inside;
  }
  function featureAt(x, y) {
    for (const entry of loaded.values()) {
      if (!inBox(entry.box, x, y)) continue;
      for (const it of entry.items) {
        if (!inBox(it.box, x, y)) continue;
        for (const rings of it.polys) {
          let inside = false;
          for (const r of rings) if (inRing(r, x, y)) inside = !inside; // los huecos restan
          if (inside) return it.f;
        }
      }
    }
    return null;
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
    const base = { strokeColor: "#ffffff", strokeWeight: 0.6, strokeOpacity: 0.8, zIndex: 0, clickable: false };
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

  function unload(key) {
    const entry = loaded.get(key);
    if (!entry) return;
    if (hovered && entry.items.some((it) => it.f === hovered)) clearHover();
    for (const it of entry.items) layer?.remove(it.f);
    loaded.delete(key);
  }

  function clearHover() {
    if (hovered) layer?.revertStyle();
    hovered = null;
    hideTooltip();
  }

  function onMouseMove(e) {
    if (!layer?.getMap() || !e.latLng) return;
    const f = featureAt(e.latLng.lng(), e.latLng.lat());
    if (!f) return clearHover();
    if (f !== hovered) {
      layer.revertStyle();
      layer.overrideStyle(f, { strokeColor: "#111111", strokeWeight: 2, strokeOpacity: 1, zIndex: 1 });
      hovered = f;
      showTooltip(f);
    }
    if (e.domEvent) placeTooltip(e.domEvent);
  }

  function resetLayer(map) {
    clearHover();
    if (layer) layer.setMap(null);
    for (const l of mapListeners) google.maps.event.removeListener(l);
    loaded.clear();
    layer = new google.maps.Data();
    layerMap = map;
    mapListeners = [
      map.addListener("mousemove", onMouseMove),
      map.addListener("mouseout", clearHover),
      map.addListener("dragstart", clearHover),
      map.addListener("center_changed", clearHover), // también cuando idealista mueve el mapa por código
      map.addListener("zoom_changed", clearHover),
    ];
    legend = null;
  }

  async function update() {
    const seq = ++updateSeq;
    const map = mainMap();
    if (!map || !meta || !cfg || !window.google?.maps) return;
    if (!cfg.enabled) {
      layer?.setMap(null);
      clearHover();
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
      clearHover();
      renderLegend({ hint: "zoom" });
      return;
    }

    // Quitar contornos que ya no corresponden (otra elección u otro nivel) o secciones con poco zoom.
    for (const key of [...loaded.keys()]) {
      const el = pick(key.slice(-2));
      if (!el || geoKey(el, key.slice(-2)) !== key || (el.level === "sec" && zoom < MIN_ZOOM_SEC)) unload(key);
    }

    const view = { provs: [], missing: [], needZoom: false, bounds };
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
      const entry = loaded.get(key);
      if (entry) {
        loaded.delete(key); // marcar como usada recientemente
        loaded.set(key, entry);
        return;
      }
      if (!data[2 * i]) return;
      const { geojson, items } = topoToGeo(data[2 * i]);
      const feats = layer.addGeoJson(geojson, { idPropertyName: "c" });
      items.forEach((it, j) => (it.f = feats[j]));
      loaded.set(key, { box: provinceIndex()[p].b, items });
    });
    // Liberar las provincias menos recientes que ya no se ven.
    const wanted = new Set(view.provs.map((p) => geoKey(pick(p), p)));
    for (const key of [...loaded.keys()]) {
      if (loaded.size <= MAX_LOADED) break;
      if (!wanted.has(key)) {
        unload(key);
        cache.delete(key);
      }
    }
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
    return `<span style="display:inline-block;flex:none;width:12px;height:12px;border-radius:2px;vertical-align:-2px;margin-right:5px;background:${color};opacity:${alpha}"></span>`;
  }

  function describe(el) {
    if (el.level === "mun") {
      const where = `por municipio${Object.keys(el.names || {}).length ? " y distrito en grandes ciudades" : ""}`;
      return el.status === "pro" ? `provisional (noche electoral), ${where}` : where;
    }
    return el.detail === "mun" ? "por municipio" : "por sección censal";
  }

  /** Zonas cargadas que se ven en pantalla, agrupadas por elección (más zonas primero). */
  function visibleByElection(bounds) {
    const sw = bounds.getSouthWest();
    const ne = bounds.getNorthEast();
    const view = [sw.lng(), sw.lat(), ne.lng(), ne.lat()];
    const out = new Map(); // el.id -> { el, rows: [] }
    for (const [key, entry] of loaded) {
      const el = pick(key.slice(-2));
      if (!el) continue;
      for (const it of entry.items) {
        const b = it.box;
        if (b[2] < view[0] || b[0] > view[2] || b[3] < view[1] || b[1] > view[3]) continue;
        const { row } = lookup(it.f.getProperty("c"));
        const g = out.get(el.id) || { el, rows: [] };
        if (row) g.rows.push(row);
        out.set(el.id, g);
      }
    }
    return [...out.values()].sort((a, b) => b.rows.length - a.rows.length);
  }

  function renderLegend({ provs = [], missing = [], needZoom = false, loading = false, hint, bounds } = {}) {
    if (!legend) return;
    const groups = loading || !bounds ? [] : visibleByElection(bounds);
    const els = groups.length ? groups.map((g) => g.el) : [...new Map(provs.map((p) => [pick(p).id, pick(p)])).values()];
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
    if (groups.length) {
      if (cfg.mode === "winner") {
        const wins = new Map(); // siglas -> { color, zonas ganadas en pantalla }
        for (const { el, rows } of groups) {
          for (const row of rows) {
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
    // Mapa pequeño (p. ej. el de la ficha de un anuncio): solo título y elección, para no taparlo.
    const div = layerMap?.getDiv();
    const compact = div && (div.offsetWidth < 520 || div.offsetHeight < 380);
    legend.style.maxWidth = compact ? "200px" : "270px";
    legend.style.margin = compact ? "0 0 20px 6px" : "0 0 24px 10px";
    legend.style.padding = compact ? "4px 7px" : "8px 10px";
    legend.style.fontSize = compact ? "11px" : "12px";
    legend.innerHTML = compact ? head : head + body + noteHtml + foot;
  }

  // ---------- Tooltip ----------
  function ensureTooltip() {
    if (tooltip?.isConnected) return tooltip;
    tooltip = document.createElement("div");
    tooltip.style.cssText =
      "position:fixed;z-index:2147483647;pointer-events:none;background:#fff;color:#222;border-radius:8px;" +
      "box-shadow:0 2px 10px rgba(0,0,0,.35);padding:8px 10px;font:12px/1.4 system-ui,Segoe UI,Arial,sans-serif;" +
      "min-width:190px;max-width:300px;display:none";
    document.documentElement.appendChild(tooltip);
    return tooltip;
  }

  function zoneLabel(c, el, municipal) {
    if (municipal || c.length === 5) return "Todo el municipio";
    if (c.length === 10) return `Distrito ${+c.slice(5, 7)} · Sección ${+c.slice(7)}`;
    return `Distrito ${esc(el?.names?.[c] || +c.slice(5))}`;
  }

  function showTooltip(feature) {
    const c = feature.getProperty("c");
    const { row, el, municipal } = lookup(c);
    const t = ensureTooltip();
    let html =
      `<div style="font-weight:600">${esc(feature.getProperty("m"))}</div>` +
      `<div style="color:#666;margin-bottom:4px">${zoneLabel(c, el, municipal)}${el ? ` · ${esc(el.label)}${el.status === "pro" ? " (provisional)" : ""}` : ""}</div>`;
    if (!row) {
      html += `<div>Sin resultados para esta zona.</div>`;
    } else {
      const s = summarize(row);
      if (municipal) html += `<div style="color:#a15c00;margin-bottom:4px">No hay desglose por sección: es el resultado de todo el municipio.</div>`;
      if (s.censo) html += `<div style="color:#444;margin-bottom:4px">Participación ${fmtPct(s.voters / s.censo)} · ${fmtN(s.censo)} electores</div>`;
      for (let i = 3; i < row.length && i < 3 + 2 * 7; i += 2) {
        const p = el.parties[row[i]];
        html +=
          `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px">` +
          `<span style="display:flex;align-items:baseline;min-width:0;overflow-wrap:anywhere">${swatch(p.c)}${esc(p.s)}</span>` +
          `<span style="white-space:nowrap"><b>${fmtPct(row[i + 1] / s.valid)}</b> <span style="color:#888">${fmtN(row[i + 1])}</span></span></div>`;
      }
    }
    t.innerHTML = html;
    t.style.display = "block";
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
