// Content script (mundo aislado): obtiene del service worker el catálogo activo (el de GitHub Pages si
// es más nuevo que el incluido) y sirve a page.js los ficheros de datos, que vive en el mundo de la
// página porque necesita el objeto google.maps de idealista.
//   geo/<año>/<sec|mun>/<CPRO>   contornos
//   res/<elección>/<CPRO>        resultados
//   up/<elección>/<CPRO>         resultados definitivos descargados en local por el service worker
(() => {
  "use strict";
  const TAG = "__idealistaVoto";
  const KEY_RE = /^(geo\/\d{4}\/(sec|mun)|res\/[a-z0-9-]+|up\/[a-z0-9-]+)\/\d{2}$/;
  let meta = null;
  let base = null;
  let cfg = null;

  const post = (msg) => window.postMessage({ [TAG]: msg }, location.origin);

  async function loadCfg() {
    const { cfg: stored } = await chrome.storage.sync.get("cfg");
    return { ...IV_DEFAULTS, ...stored };
  }

  async function init() {
    const [cat, c] = await Promise.all([chrome.runtime.sendMessage({ type: "catalog" }), loadCfg()]);
    ({ meta, base } = cat);
    cfg = c;
    post({ type: "init", meta, cfg });
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.cfg) {
      cfg = { ...IV_DEFAULTS, ...changes.cfg.newValue };
      if (meta) post({ type: "cfg", cfg });
    }
    // Llegó un catálogo remoto nuevo o datos definitivos descargados en local: recargar.
    if (area === "local" && Object.keys(changes).some((k) => k === "remote:meta" || /^up:.+:meta$/.test(k))) init();
  });

  async function load(key) {
    if (key.startsWith("up/")) {
      const [, id, prov] = key.split("/");
      return chrome.runtime.sendMessage({ type: "res", id, prov });
    }
    // ?v= fuerza a la caché HTTP a distinguir versiones del mismo fichero entre publicaciones.
    const res = await fetch(`${base}${key}.json?v=${encodeURIComponent(meta.built)}`).catch(() => null);
    if (res?.ok) return res.json();
    if (res?.status === 404) return null; // provincia sin datos
    // Sin conexión con GitHub Pages: probar con la copia incluida en la extensión.
    const local = await fetch(chrome.runtime.getURL(`data/${key}.json`)).catch(() => null);
    return local?.ok ? local.json() : null;
  }

  window.addEventListener("message", async (e) => {
    if (e.source !== window || !e.data || typeof e.data[TAG] !== "object") return;
    const msg = e.data[TAG];
    if (msg.type === "hello" && meta) {
      post({ type: "init", meta, cfg });
    } else if (msg.type === "need" && KEY_RE.test(msg.key)) {
      let data = null;
      try {
        data = await load(msg.key);
      } catch (err) {
        console.warn("[idealista-voto] no se pudo cargar", msg.key, err);
      }
      post({ type: "data", key: msg.key, data });
    } else if (msg.type === "set" && msg.patch && typeof msg.patch === "object") {
      await chrome.storage.sync.set({ cfg: { ...(await loadCfg()), ...msg.patch } });
    }
  });

  init();
})();
