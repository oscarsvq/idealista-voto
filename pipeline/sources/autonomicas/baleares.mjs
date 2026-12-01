// Parlament de les Illes Balears, 28-5-2023. IBESTAT (eDatos): resultados por sección censal.
//  - 000199A_000081: votos válidos a candidatura por candidatura (isla, municipio, distrito, sección y mesa).
//  - 000199A_000012: electores, votos nulos y votos en blanco por la misma jerarquía.
// Se usan las filas de sección (TERRITORIO_CODE = AAAAMMDD_<INE5>_D<dd>_S<sss>); las filas "Voto CERA" quedan fuera.
import { finalize } from "../../../extension/src/lib/results.js";

const BASE = "https://ibestat.es/edatos/apis/statistical-resources/v1.0/datasets/IBESTAT/";
const URL_CAND = BASE + "000199A_000081/2.0.csv";
const URL_PART = BASE + "000199A_000012/1.0.csv";

// CSV con campos entre comillas (los nombres de territorio contienen comas); devuelve filas como arrays.
function* csvRows(text) {
  let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (q) {
      if (c === 34) { if (text.charCodeAt(i + 1) === 34) { cur += '"'; i++; } else q = false; } else cur += text[i];
    } else if (c === 34) q = true;
    else if (c === 44) { row.push(cur); cur = ""; }
    else if (c === 10) { row.push(cur.endsWith("\r") ? cur.slice(0, -1) : cur); yield row; row = []; cur = ""; }
    else cur += text[i];
  }
  if (cur || row.length) { row.push(cur); yield row; }
}
const SEC = /^\d{8}_(\d{5})_D(\d{2})_S(\d{3})$/;

export default {
  id: "autonomicas-baleares-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Baleares 28M 2023",
  date: "2023-05-28",
  provinces: ["07"],
  source: {
    type: "autonomica",
    attribution: [
      { name: "IBESTAT — Resultados electorales autonómicas 2023 según candidaturas (000199A_000081)", url: "https://ibestat.es/edatos/statistical-resources/datasets/IBESTAT/000199A_000081/2.0" },
      { name: "IBESTAT — Participación electoral autonómicas 2023 (000199A_000012)", url: "https://ibestat.es/edatos/statistical-resources/datasets/IBESTAT/000199A_000012/1.0" },
    ],
    async load({ cache }) {
      const opts = { minBytes: 1_000_000, headers: { accept: "text/csv" } };
      const dec = new TextDecoder("utf-8");
      const raw = new Map();
      const zone = (code) => {
        const m = SEC.exec(code);
        if (!m) return null;
        const cusec = "07" + m[1].slice(2) + m[2] + m[3];
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        return z;
      };

      // Participación
      let it = csvRows(dec.decode(await cache(URL_PART, "000199A_000012_1.0.csv", opts)));
      let h = it.next().value;
      let iT = h.indexOf("TERRITORIO_CODE"), iM = h.indexOf("MEDIDAS_CODE"), iV = h.indexOf("OBS_VALUE");
      for (const f of it) {
        if (f.length < h.length) continue;
        const z = f[iT].length === 23 ? zone(f[iT]) : null;
        if (!z) continue;
        const v = +f[iV] || 0;
        if (f[iM] === "ELECTORES") z.censo = v;
        else if (f[iM] === "VOTOS_NULOS") z.nulos = v;
        else if (f[iM] === "VOTOS_VALIDOS_BLANCO") z.blanco = v;
      }

      // Candidaturas
      it = csvRows(dec.decode(await cache(URL_CAND, "000199A_000081_2.0.csv", opts)));
      h = it.next().value;
      iT = h.indexOf("TERRITORIO_CODE");
      iM = h.indexOf("MEDIDAS_CODE");
      iV = h.indexOf("OBS_VALUE");
      const iC = h.indexOf("CANDIDATURA_CODE"), iN = h.indexOf("CANDIDATURA#es");
      const info = new Map();
      for (const f of it) {
        if (f.length < h.length || f[iM] !== "VOTOS_VALIDOS_CANDIDATURA" || f[iC] === "_T" || f[iT].length !== 23) continue;
        const z = zone(f[iT]);
        if (!z) continue;
        const name = f[iN];
        const s = /\(([^()]*)\)\s*$/.exec(name)?.[1] ?? name;
        if (!info.has(f[iC])) info.set(f[iC], { s, n: name });
        z.votes.set(f[iC], (z.votes.get(f[iC]) || 0) + (+f[iV] || 0)); // sin valor = 0 votos
      }
      return finalize(info, raw);
    },
  },
};
