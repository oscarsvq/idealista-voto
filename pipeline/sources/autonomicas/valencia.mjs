// Corts Valencianes, 28-5-2023. Dades Obertes GVA: CSV por mesa en formato largo (una fila por mesa × candidatura;
// CENS/VOTANTS/V_NULS/V_BLANC se repiten en cada fila de la mesa, V_CAND = votos de esa candidatura).
import { finalize } from "../../../extension/src/lib/results.js";

const URL =
  "https://dadesobertes.gva.es/dataset/dfbe99da-62d8-4be9-86bd-4ac965abfe03/resource/60f818a5-9ae2-483a-ad31-f61b8d016513/download/resultados-elecciones-autonomicas-1-2023.csv";

export default {
  id: "autonomicas-valencia-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Comunitat Valenciana 28M 2023",
  date: "2023-05-28",
  provinces: ["03", "12", "46"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Generalitat Valenciana — Resultados elecciones autonómicas 2023 (Dades Obertes)", url: "https://dadesobertes.gva.es/dataset/pre-result-elec-autonom-2023" }],
    async load({ cache }) {
      const lines = new TextDecoder("windows-1252").decode(await cache(URL, "resultados-autonomicas-2023.csv")).split(/\r?\n/).filter(Boolean);
      const header = lines[0].split(",");
      const [iProv, iMun, iDis, iSec, iMesa, iCens, iNuls, iBlanc, iCand, iSig, iDesc] = ["CProv", "Codimuni", "Districte", "Secció", "CodiMesa", "CENS", "V_NULS", "V_BLANC", "V_CAND", "SIGLES_CANDIDATURA", "DESC_CANDIDATURA"].map((n) => header.indexOf(n));
      const info = new Map();
      const raw = new Map();
      const seenMesa = new Set();
      for (const line of lines.slice(1)) {
        const f = line.split(",");
        if (f.length !== header.length) throw new Error("Fila con comas inesperadas: " + line);
        const mun = f[iMun].padStart(5, "0");
        if (+mun.slice(2) >= 990) continue; // 990: residentes ausentes (CERA)
        const cusec = f[iProv].padStart(2, "0") + mun.slice(2) + f[iDis].padStart(2, "0") + f[iSec].padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        const mk = cusec + "|" + f[iMesa];
        if (!seenMesa.has(mk)) {
          seenMesa.add(mk);
          z.censo += +f[iCens];
          z.blanco += +f[iBlanc];
          z.nulos += +f[iNuls];
        }
        const s = f[iSig];
        if (!info.has(s)) info.set(s, { s, n: f[iDesc] });
        z.votes.set(s, (z.votes.get(s) || 0) + +f[iCand]);
      }
      return finalize(info, raw);
    },
  },
};
