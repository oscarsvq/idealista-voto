// Comprueba un adaptador autonómico sin lanzar todo el pipeline:
//   node pipeline/sources/autonomicas/_check.mjs <fichero.mjs>
// Imprime partidos (% sobre válidos), totales y cobertura contra las secciones INE 2024.
import { readFile, mkdir, writeFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const exists = (p) => access(p).then(() => true, () => false);

const mod = (await import(pathToFileURL(path.resolve(process.argv[2])).href)).default;
const rawDir = path.join(ROOT, "data", "raw", "autonomicas", mod.id);
const cache = async (url, name, { minBytes = 200, allowHtml = false, headers = {} } = {}) => {
  const dest = path.join(rawDir, name);
  if (await exists(dest)) return new Uint8Array(await readFile(dest));
  await mkdir(path.dirname(dest), { recursive: true });
  const res = await fetch(url, { headers: { "user-agent": UA, ...headers } });
  const buf = new Uint8Array(await res.arrayBuffer());
  const head = new TextDecoder().decode(buf.subarray(0, 200)).trimStart().toLowerCase();
  if (!res.ok || buf.length < minBytes || (!allowHtml && (head.startsWith("<!doctype html") || head.startsWith("<html")))) {
    throw new Error(`Descarga no válida ${res.status} ${buf.length} B: ${url}`);
  }
  await writeFile(dest, buf);
  return buf;
};
const getJson = async (url) => {
  const res = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
};

const t0 = Date.now();
const { parties, rows } = await mod.source.load({ cache, getJson, rawDir });
const codes = Object.keys(rows);
const ine = new Set(JSON.parse(await readFile(path.join(ROOT, "data", "raw", "cusec2024.json"), "utf8")));
const inProv = [...ine].filter((c) => mod.provinces.includes(c.slice(0, 2)));
const sec = codes.filter((c) => c.length === 10);
const mun = codes.filter((c) => c.length === 5);
let censo = 0, blanco = 0, nulos = 0;
const votes = parties.map(() => 0);
for (const r of Object.values(rows)) {
  censo += r[0]; blanco += r[1]; nulos += r[2];
  for (let i = 3; i < r.length; i += 2) votes[r[i]] += r[i + 1];
}
const cand = votes.reduce((a, b) => a + b, 0);
console.log(`${mod.label} (${mod.id}) · ${((Date.now() - t0) / 1000).toFixed(1)} s`);
console.log(`zonas: ${sec.length} secciones + ${mun.length} municipios; secciones INE en sus provincias: ${inProv.length}`);
console.log(`secciones con resultados sin contorno INE: ${sec.filter((c) => !ine.has(c)).length} (p. ej. ${sec.filter((c) => !ine.has(c)).slice(0, 5).join(", ")})`);
console.log(`secciones INE sin resultados: ${inProv.filter((c) => !rows[c] && !rows[c.slice(0, 5)]).length}`);
console.log(`censo ${censo} · votantes ${cand + blanco + nulos} · blanco ${blanco} · nulos ${nulos} · candidaturas ${cand}`);
parties.slice(0, 10).forEach((p, i) => console.log(`  ${p.s.padEnd(24)} ${String(votes[i]).padStart(9)}  ${p.pct.toFixed(2)} %  q=${p.q.join("/")}  ${p.c}`));
if (codes.some((c) => !/^\d{5}(\d{5})?$/.test(c))) console.log("¡Códigos de zona no válidos!", codes.filter((c) => !/^\d{5}(\d{5})?$/.test(c)).slice(0, 5));
