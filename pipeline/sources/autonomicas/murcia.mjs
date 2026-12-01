// Asamblea Regional de Murcia, 28-5-2023. CREM (Centro Regional de Estadística de Murcia): capa WFS est_eleccaut23,
// una feature por sección (codine = CUSEC). Los datos excluyen la CERA (sin geografía): p. ej. censo 1.061.007 frente a 1.098.543 oficial.
import { finalize } from "../../../extension/src/lib/results.js";

const PARTIES = {
  psoe: ["PSOE", "Partido Socialista Obrero Español"],
  pp: ["PP", "Partido Popular"],
  trese_en_accion: ["3e", "Tercera Edad en Acción"],
  ml: ["ML", "Murcia Libre"],
  mr_ve: ["MR-VE", "Más Región-Verdes Equo"],
  mc_reg: ["MC REG", "MC Regional"],
  podemos_iu_verdes_av: ["Podemos+IU-Verdes+AV", "Podemos-Izquierda Unida-Verdes-Alianza Verde"],
  cantonal: ["PCAN", "Partido Cantonal de Cartagena"],
  fe_de_las_jons: ["FE de las JONS", "Falange Española de las J.O.N.S."],
  valores: ["VALORES", "Valores"],
  cs: ["Cs", "Ciudadanos-Partido de la Ciudadanía"],
  pacma: ["PACMA", "Partido Animalista Con el Medio Ambiente"],
  vox: ["VOX", "VOX"],
  por_mi_region: ["POR MI REGION", "Por mi Región"],
  pcpe: ["P.C.P.E.", "Partido Comunista de los Pueblos de España"],
};
const URL =
  "https://mapas-gis-inter.carm.es/geoserver/CRE_DEM_EST_CARM/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=CRE_DEM_EST_CARM:est_eleccaut23&outputFormat=csv&propertyName=" +
  ["codine", "censo", "nulos", "blancos", ...Object.keys(PARTIES)].join(",");

// Parser CSV mínimo con comillas.
function parseCsv(text) {
  const rows = [];
  let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur.replace(/\r$/, "")); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur.replace(/\r$/, "")); rows.push(row); }
  return rows;
}

export default {
  id: "autonomicas-murcia-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Murcia 28M 2023",
  date: "2023-05-28",
  provinces: ["30"],
  source: {
    type: "autonomica",
    attribution: [{ name: "CREM — Elecciones autonómicas 2023 (Región de Murcia)", url: "https://econet.carm.es/web/crem/elecciones-autonomicas" }],
    async load({ cache }) {
      const rows = parseCsv(new TextDecoder("utf-8").decode(await cache(URL, "est_eleccaut23.csv"))).filter((r) => r.length > 1);
      const header = rows[0];
      const col = (n) => header.indexOf(n);
      const info = new Map(Object.values(PARTIES).map(([s, n]) => [s, { s, n }]));
      const raw = new Map();
      for (const f of rows.slice(1)) {
        const cusec = f[col("codine")];
        if (!/^\d{10}$/.test(cusec)) continue;
        const votes = new Map();
        for (const [k, [s]] of Object.entries(PARTIES)) votes.set(s, +f[col(k)] || 0);
        raw.set(cusec, { censo: +f[col("censo")], blanco: +f[col("blancos")], nulos: +f[col("nulos")], votes });
      }
      return finalize(info, raw);
    },
  },
};
