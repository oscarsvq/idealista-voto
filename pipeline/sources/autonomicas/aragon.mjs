// Cortes de Aragón, 8-2-2026. Open Data Aragón (GA_OD_Core): recurso 380 = resumen por mesa
// (electores, nulos, blancos); recurso 381 = votos por mesa y candidatura (formato largo).
// cod_mesa = prov(2)+mun(3)+distrito(2)+sección(3)+letra de mesa; los 10 primeros dígitos son el CUSEC.
import { finalize } from "../../../extension/src/lib/results.js";

const url = (id) =>
  `https://opendata.aragon.es/GA_OD_Core/download?resource_id=${id}&formato=csv&filters=${encodeURIComponent('{"cod_elec":"CA2026"}')}`;

// Siglas habituales de cada candidatura (el recurso solo publica la denominación).
const SIGLAS = {
  "PARTIDO POPULAR": "PP",
  "PARTIDO SOCIALISTA OBRERO ESPAÑOL": "PSOE",
  "PARTIDO ARAGONES REGIONALISTA": "PAR",
  "CHUNTA ARAGONESISTA": "CHA",
  "COALICIÓN ARAGONESA": "CA",
  "ENTRE TODOS BAJO / BAIX CINCA": "ETBC",
  "ESCAÑOS EN BLANCO PARA DEJAR ESCAÑOS VACÍOS": "EB",
  "IZQUIERDA UNIDA- MOVIMIENTO SUMAR": "IU-MS",
  "PARTIDO ANIMALISTA CON EL MEDIO AMBIENTE": "PACMA",
  "PARTIDO COMUNISTA DE LOS TRABAJADORES DE ESPAÑA": "PCTE",
  "PODEMOS - ALIANZA VERDE": "PODEMOS-AV",
  "POR UN MUNDO MAS JUSTO": "PUM+J",
  "SE ACABÓ LA FIESTA": "SALF",
  "TERUEL EXISTE-COALICIÓN EXISTE": "TE",
  VOX: "VOX",
};

// Parser CSV con comillas (los nombres pueden llevar comas).
function parseCsv(text) {
  const rows = [];
  let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const fixMojibake = (s) => (/Ã./.test(s) ? Buffer.from(s, "latin1").toString("utf8") : s);
const table = (buf) => {
  const [h, ...rows] = parseCsv(new TextDecoder("utf-8").decode(buf));
  return rows.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
};

export default {
  id: "autonomicas-aragon-2026-02",
  cat: "autonomicas",
  label: "Autonómicas Aragón 8F 2026",
  date: "2026-02-08",
  provinces: ["22", "44", "50"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Gobierno de Aragón — Open Data Aragón, Elecciones Cortes de Aragón 2026", url: "https://opendata.aragon.es/" }],
    async load({ cache }) {
      const mesas = table(await cache(url(380), "mesas.csv"));
      const votos = table(await cache(url(381), "votos.csv"));
      const raw = new Map();
      const zone = (mesa) => {
        const cusec = mesa.slice(0, 10);
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        return z;
      };
      for (const r of mesas) {
        const z = zone(r.cod_mesa);
        z.censo += +r.electores_e;
        z.blanco += +r.blancos_e;
        z.nulos += +r.nulos_e;
      }
      const info = new Map();
      for (const r of votos) {
        const name = fixMojibake(r.nombre_par);
        if (!info.has(name)) info.set(name, { s: SIGLAS[name] ?? name, n: name });
        const z = zone(r.cod_mesa);
        z.votes.set(name, (z.votes.get(name) || 0) + +r.votos_e);
      }
      return finalize(info, raw);
    },
  },
};
