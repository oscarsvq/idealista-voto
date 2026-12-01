// Asamblea de Madrid, 28-5-2023. Portal de datos abiertos de la Comunidad de Madrid: CSV por mesa
// (cod_muni;Municipio;Distrito;Seccion;Mesa;Censo;...;Votos_blancos;Votos_nulos;Votos_total;<una columna por candidatura>).
import { finalize } from "../../../extension/src/lib/results.js";

const URL =
  "https://datos.comunidad.madrid/dataset/23a6a982-110a-4f87-859f-4c036e493aac/resource/9a7c670b-7d20-4ddd-93ba-d21ad5f85653/download/datos_electorales_elecciones_autonomicas_comunidad_de_madrid_2023.csv";

export default {
  id: "autonomicas-madrid-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Madrid 28M 2023",
  date: "2023-05-28",
  provinces: ["28"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Comunidad de Madrid — datos electorales autonómicas 2023", url: "https://datos.comunidad.madrid/dataset/datos_electorales_elecciones_autonomicas_comunidad_de_madrid_2023" }],
    async load({ cache }) {
      const lines = new TextDecoder("utf-8").decode(await cache(URL, "mesas.csv")).split(/\r?\n/).filter(Boolean);
      const header = lines[0].split(";");
      const col = (name) => header.indexOf(name);
      const firstParty = col("Votos_total") + 1;
      const info = new Map(header.slice(firstParty).map((s) => [s, { s, n: s }]));
      const raw = new Map();
      for (const line of lines.slice(1)) {
        const f = line.split(";");
        if (+f[col("cod_muni")] >= 900) continue; // 990: C.E.R.A. (residentes en el extranjero), sin sección
        const cusec = "28" + f[col("cod_muni")].padStart(3, "0") + f[col("Distrito")].padStart(2, "0") + f[col("Seccion")].padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        z.censo += +f[col("Censo")];
        z.blanco += +f[col("Votos_blancos")];
        z.nulos += +f[col("Votos_nulos")];
        for (let i = firstParty; i < header.length; i++) z.votes.set(header[i], (z.votes.get(header[i]) || 0) + +f[i]);
      }
      return finalize(info, raw);
    },
  },
};
