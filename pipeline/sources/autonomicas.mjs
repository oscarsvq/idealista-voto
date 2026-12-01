// Carga todos los adaptadores de pipeline/sources/autonomicas/*.mjs (uno por comunidad autónoma).
// Contrato de cada adaptador (export default):
//   { id, cat: "autonomicas", label, date: "AAAA-MM-DD", provinces: ["CPRO", ...], note?,
//     source: { type: "autonomica", attribution: [{ name, url }], load: async ({ cache, getJson, rawDir }) => ({ parties, rows }) } }
// `load` devuelve finalize(info, raw) de extension/src/lib/results.js con filas por CUSEC (10 cifras)
// o, si la fuente solo da municipios, por código de municipio INE (5 cifras).
import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "autonomicas");
const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".mjs") && !f.startsWith("_")).sort();
export const AUTONOMICAS = [];
for (const f of files) {
  const mod = (await import(pathToFileURL(path.join(dir, f)).href)).default;
  // Huella del código del adaptador: si cambia, el pipeline incremental vuelve a generar esa elección.
  // (se normalizan los saltos de línea para que Windows y el runner de Linux den la misma huella).
  mod.codeHash = createHash("sha1").update((await readFile(path.join(dir, f), "utf8")).replace(/\r\n/g, "\n")).digest("hex");
  AUTONOMICAS.push(mod);
}
