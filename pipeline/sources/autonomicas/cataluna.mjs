// Parlament de Catalunya, 12-5-2024. Generalitat de Catalunya (resultatsparlament2024): CSV oficial por mesa
// (Nivell=ME; columnas "Vots <candidatura>" / "% <cand>" / "Escons <cand>"). Sin mesas CERA en ME salvo "Residents Absents" (mun. 998).
import { finalize } from "../../../extension/src/lib/results.js";

const URL = "https://www.gencat.cat/eleccions/resultatsparlament2024/descarregues/epc_2024.csv";

export default {
  id: "autonomicas-cataluna-2024-05",
  cat: "autonomicas",
  label: "Autonómicas Cataluña 12M 2024",
  date: "2024-05-12",
  provinces: ["08", "17", "25", "43"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Generalitat de Catalunya — Resultats Parlament 2024 (epc_2024.csv)", url: "https://www.gencat.cat/eleccions/resultatsparlament2024/" }],
    async load({ cache }) {
      const lines = new TextDecoder("utf-8").decode(await cache(URL, "epc_2024.csv")).split(/\r?\n/).filter(Boolean);
      const header = lines[0].split(";").map((h) => h.trim());
      const col = (name) => header.indexOf(name);
      const [iNiv, iCir, iMun, iDis, iSec, iCens, iNuls, iBlanc] = ["Nivell", "Codi circumscripció", "Codi municipi", "Districte", "Secció", "Cens electoral", "Vots nuls", "Vots en blanc"].map(col);
      const parties = [];
      header.forEach((h, i) => {
        if (h.startsWith("Vots ") && i > col("Vots vàlids") && !["Vots nuls", "Vots en blanc", "Vots a candidatures", "Vots vàlids"].includes(h)) {
          const s = h.slice(5).trim();
          parties.push([i, s]);
        }
      });
      const info = new Map(parties.map(([, s]) => [s, { s, n: s }]));
      const raw = new Map();
      for (const line of lines.slice(1)) {
        const f = line.split(";");
        if (f[iNiv] !== "ME" || +f[iMun] >= 990) continue; // 998: Residents Absents (CERA)
        const cusec = f[iCir] + f[iMun].padStart(3, "0") + f[iDis].padStart(2, "0") + f[iSec].padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        z.censo += +f[iCens];
        z.blanco += +f[iBlanc];
        z.nulos += +f[iNuls];
        for (const [i, s] of parties) z.votes.set(s, (z.votes.get(s) || 0) + +f[i]);
      }
      return finalize(info, raw);
    },
  },
};
