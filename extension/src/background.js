// Service worker. Mantiene los datos al día sin reinstalar la extensión:
//  1. Catálogo remoto: cada día consulta meta.json en GitHub Pages (lo regenera una tarea semanal de
//     GitHub Actions). Si es más nuevo que el incluido en la extensión, los datos se leen de allí.
//  2. Datos definitivos de Infoelectoral: si una elección sigue en provisional y Interior ya ha
//     publicado su fichero por mesa, lo descarga, lo agrega por sección y lo guarda en local (útil si
//     la tarea de GitHub no consigue pasar el control anti-bots de Infoelectoral).
//
// storage.local:
//   remote:meta     meta.json remoto más reciente      remote:at   última consulta (ms)
//   up:<id>:meta    { parties, level: "sec", status: "def", detail, at }   (elección mejorada en local)
//   up:<id>:<CPRO>  { zona: fila }
//   check:<id>      { at, state: "pending" | "blocked" | "error" | "ok", detail }
import { parseMesaZip, INFOELECTORAL_URL } from "./lib/infoelectoral.js";
import { byProvince } from "./lib/results.js";

const REMOTE_BASE = "https://oscarsvq.github.io/idealista-voto/";
const SCHEMA = 2;
const REMOTE_EVERY_MIN = 24 * 60;
const CHECK_EVERY_MIN = 12 * 60;

let bundledPromise = null;
const bundledMeta = () => (bundledPromise ||= fetch(chrome.runtime.getURL("data/meta.json")).then((r) => r.json()));

/** Catálogo activo: el remoto si es más nuevo que el incluido. { meta, base } */
async function activeCatalog() {
  const bundled = await bundledMeta();
  const { "remote:meta": remote } = await chrome.storage.local.get("remote:meta");
  if (remote?.schema === SCHEMA && remote.built > bundled.built) return { meta: remote, base: REMOTE_BASE };
  return { meta: bundled, base: chrome.runtime.getURL("data/") };
}

async function refreshRemote(force = false) {
  const { "remote:at": at } = await chrome.storage.local.get("remote:at");
  if (!force && at && Date.now() - at < REMOTE_EVERY_MIN * 60000) return;
  await chrome.storage.local.set({ "remote:at": Date.now() });
  try {
    const res = await fetch(`${REMOTE_BASE}meta.json`, { cache: "no-store" });
    if (!res.ok) return;
    const meta = await res.json();
    if (meta.schema !== SCHEMA) return; // formato de una versión más nueva de la extensión
    const { "remote:meta": old } = await chrome.storage.local.get("remote:meta");
    if (old?.built !== meta.built) await chrome.storage.local.set({ "remote:meta": meta });
  } catch {
    /* sin conexión o Pages caído: se sigue con lo que hay */
  }
}

/** Catálogo con las mejoras locales aplicadas a las elecciones que el catálogo aún tiene en provisional. */
async function catalog() {
  refreshRemote(); // en segundo plano; si trae algo nuevo, storage.onChanged avisa a las páginas
  const { meta, base } = await activeCatalog();
  const pro = meta.elections.filter((e) => e.status === "pro" && e.upgrade);
  const got = pro.length ? await chrome.storage.local.get(pro.map((e) => `up:${e.id}:meta`)) : {};
  return {
    base,
    meta: {
      ...meta,
      elections: meta.elections.map((e) => {
        const up = e.status === "pro" && got[`up:${e.id}:meta`];
        return up ? { ...e, ...up, upgraded: true } : e;
      }),
    },
  };
}

async function checkUpgrades(force = false) {
  const { meta } = await activeCatalog();
  const out = {};
  for (const e of meta.elections.filter((x) => x.status === "pro" && x.upgrade)) {
    const key = `check:${e.id}`;
    const { [`up:${e.id}:meta`]: done, [key]: last } = await chrome.storage.local.get([`up:${e.id}:meta`, key]);
    if (done) {
      out[e.id] = { state: "ok", at: done.at };
      continue;
    }
    if (!force && last && Date.now() - last.at < CHECK_EVERY_MIN * 60000) {
      out[e.id] = last;
      continue;
    }
    const result = await tryUpgrade(e);
    await chrome.storage.local.set({ [key]: result });
    out[e.id] = result;
  }
  return out;
}

async function tryUpgrade(e) {
  const at = Date.now();
  try {
    // credentials: si el usuario ha pasado el control anti-bots de Infoelectoral en este navegador,
    // su cookie permite la descarga.
    const res = await fetch(INFOELECTORAL_URL(e.upgrade), { credentials: "include", cache: "no-store" });
    if (res.status === 404) return { at, state: "pending", detail: "Interior aún no ha publicado los datos por mesa." };
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!res.ok || buf[0] !== 0x50 || buf[1] !== 0x4b) {
      return { at, state: "blocked", detail: `Infoelectoral respondió ${res.status} sin fichero (control anti-bots).` };
    }
    const { parties, rows } = await parseMesaZip(buf);
    const items = { [`up:${e.id}:meta`]: { parties, level: "sec", status: "def", detail: "sec", names: {}, at } };
    for (const [prov, provRows] of Object.entries(byProvince(rows))) items[`up:${e.id}:${prov}`] = provRows;
    await chrome.storage.local.set(items);
    return { at, state: "ok", detail: `${Object.keys(rows).length} secciones` };
  } catch (err) {
    return { at, state: "error", detail: String(err?.message || err) };
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const handle = {
    catalog: () => catalog(),
    res: async () => (await chrome.storage.local.get(`up:${msg.id}:${msg.prov}`))[`up:${msg.id}:${msg.prov}`] ?? null,
    checkUpgrades: () => checkUpgrades(!!msg.force),
    refreshRemote: async () => {
      await refreshRemote(true);
      return catalog();
    },
    checkStatus: async () => {
      const { meta } = await activeCatalog();
      const keys = meta.elections.filter((e) => e.upgrade).flatMap((e) => [`check:${e.id}`, `up:${e.id}:meta`]);
      return { ...(keys.length ? await chrome.storage.local.get(keys) : {}), ...(await chrome.storage.local.get("remote:at")) };
    },
  }[msg?.type];
  if (!handle) return false;
  handle().then(reply, (err) => reply({ error: String(err?.message || err) }));
  return true; // respuesta asíncrona
});

chrome.alarms.create("refreshRemote", { periodInMinutes: REMOTE_EVERY_MIN, delayInMinutes: 1 });
chrome.alarms.create("checkUpgrades", { periodInMinutes: CHECK_EVERY_MIN, delayInMinutes: 2 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "refreshRemote") refreshRemote(true);
  if (a.name === "checkUpgrades") checkUpgrades();
});
chrome.runtime.onStartup.addListener(() => refreshRemote());
chrome.runtime.onInstalled.addListener(async () => {
  await refreshRemote(true);
  checkUpgrades();
});
