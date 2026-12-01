// Parlamento de Andalucía, 17-5-2026. SIEL (Sistema de Información Electoral de la Junta de Andalucía),
// API REST que alimenta resultadoseleccionesandalucia.es. No hay descarga masiva: se recorre la jerarquía
// provincia → municipio → distrito → sección (resumen + escrutinio por sección). Las respuestas se guardan
// por municipio en rawDir para que las siguientes ejecuciones sean offline.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { finalize } from "../../../extension/src/lib/results.js";

const BASE = "https://ws040.juntadeandalucia.es/siel-api/v1";
const FILTER = "tconvocatoria=5&fconvocatoria=202605&cautonoma=1";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const CONCURRENCY = 8;

async function api(p, tries = 5) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(`${BASE}/${p}`, { headers: { "user-agent": UA, accept: "application/json" }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`${res.status} ${p}`);
      return await res.json();
    } catch (e) {
      if (i + 1 >= tries) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}

async function pool(items, fn, n = CONCURRENCY) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

// Todas las secciones de un municipio: [{d, s, r: resumen, v: votos por candidatura}]
async function fetchMunicipio(prov, mun) {
  const q = `${FILTER}&provincia=${prov}&municipio=${mun}`;
  const out = [];
  for (const d of await api(`opciones/distrito?${q}`)) {
    for (const s of await api(`opciones/seccion?${q}&distrito=${d.clave}`)) {
      const qs = `${q}&distrito=${d.clave}&seccion=${s.valor}`;
      const [r, e] = await Promise.all([api(`resumen/seccion?${qs}`), api(`escrutinio/ambito/seccion?${qs}`)]);
      out.push({
        d: d.clave, s: s.clave,
        r: { censo: r.censo, nulos: r.votosnulos, blanco: r.votosblanco, cand: r.votoscandidatura },
        v: e.votos.map((x) => [x.conjunto, x.numvotos]),
      });
    }
  }
  return out;
}

export default {
  id: "autonomicas-andalucia-2026-05",
  cat: "autonomicas",
  label: "Autonómicas Andalucía 17M 2026",
  date: "2026-05-17",
  provinces: ["04", "11", "14", "18", "21", "23", "29", "41"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Junta de Andalucía — SIEL, Elecciones al Parlamento de Andalucía 2026", url: "https://resultadoseleccionesandalucia.es/" }],
    async load({ rawDir }) {
      await mkdir(rawDir, { recursive: true });
      const info = new Map();
      const raw = new Map();
      const provs = await api(`opciones/provincia?${FILTER}`);
      const jobs = [];
      for (const p of provs) for (const m of await api(`opciones/municipio?${FILTER}&provincia=${p.clave}`)) jobs.push([p.clave, m.clave]);
      const secciones = await pool(jobs, async ([prov, mun]) => {
        const file = path.join(rawDir, `${prov}-${mun}.json`);
        try {
          return JSON.parse(await readFile(file, "utf8"));
        } catch {}
        const data = await fetchMunicipio(prov, mun);
        await writeFile(file, JSON.stringify(data));
        return data;
      });
      jobs.forEach(([prov, mun], i) => {
        for (const { d, s, r, v } of secciones[i]) {
          const cusec = String(prov).padStart(2, "0") + String(mun).padStart(3, "0") + String(d).padStart(2, "0") + String(s).padStart(3, "0");
          const z = { censo: r.censo, blanco: r.blanco, nulos: r.nulos, votes: new Map() };
          for (const [conjunto, n] of v) {
            const k = conjunto.indexOf(" - ");
            const siglas = k < 0 ? conjunto : conjunto.slice(0, k);
            if (!info.has(siglas)) info.set(siglas, { s: siglas, n: k < 0 ? conjunto : conjunto.slice(k + 3) });
            z.votes.set(siglas, (z.votes.get(siglas) || 0) + n);
          }
          raw.set(cusec, z);
        }
      });
      return finalize(info, raw);
    },
  },
};
