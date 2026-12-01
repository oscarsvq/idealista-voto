(async () => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const CATS = { generales: "Generales", autonomicas: "Autonómicas", municipales: "Municipales", europeas: "Europeas" };
  const byDateDesc = (a, b) => b.date.localeCompare(a.date);

  const { meta } = await chrome.runtime.sendMessage({ type: "catalog" });
  const { cfg: stored } = await chrome.storage.sync.get("cfg");
  const cfg = { ...IV_DEFAULTS, ...stored };
  const save = () => chrome.storage.sync.set({ cfg });

  const inCat = (cat) => meta.elections.filter((e) => e.cat === cat).sort(byDateDesc);
  /** Autonómicas que se muestran: la más reciente de cada comunidad (mismo conjunto de provincias). */
  function latestAutonomicas() {
    const seen = new Set();
    return inCat("autonomicas").filter((e) => {
      const k = e.provinces.join();
      return seen.has(k) ? false : seen.add(k);
    });
  }
  const shown = () => (cfg.cat === "autonomicas" ? latestAutonomicas() : [inCat(cfg.cat).find((e) => e.id === cfg.election) || inCat(cfg.cat)[0]]);

  for (const [cat, name] of Object.entries(CATS)) {
    if (!inCat(cat).length) continue;
    const label = document.createElement("label");
    label.innerHTML = `<input type="radio" name="cat" value="${cat}"> ${name}`;
    $("cats").append(label);
  }

  function fillElections() {
    const sel = $("election");
    sel.replaceChildren();
    const list = inCat(cfg.cat);
    sel.add(new Option(`Más reciente: ${list[0].label}`, ""));
    for (const e of list.slice(1)) sel.add(new Option(e.label, e.id));
    sel.value = list.some((e) => e.id === cfg.election) && cfg.election !== list[0].id ? cfg.election : "";
    $("autonomicas").replaceChildren(...latestAutonomicas().map((e) => Object.assign(document.createElement("li"), { textContent: e.label })));
  }

  function fillParties() {
    const best = new Map(); // siglas -> % máximo entre las elecciones mostradas
    for (const el of shown()) {
      for (const p of el.parties) if (p.pct >= 0.3 || p.q?.[3] >= 10) best.set(p.s, Math.max(best.get(p.s) || 0, p.pct));
    }
    const sel = $("party");
    sel.replaceChildren();
    const multi = shown().length > 1;
    for (const [s, pct] of [...best].sort((a, b) => b[1] - a[1])) {
      sel.add(new Option(multi ? s : `${s} (${pct.toLocaleString("es-ES")} %)`, s));
    }
    if (sel.options.length && ![...sel.options].some((o) => o.value === cfg.party)) {
      cfg.party = sel.options[0].value; // el partido guardado no concurre en lo mostrado: usar el primero
      save();
    }
    sel.value = cfg.party;
  }

  async function renderStatus() {
    const el = cfg.cat === "autonomicas" ? null : shown()[0];
    $("status").hidden = !el || (el.status !== "pro" && !el.upgraded);
    if ($("status").hidden) return;
    if (el.upgraded) {
      $("status-text").textContent = `${el.label}: datos definitivos por sección censal descargados de Infoelectoral.`;
      $("check").hidden = true;
      $("check-result").textContent = "";
      return;
    }
    $("status-text").textContent =
      `${el.label}: resultados provisionales de la noche electoral, por municipio (y distrito en las grandes ciudades). ` +
      "Interior publica el escrutinio definitivo por mesa semanas después; la extensión lo comprueba cada 12 horas y, " +
      "en cuanto esté, lo descarga y pasa a sección censal.";
    $("check").hidden = false;
    showCheck((await chrome.runtime.sendMessage({ type: "checkStatus" }).catch(() => ({})))[`check:${el.id}`]);
  }

  function showCheck(c) {
    const out = $("check-result");
    out.replaceChildren();
    if (!c) return;
    out.append(`Última comprobación: ${new Date(c.at).toLocaleString("es-ES")}. ${c.detail || ""} `);
    if (c.state === "blocked") {
      const a = Object.assign(document.createElement("a"), {
        href: "https://infoelectoral.interior.gob.es/es/elecciones-celebradas/area-de-descargas/",
        target: "_blank",
        textContent: "Abre Infoelectoral, pasa la verificación y vuelve a pulsar el botón.",
      });
      out.append(a);
    }
  }

  function render() {
    $("enabled").checked = cfg.enabled;
    document.querySelector(`input[name=cat][value=${cfg.cat}]`).checked = true;
    const auto = cfg.cat === "autonomicas";
    $("election-field").hidden = auto;
    $("autonomicas-field").hidden = !auto;
    fillElections();
    document.querySelector(`input[name=mode][value=${cfg.mode}]`).checked = true;
    $("party-field").hidden = cfg.mode === "winner";
    $("opacity").value = cfg.opacity;
    $("opacity-out").textContent = `${Math.round(cfg.opacity * 100)} %`;
    fillParties();
    renderStatus();
  }

  if (!inCat(cfg.cat).length) cfg.cat = "generales";
  $("enabled").addEventListener("change", (e) => {
    cfg.enabled = e.target.checked;
    save();
  });
  for (const r of document.querySelectorAll("input[name=cat]")) {
    r.addEventListener("change", (e) => {
      cfg.cat = e.target.value;
      cfg.election = null;
      render();
      save();
    });
  }
  $("election").addEventListener("change", (e) => {
    cfg.election = e.target.value || null;
    render();
    save();
  });
  for (const r of document.querySelectorAll("input[name=mode]")) {
    r.addEventListener("change", (e) => {
      cfg.mode = e.target.value;
      render();
      save();
    });
  }
  $("party").addEventListener("change", (e) => {
    cfg.party = e.target.value;
    save();
  });
  $("opacity").addEventListener("input", (e) => {
    $("opacity-out").textContent = `${Math.round(Number(e.target.value) * 100)} %`;
  });
  // "change" (al soltar) y no "input": storage.sync limita las escrituras por minuto.
  $("opacity").addEventListener("change", (e) => {
    cfg.opacity = Number(e.target.value);
    save();
  });
  $("check").addEventListener("click", async () => {
    $("check").disabled = true;
    $("check-result").textContent = "Comprobando…";
    const res = await chrome.runtime.sendMessage({ type: "checkUpgrades", force: true }).catch((err) => ({ error: String(err) }));
    $("check").disabled = false;
    const el = shown()[0];
    if (res?.[el.id]?.state === "ok") location.reload();
    else showCheck(res?.[el.id] || { at: Date.now(), detail: res?.error || "Sin respuesta." });
  });

  const src = $("sources");
  meta.sources.forEach((s, i) => {
    const a = Object.assign(document.createElement("a"), { href: s.url, target: "_blank", textContent: s.name });
    src.append(i ? " · " : "", a);
  });

  const ver = $("version");
  ver.append(`Datos actualizados el ${new Date(meta.built).toLocaleDateString("es-ES")}. `);
  const refresh = Object.assign(document.createElement("a"), { href: "#", textContent: "Buscar actualización" });
  refresh.addEventListener("click", async (e) => {
    e.preventDefault();
    refresh.textContent = "Buscando…";
    const latest = await chrome.runtime.sendMessage({ type: "refreshRemote" }).catch(() => null);
    if (latest?.meta && latest.meta.built !== meta.built) location.reload();
    else refresh.replaceWith("Ya tienes la versión más reciente.");
  });
  ver.append(refresh);

  render();
})();
