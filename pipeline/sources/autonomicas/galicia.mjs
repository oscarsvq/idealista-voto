// Parlamento de Galicia, 18-2-2024. Abertos Xunta (dataset 0656): un CSV por provincia, resultados por mesa
// (Cód Cir;Cód Con;Concello;Mesa "DD-SSS-L";Censo;...;Votos nulos;Votos brancos;...;Votos Candidaturas;<una columna por candidatura>).
import { finalize } from "../../../extension/src/lib/results.js";

const BASE = "https://abertos.xunta.gal/es/catalogo/administracion-publica/-/dataset/0656/elecciones-parlamento-galicia-resultados-2024";
const FILES = { "003": "15", "007": "27", "011": "32", "015": "36" };

export default {
  id: "autonomicas-galicia-2024-02",
  cat: "autonomicas",
  label: "Autonómicas Galicia 18F 2024",
  date: "2024-02-18",
  provinces: ["15", "27", "32", "36"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Xunta de Galicia — Abertos: Eleccións ao Parlamento de Galicia 2024", url: "https://abertos.xunta.gal/catalogo/administracion-publica/-/dataset/0656/elecciones-parlamento-galicia-resultados-2024" }],
    async load({ cache }) {
      const info = new Map();
      const raw = new Map();
      for (const [file, prov] of Object.entries(FILES)) {
        const buf = await cache(`${BASE}/${file}/descarga-directa-del-fichero.csv`, `mesas-${prov}.csv`, { minBytes: 1000 });
        const lines = new TextDecoder("latin1").decode(buf).split(/\r?\n/).filter(Boolean);
        const header = lines[0].split(";");
        const col = (n) => header.indexOf(n);
        const first = col("Votos Candidaturas") + 1;
        for (const s of header.slice(first)) if (!info.has(s)) info.set(s, { s, n: s });
        for (const line of lines.slice(1)) {
          const f = line.split(";");
          const mesa = f[col("Mesa")];
          if (!f[col("Cód Con")] || !mesa) continue; // fila Total
          if (+f[col("Cód Con")] >= 900 || mesa.startsWith("99-")) continue; // 990: residentes ausentes (CERA)
          const [dd, sss] = mesa.split("-");
          const cusec = prov + f[col("Cód Con")].padStart(3, "0") + dd.padStart(2, "0") + sss.padStart(3, "0");
          let z = raw.get(cusec);
          if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
          z.censo += +f[col("Censo")];
          z.blanco += +f[col("Votos brancos")];
          z.nulos += +f[col("Votos nulos")];
          for (let i = first; i < header.length; i++) z.votes.set(header[i], (z.votes.get(header[i]) || 0) + (+f[i] || 0));
        }
      }
      return finalize(info, raw);
    },
  },
};
