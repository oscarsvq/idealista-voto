// Parlamento de Navarra, 28-5-2023. Datos abiertos del Gobierno de Navarra: CSV por mesa
// (Codcir,Codmun,Municipio,Mesa "distrito-sección-mesa",Censo,...,Votos_Nulos,Votos_Blancos,<una columna por candidatura>).
import { finalize } from "../../../extension/src/lib/results.js";

const URL =
  "https://datosabiertos.navarra.es/dataset/be88dde7-330c-4b86-aa5c-480514608cbd/resource/56b7ce53-4881-475a-8c79-82da43cb01ed/download/escrutinio_parlamento_mesas_2023.csv";

export default {
  id: "autonomicas-navarra-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Navarra 28M 2023",
  date: "2023-05-28",
  provinces: ["31"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Gobierno de Navarra — Resultados elecciones al Parlamento de Navarra 2023 por mesas", url: "https://datosabiertos.navarra.es/dataset/resultados-de-las-elecciones-al-parlamento-de-navarra-agrupados-por-mesas-electorales" }],
    async load({ cache }) {
      const lines = new TextDecoder("utf-8").decode(await cache(URL, "mesas.csv")).split(/\r?\n/).filter(Boolean);
      const header = lines[0].split(",");
      const col = (n) => header.indexOf(n);
      const first = col("Votos_Blancos") + 1;
      const info = new Map(header.slice(first).map((s) => [s, { s, n: s }]));
      const raw = new Map();
      for (const line of lines.slice(1)) {
        const f = line.split(",");
        const muni = f[col("Codmun")];
        if (+muni === 990 || /ausentes|CERA/i.test(line)) continue; // residentes ausentes
        const [dd, sss] = f[col("Mesa")].split("-");
        const cusec = "31" + muni.padStart(3, "0") + dd.padStart(2, "0") + sss.padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        z.censo += +f[col("Censo")];
        z.blanco += +f[col("Votos_Blancos")];
        z.nulos += +f[col("Votos_Nulos")];
        for (let i = first; i < header.length; i++) z.votes.set(header[i], (z.votes.get(header[i]) || 0) + (+f[i] || 0));
      }
      return finalize(info, raw);
    },
  },
};
