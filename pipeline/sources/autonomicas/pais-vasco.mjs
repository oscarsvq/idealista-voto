// Parlamento Vasco, 21-4-2024. Open Data Euskadi: listado de resultados por mesa (ZIP con CSV ';' ISO-8859-1).
// Tras las columnas fijas, cada candidatura ocupa 3 columnas (votos, % candidaturas, % válidos); la cabecera repite el nombre.
import { finalize } from "../../../extension/src/lib/results.js";
import { readZip } from "../../../extension/src/lib/zip.js";

const URL = "https://opendata.euskadi.eus/contenidos/informacion/w_em_descargas/es_def/adjuntos/csv/P24_c.zip";
const PROV = { "Álava": "01", Gipuzkoa: "20", Bizkaia: "48" };
const clean = (s) => s.replace(/^"|"$/g, "").trim();

export default {
  id: "autonomicas-pais-vasco-2024-04",
  cat: "autonomicas",
  label: "Autonómicas País Vasco 21A 2024",
  date: "2024-04-21",
  provinces: ["01", "20", "48"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Gobierno Vasco — Open Data Euskadi: Elecciones al Parlamento Vasco 2024 (resultados por mesa)", url: "https://opendata.euskadi.eus/catalogo/-/resultados-electorales-elecciones-al-parlamento-vasco-2024/" }],
    async load({ cache }) {
      const zip = readZip(await cache(URL, "P24_c.zip"));
      const name = [...zip.keys()].find((k) => /Mes.*\.csv$/i.test(k));
      const lines = new TextDecoder("latin1").decode(await zip.get(name)()).split(/\r?\n/).filter(Boolean);
      const names = lines[0].split(";").map(clean);
      const header = lines[1].split(";").map(clean);
      const col = (n) => header.indexOf(n);
      const first = col("Abstención") + 1;
      const info = new Map();
      const parties = [];
      for (let i = first; i < names.length; i += 3) {
        parties.push([i, names[i]]);
        info.set(names[i], { s: names[i], n: names[i] });
      }
      const raw = new Map();
      for (const line of lines.slice(2)) {
        const f = line.split(";").map(clean);
        const prov = PROV[f[col("TH")]];
        if (!prov || !f[col("Sección")] || +f[col("Cod Municipio")] === 999) continue; // 999: MUNICIPIO CERA (residentes ausentes)
        const cusec = prov + f[col("Cod Municipio")].padStart(3, "0") + f[col("Distrito")].padStart(2, "0") + f[col("Sección")].padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        z.censo += +f[col("Censo")] || 0;
        z.blanco += +f[col("Blancos")] || 0;
        z.nulos += +f[col("Nulos")] || 0;
        for (const [i, s] of parties) z.votes.set(s, (z.votes.get(s) || 0) + (+f[i] || 0));
      }
      return finalize(info, raw);
    },
  },
};
