// Junta General del Principado de Asturias, 28-5-2023. SADEI (Sociedad Asturiana de Estudios Económicos e Industriales):
// la aplicación oficial de resultados solo publica las autonómicas por concejo (CargarDetalleMesas devuelve vacío),
// así que la zona es el código INE de municipio (5 dígitos).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { finalize } from "../../../extension/src/lib/results.js";

const API = "https://www.sadei.es/tematico/aplicaciones/EleccionesNew/Resultados/CargarResultados?convocatoriaId=autonomicas-2023&circunscripcion=0&mun=";
// Filas de indicadores (no candidaturas): emitidos, válidos, blancos, abstención, nulos, a candidaturas, censo.
const INDICATORS = new Set(["302", "303", "304", "305", "306", "307", "400"]);

export default {
  id: "autonomicas-asturias-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Asturias 28M 2023",
  date: "2023-05-28",
  provinces: ["33"],
  source: {
    type: "autonomica",
    attribution: [{ name: "SADEI — Elecciones autonómicas 2023 (Principado de Asturias)", url: "https://www.sadei.es/elecciones" }],
    async load({ getJson, rawDir }) {
      await mkdir(rawDir, { recursive: true });
      const info = new Map();
      const raw = new Map();
      for (let n = 1; n <= 78; n++) {
        const mun = String(n).padStart(2, "0");
        const file = path.join(rawDir, `concejo_${mun}.json`);
        let json;
        try {
          json = JSON.parse(await readFile(file, "utf8"));
        } catch {
          for (let attempt = 0; ; attempt++) {
            try {
              json = await getJson(API + mun);
              if (!json.correcto || !json.datos?.length) throw new Error(`sin datos concejo ${mun}`);
              break;
            } catch (e) {
              if (attempt >= 3) throw e;
              await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
            }
          }
          await writeFile(file, JSON.stringify(json));
        }
        const z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() };
        for (const d of json.datos) {
          if (d.CodParti === "400") z.censo = d.Votos;
          else if (d.CodParti === "304") z.blanco = d.Votos;
          else if (d.CodParti === "306") z.nulos = d.Votos;
          else if (!INDICATORS.has(d.CodParti)) {
            if (!info.has(d.Siglas)) info.set(d.Siglas, { s: d.Siglas, n: d.Partido || d.Nombre || d.Siglas });
            z.votes.set(d.Siglas, (z.votes.get(d.Siglas) || 0) + d.Votos);
          }
        }
        raw.set("33" + String(n).padStart(3, "0"), z);
      }
      return finalize(info, raw);
    },
  },
};
