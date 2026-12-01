// Cortes de Castilla y León, 15-3-2026. Portal de datos abiertos de la Junta de Castilla y León:
// CSV largo (una fila por mesa y candidatura; censo, nulos y blancos se repiten en cada fila).
import { finalize } from "../../../extension/src/lib/results.js";

const URL = "https://datosabiertos.jcyl.es/web/jcyl/risp/es/sector-publico/elecciones_2026_final/1285663344325.csv";

export default {
  id: "autonomicas-castilla-y-leon-2026-03",
  cat: "autonomicas",
  label: "Autonómicas Castilla y León 15M 2026",
  date: "2026-03-15",
  provinces: ["05", "09", "24", "34", "37", "40", "42", "47", "49"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Junta de Castilla y León — Datos abiertos, Elecciones a Cortes 2026 (resultados finales)", url: "https://datosabiertos.jcyl.es/web/es/datos-abiertos-castilla-leon.html" }],
    async load({ cache }) {
      const buf = await cache(URL, "mesas.csv");
      let text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
      if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(buf);
      const lines = text.split(/\r?\n/).filter(Boolean);
      const header = lines[0].replace(/^\uFEFF/, "").split(";");
      const col = (name) => header.indexOf(name);
      const [cMesa, cCenso, cNulos, cBlancos, cParty, cVotos] = ["Código de mesa", "Censo", "Votos Nulos", "Votos Blancos", "Partido", "Nº Votos"].map(col);
      if ([cMesa, cCenso, cNulos, cBlancos, cParty, cVotos].some((i) => i < 0)) throw new Error("Cabecera CSV inesperada: " + header);
      const info = new Map();
      const raw = new Map();
      const seenMesa = new Set();
      for (const line of lines.slice(1)) {
        const f = line.split(";");
        // Código de mesa "PP-MMM-D-SSS-L" (provincia, municipio, distrito, sección, letra)
        const [prov, mun, dist, sec] = f[cMesa].split("-");
        if (!sec || +mun === 990 || +dist === 99) continue; // 990: residentes ausentes (C.E.R.A.), sin geografía
        const cusec = prov.padStart(2, "0") + mun.padStart(3, "0") + dist.padStart(2, "0") + sec.padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        if (!seenMesa.has(f[cMesa])) {
          seenMesa.add(f[cMesa]);
          z.censo += +f[cCenso];
          z.blanco += +f[cBlancos];
          z.nulos += +f[cNulos];
        }
        const key = f[cParty].trim();
        if (!info.has(key)) info.set(key, { s: key, n: key });
        z.votes.set(key, (z.votes.get(key) || 0) + +f[cVotos]);
      }
      return finalize(info, raw);
    },
  },
};
