// Construye extension/data a partir de fuentes oficiales. Es lo que publica GitHub Pages y lo que la
// extensión lleva dentro como respaldo.
//
//   node build.mjs          incremental: reutiliza lo ya generado y solo trae lo nuevo (lo que ejecuta
//                           cada semana GitHub Actions): datos definitivos publicados después,
//                           convocatorias nuevas de Infoelectoral, adaptadores modificados
//   node build.mjs --full   lo regenera todo desde las fuentes
//
// Salida:
//   meta.json                          catálogo de elecciones, partidos, cortes de color e índice de provincias
//   geo/<año>/sec/<CPRO>.json          TopoJSON de secciones censales (c = CUSEC, m = municipio)
//   geo/<año>/mun/<CPRO>.json          TopoJSON de municipios (c = CUMUN) y distritos de grandes ciudades (c = CUDIS)
//   res/<elección>/<CPRO>.json         { zona: [censo, blanco, nulos, idx, votos, ...] }
import { mkdir, readFile, readdir, rm, writeFile, access } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mapshaper from "mapshaper";
import { parseMesaZip, INFOELECTORAL_URL } from "../extension/src/lib/infoelectoral.js";
import { byProvince } from "../extension/src/lib/results.js";
import { readZip } from "../extension/src/lib/zip.js";
import { fetchLive, liveScopes } from "./sources/live.mjs";
import { AUTONOMICAS } from "./sources/autonomicas.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RAW = path.join(ROOT, "data", "raw");
const OUT = path.join(ROOT, "extension", "data");
const DISCOVERED = path.join(ROOT, "pipeline", "discovered.json");
const FULL = process.argv.includes("--full");
const SCHEMA = 2; // versión del formato de meta.json que entiende la extensión
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const INE_SECCIONADO = (y) => `https://www.ine.es/prodyser/cartografia/seccionado_${y}.zip`;
const SECCIONADO = 2024; // contornos INE a 1-1-2024: los que mejor casan con 23J, 28M y 9J (ver README)

// cat: generales | autonomicas | municipales | europeas.  level: sec (sección censal) | mun (municipio/distrito).
// status: def (escrutinio definitivo) | pro (provisional de la noche electoral).
// upgrade: fichero por mesa de Infoelectoral que sustituye a los datos provisionales en cuanto Interior lo
// publica (lo intentan tanto este pipeline como la propia extensión).
const ELECTIONS = [
  {
    id: "generales-2026-11",
    cat: "generales",
    label: "Generales 29N 2026",
    date: "2026-11-29",
    source: { type: "live", base: "https://resultados.29neleccionesgenerales.es", election: 2, convocatoria: "11-26" },
    upgrade: "02202611_MESA",
  },
  { id: "generales-2023-07", cat: "generales", label: "Generales 23J 2023", date: "2023-07-23", source: { type: "infoelectoral", file: "02202307_MESA" } },
  { id: "municipales-2023-05", cat: "municipales", label: "Municipales 28M 2023", date: "2023-05-28", source: { type: "infoelectoral", file: "04202305_MESA" } },
  { id: "europeas-2024-06", cat: "europeas", label: "Europeas 9J 2024", date: "2024-06-09", source: { type: "infoelectoral", file: "07202406_MESA" } },
  ...AUTONOMICAS,
];

// Comunidades cuya última autonómica no tiene resultados oficiales públicos por debajo de provincia.
const GAPS = [
  {
    cat: "autonomicas",
    label: "Autonómicas Extremadura 21D 2025",
    provinces: ["06", "10"],
    reason: "La Junta de Extremadura solo ha publicado resultados oficiales por provincia (DOE 14-1-2026).",
  },
];

// Convocatorias de ámbito estatal que se buscan solas en Infoelectoral: tipo de fichero, categoría y
// meses mínimos desde la última conocida (las generales pueden adelantarse; las demás tienen calendario fijo).
const DISCOVERY = [
  { tipo: "02", cat: "generales", name: "Generales", minGapMonths: 1 },
  { tipo: "04", cat: "municipales", name: "Municipales", minGapMonths: 36 },
  { tipo: "07", cat: "europeas", name: "Europeas", minGapMonths: 48 },
];
const MONTH_INITIAL = ["E", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]; // 23J, 28M, 29N...

const sources = {
  async infoelectoral(e) {
    const file = path.join(RAW, `${e.source.file}.zip`);
    await download(INFOELECTORAL_URL(e.source.file), file);
    return { level: "sec", status: "def", ...(await parseMesaZip(await readFile(file))) };
  },
  async live(e) {
    const scopes = await liveScopes(e.source.base, e.source.election, getJson);
    const r = await fetchLive({ ...e.source, ...scopes }, getJson);
    console.log(`  provisional: ${r.progress} % de mesas escrutadas`);
    return { level: "mun", status: "pro", districtCities: Object.keys(scopes.districtCities), ...r };
  },
  async autonomica(e) {
    const cache = (url, name, opts) => fetchCached(url, path.join(RAW, "autonomicas", e.id, name), opts);
    return { level: "sec", status: "def", ...(await e.source.load({ cache, getJson, rawDir: path.join(RAW, "autonomicas", e.id) })) };
  },
};

async function main() {
  await mkdir(OUT, { recursive: true });
  const prev = FULL ? null : await readJson(path.join(OUT, "meta.json"));
  const prevById = new Map(prev?.schema === SCHEMA ? prev.elections.map((e) => [e.id, e]) : []);
  const discovered = await discover();
  const all = [...ELECTIONS, ...discovered];

  const libHash = hash(
    ...(await Promise.all(
      ["extension/src/lib/results.js", "extension/src/lib/infoelectoral.js", "pipeline/sources/live.mjs"].map((f) =>
        readFile(path.join(ROOT, f), "utf8").then((s) => s.replace(/\r\n/g, "\n")),
      ),
    )),
  );
  const elections = [];
  const rebuilt = [];
  for (const e of all) {
    const fp = hash(libHash, JSON.stringify(e), e.codeHash ?? "");
    const old = prevById.get(e.id);
    const reusable = old && old.fp === fp && (await exists(path.join(OUT, "res", e.id)));
    let r = null;
    if (e.upgrade && (!reusable || old.status === "pro")) {
      r = await tryUpgrade(e); // ¿publicó ya Interior el escrutinio definitivo por mesa?
    }
    if (!r && reusable && !(old.status === "pro" && old.progress < 100)) {
      elections.push(old);
      continue;
    }
    if (!r) {
      console.log(`Resultados: ${e.label}`);
      r = await sources[e.source.type](e);
    }
    const dir = path.join(OUT, "res", e.id);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    for (const [prov, rows] of Object.entries(byProvince(r.rows))) {
      await writeFile(path.join(dir, `${prov}.json`), JSON.stringify(rows));
    }
    const codes = Object.keys(r.rows);
    const entry = {
      id: e.id, cat: e.cat, label: e.label, date: e.date, provinces: e.provinces ?? null,
      level: r.level, status: r.status, upgrade: r.status === "pro" ? (e.upgrade ?? null) : null, seccionado: SECCIONADO,
      // Detalle real: "sec" si hay filas por sección (los municipios sin desglose se pintan enteros), "mun" si solo municipios.
      detail: codes.some((c) => c.length === 10) ? "sec" : "mun",
      note: e.note ?? null, parties: r.parties, names: r.names ?? {}, progress: r.progress ?? null,
      districtCities: r.districtCities ?? [], fp,
    };
    elections.push(entry);
    rebuilt.push(entry);
  }
  // Resultados de elecciones que ya no están en el catálogo.
  const ids = new Set(elections.map((e) => e.id));
  for (const d of await readdir(path.join(OUT, "res")).catch(() => [])) {
    if (!ids.has(d)) await rm(path.join(OUT, "res", d), { recursive: true, force: true });
  }

  const districtCities = [...new Set(elections.flatMap((e) => e.districtCities ?? []))].sort();
  let provinces = prev?.geo?.[SECCIONADO];
  const geoOk = provinces && prev.geoDistricts?.join() === districtCities.join() && (await exists(path.join(OUT, "geo", String(SECCIONADO))));
  if (!geoOk) {
    console.log(`Geometría INE ${SECCIONADO} (distritos en: ${districtCities.join(", ") || "—"})`);
    provinces = await buildGeometry(SECCIONADO, districtCities);
  }
  for (const e of geoOk ? rebuilt : elections) await coverage(e);

  const meta = {
    schema: SCHEMA,
    built: null,
    elections,
    gaps: GAPS,
    geo: { [SECCIONADO]: provinces },
    geoDistricts: districtCities,
    sources: [
      { name: "Ministerio del Interior — Infoelectoral (resultados definitivos por mesa)", url: "https://infoelectoral.interior.gob.es/es/elecciones-celebradas/area-de-descargas/" },
      ...ELECTIONS.filter((e) => e.source.type === "live").map((e) => ({ name: `Ministerio del Interior — resultados provisionales ${e.label}`, url: e.source.base })),
      ...AUTONOMICAS.flatMap((a) => a.source.attribution ?? []),
      { name: "INE — Cartografía digitalizada de secciones censales", url: "https://www.ine.es/prodyser/cartografia/" },
    ].filter((s, i, all) => all.findIndex((x) => x.url === s.url) === i),
  };
  // `built` identifica la versión de los datos: la extensión solo vuelve a descargar si cambia.
  const same = prev && JSON.stringify({ ...prev, built: null }) === JSON.stringify(meta);
  meta.built = same ? prev.built : new Date().toISOString();
  await writeFile(path.join(OUT, "meta.json"), JSON.stringify(meta, null, 1));
  console.log(same ? "Sin cambios." : `Listo (${rebuilt.length} elecciones regeneradas${geoOk ? "" : ", geometría regenerada"}): ${OUT}`);
}

/** Si Interior ya publicó el fichero por mesa de una elección provisional, la regenera con él. */
async function tryUpgrade(e) {
  const probe = await probeZip(INFOELECTORAL_URL(e.upgrade));
  console.log(`Definitivo de ${e.label} (${e.upgrade}): ${probe.state}`);
  if (probe.state !== "zip") return null;
  await mkdir(RAW, { recursive: true });
  await writeFile(path.join(RAW, `${e.upgrade}.zip`), probe.bytes);
  return { level: "sec", status: "def", ...(await parseMesaZip(probe.bytes)) };
}

/**
 * Busca en Infoelectoral convocatorias estatales posteriores a las conocidas (p. ej. unas generales
 * anticipadas o las próximas municipales) y las añade a pipeline/discovered.json.
 */
async function discover() {
  const known = (await readJson(DISCOVERED)) ?? [];
  const files = new Set([...ELECTIONS, ...known].flatMap((e) => [e.source.file, e.upgrade]).filter(Boolean));
  const now = new Date();
  const found = [];
  probing: for (const d of DISCOVERY) {
    const last = [...ELECTIONS, ...known].filter((e) => e.cat === d.cat).map((e) => e.date).sort().pop();
    if (!last) continue;
    const t = new Date(`${last.slice(0, 7)}-01T00:00:00Z`);
    t.setUTCMonth(t.getUTCMonth() + d.minGapMonths);
    for (; t <= now; t.setUTCMonth(t.getUTCMonth() + 1)) {
      const file = `${d.tipo}${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, "0")}_MESA`;
      if (files.has(file)) continue;
      const probe = await probeZip(INFOELECTORAL_URL(file));
      if (probe.state === "blocked") {
        console.log(`Búsqueda de convocatorias interrumpida: Infoelectoral bloquea la descarga (${file}).`);
        break probing;
      }
      if (probe.state !== "zip") continue;
      // Fichero 02: identificación del proceso; columnas 13-14 = día de la votación.
      const zip = readZip(probe.bytes);
      const name = [...zip.keys()].find((n) => /(^|\/)02\d{6}\.DAT$/i.test(n));
      const line = new TextDecoder("latin1").decode(await zip.get(name)()).split(/\r?\n/)[0];
      const [y, m, day] = [line.slice(16, 20), line.slice(14, 16), line.slice(12, 14)];
      const entry = {
        id: `${d.cat}-${y}-${m}`, cat: d.cat, date: `${y}-${m}-${day}`,
        label: `${d.name} ${+day}${MONTH_INITIAL[+m - 1]} ${y}`,
        source: { type: "infoelectoral", file },
      };
      await mkdir(RAW, { recursive: true });
      await writeFile(path.join(RAW, `${file}.zip`), probe.bytes);
      console.log(`Nueva convocatoria encontrada: ${entry.label} (${file})`);
      found.push(entry);
    }
  }
  if (found.length) await writeFile(DISCOVERED, JSON.stringify([...known, ...found], null, 2) + "\n");
  return [...known, ...found];
}

/** Secciones y municipios/distritos por provincia, en TopoJSON WGS84 simplificado (~12 m). */
async function buildGeometry(year, districtCities) {
  const zip = path.join(RAW, `seccionado_${year}.zip`);
  await download(INE_SECCIONADO(year), zip);
  const shpDir = path.join(RAW, `s${year}`);
  if (!(await exists(shpDir)) || !(await readdir(shpDir)).some((f) => f.endsWith(".shp"))) {
    await mkdir(shpDir, { recursive: true });
    for (const [name, get] of readZip(await readFile(zip))) {
      const base = name.split("/").pop();
      if (/^SECC_CE/i.test(base) && !/\.(sbn|sbx)$/i.test(base)) await writeFile(path.join(shpDir, base), await get());
    }
  }
  const shp = path.join(shpDir, (await readdir(shpDir)).find((f) => f.endsWith(".shp")));
  await rm(path.join(OUT, "geo"), { recursive: true, force: true });

  const provinces = {};
  const common = `-i "${shp}" encoding=utf8 -filter-fields CUSEC,CUDIS,CUMUN,NMUN,CPRO,NPRO,CCA -proj wgs84 -simplify interval=12 keep-shapes`;
  const layers = {
    sec: `-rename-fields c=CUSEC,m=NMUN`,
    // Municipios; en las ciudades con resultados por distrito, un polígono por distrito censal.
    mun: `-each "c = [${districtCities.map((c) => `'${c}'`).join(",")}].indexOf(CUMUN) >= 0 ? CUDIS : CUMUN" -dissolve c copy-fields=NMUN,CPRO,NPRO,CCA -rename-fields m=NMUN`,
  };
  for (const [level, cmd] of Object.entries(layers)) {
    const tmp = path.join(RAW, `geo_${year}_${level}`);
    await rm(tmp, { recursive: true, force: true });
    await mkdir(tmp, { recursive: true });
    await mapshaper.runCommands(`${common} ${cmd} -split CPRO -o "${tmp}/" format=topojson singles quantization=50000 bbox`);
    const out = path.join(OUT, "geo", String(year), level);
    await mkdir(out, { recursive: true });
    for (const f of (await readdir(tmp)).sort()) {
      const topo = JSON.parse(await readFile(path.join(tmp, f), "utf8"));
      const [obj] = Object.values(topo.objects);
      const p0 = obj.geometries[0].properties;
      for (const g of obj.geometries) g.properties = { c: g.properties.c, m: g.properties.m };
      topo.objects = { s: obj };
      await writeFile(path.join(out, `${p0.CPRO}.json`), JSON.stringify(topo));
      provinces[p0.CPRO] = { n: p0.NPRO, ccaa: p0.CCA, b: topo.bbox.map((v) => Math.round(v * 1e4) / 1e4) };
    }
    await rm(tmp, { recursive: true, force: true });
  }
  return Object.fromEntries(Object.entries(provinces).sort());
}

/** Informe del cruce entre resultados y contornos. */
async function coverage(e) {
  const dir = path.join(OUT, "geo", String(e.seccionado), e.level);
  const geo = new Set();
  for (const f of await readdir(dir)) {
    for (const g of JSON.parse(await readFile(path.join(dir, f), "utf8")).objects.s.geometries) geo.add(g.properties.c);
  }
  const res = new Set();
  for (const f of await readdir(path.join(OUT, "res", e.id))) {
    for (const c of Object.keys(JSON.parse(await readFile(path.join(OUT, "res", e.id, f), "utf8")))) res.add(c);
  }
  // Las filas de 5 cifras en datos por sección son municipios pequeños sin desglose (se pintan en todo el municipio).
  const miss = [...res].filter((c) => !geo.has(c) && !(e.level === "sec" && c.length === 5));
  console.log(`  ${e.label}: ${res.size} zonas con resultados, ${miss.length} sin contorno${miss.length ? ` (p. ej. ${miss.slice(0, 6).join(", ")})` : ""}`);
}

/** Una petición a un ZIP de Infoelectoral: "zip" (con bytes), "missing" (404: aún no publicado) o "blocked". */
async function probeZip(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA, referer: new URL(url).origin + "/" } });
      if (res.status === 404) return { state: "missing" };
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (res.ok && bytes[0] === 0x50 && bytes[1] === 0x4b) return { state: "zip", bytes };
    } catch {
      /* se reintenta */
    }
    await new Promise((r) => setTimeout(r, 15000 * attempt));
  }
  return { state: "blocked" };
}

async function download(url, dest) {
  if (await exists(dest)) return;
  await mkdir(path.dirname(dest), { recursive: true });
  for (let attempt = 1; attempt <= 8; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA, referer: new URL(url).origin + "/" } });
      const buf = new Uint8Array(await res.arrayBuffer());
      if (res.ok && buf[0] === 0x50 && buf[1] === 0x4b) {
        await writeFile(dest, buf);
        console.log(`  descargado ${url} (${(buf.length / 1e6).toFixed(1)} MB)`);
        return;
      }
      console.log(`  intento ${attempt}: ${res.status} sin ZIP (¿desafío de Cloudflare?) en ${url}`);
    } catch (err) {
      console.log(`  intento ${attempt}: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 10000 * attempt));
  }
  throw new Error(`No se pudo descargar ${url}`);
}

/**
 * Descarga una vez y guarda en data/raw; devuelve los bytes. Rechaza respuestas HTML (páginas de
 * error o desafíos anti-bot) salvo que se espere HTML.
 */
async function fetchCached(url, dest, { minBytes = 200, allowHtml = false, headers = {} } = {}) {
  if (await exists(dest)) return new Uint8Array(await readFile(dest));
  await mkdir(path.dirname(dest), { recursive: true });
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA, ...headers } });
      const buf = new Uint8Array(await res.arrayBuffer());
      const head = new TextDecoder().decode(buf.subarray(0, 200)).trimStart().toLowerCase();
      const html = head.startsWith("<!doctype html") || head.startsWith("<html");
      if (res.ok && buf.length >= minBytes && (allowHtml || !html)) {
        await writeFile(dest, buf);
        console.log(`  descargado ${url} (${(buf.length / 1e6).toFixed(2)} MB)`);
        return buf;
      }
      console.log(`  intento ${attempt}: ${res.status}, ${buf.length} bytes no válidos en ${url}`);
    } catch (err) {
      console.log(`  intento ${attempt}: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
  throw new Error(`No se pudo descargar ${url}`);
}

async function getJson(url) {
  const res = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const hash = (...parts) => {
  const h = createHash("sha1");
  for (const p of parts) h.update(p);
  return h.digest("hex").slice(0, 16);
};
const readJson = (p) => readFile(p, "utf8").then(JSON.parse, () => null);
const exists = (p) => access(p).then(() => true, () => false);

await main();
