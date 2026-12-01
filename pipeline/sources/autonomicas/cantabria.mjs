// Parlamento de Cantabria, 28-5-2023. Gobierno de Cantabria: escrutinio definitivo por mesa (XLS, hoja "Mesas";
// Codcir, Codmun, Municipio, Mesa "distrito-sección-mesa", Censo, ..., Votos Nulos, Votos Blancos, <una columna por candidatura>).
import XLSX from "xlsx";
import { finalize } from "../../../extension/src/lib/results.js";

const URL =
  "https://www.cantabria.es/documents/16323/31095795/DatEscrut_Def_Auto_2023_Cantabria.xls/1d402f4a-a879-9e12-13c5-f297fe0b0fc8?t=1690804216170";

export default {
  id: "autonomicas-cantabria-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Cantabria 28M 2023",
  date: "2023-05-28",
  provinces: ["39"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Gobierno de Cantabria — Histórico de resultados electorales (escrutinio definitivo Parlamento 2023)", url: "https://www.cantabria.es/historico-resultados-elecciones" }],
    async load({ cache }) {
      const wb = XLSX.read(await cache(URL, "esc2023.xls"), { type: "array" });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets.Mesas, { header: 1, defval: 0 });
      const header = rows[0].map((h) => String(h).trim());
      const col = (n) => header.indexOf(n);
      const first = col("Votos Blancos") + 1;
      const info = new Map(header.slice(first).map((s) => [s, { s, n: s }]));
      const raw = new Map();
      for (const f of rows.slice(1)) {
        const mesa = String(f[col("Mesa")] || "");
        if (!mesa || +f[col("Codmun")] >= 990 || mesa.startsWith("99-")) continue; // total / residentes ausentes
        const [dd, sss] = mesa.split("-");
        const cusec = "39" + String(f[col("Codmun")]).padStart(3, "0") + dd.padStart(2, "0") + sss.padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        z.censo += +f[col("Censo")];
        z.blanco += +f[col("Votos Blancos")];
        z.nulos += +f[col("Votos Nulos")];
        for (let i = first; i < header.length; i++) z.votes.set(header[i], (z.votes.get(header[i]) || 0) + (+f[i] || 0));
      }
      return finalize(info, raw);
    },
  },
};
