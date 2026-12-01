// Normalización común de resultados (pipeline en Node y service worker de la extensión).
//
// Formato de salida de una elección:
//   parties: [{ s: siglas, n: nombre, c: color, pct: % nacional sobre válidos, q: [4 cortes de quintil en %] }]
//   rows:    { código de zona: [censo, blanco, nulos, idxPartido, votos, idxPartido, votos, ...] }
//            (partidos por votos descendentes; zona = CUSEC de 10 cifras, municipio de 5 o distrito de 7)

// Color habitual y nombre corto de cada formación, casando por siglas.
const PARTY_STYLES = [
  [/^PP(N|dG|deG)?$|^PP\b/, "#1d84ce"],
  [/PSOE|^PSC\b|^PSE\b|^PSE-EE|^PSN\b|^PSdeG/, "#e30613"],
  [/^VOX$/, "#63be21"],
  [/SUMAR/i, "#e51c55"],
  [/^PODEMOS/, "#6a2e68"],
  [/AHORA REP/i, "#ffb232", "Ahora Repúblicas"],
  [/^ERC/, "#ffb232"],
  [/JUNTS/i, "#00c3b2"],
  [/BILDU/i, "#a2c52a"],
  [/PNV|^CEUS/, "#2e8b57"],
  [/B\.?N\.?G/, "#76b3dd"],
  [/^CC|COALICI.N CANARIA/i, "#f5d000"],
  [/U\.?P\.?N/, "#20368b"],
  [/^SALF$|SE ACAB/i, "#5c3a21", "SALF"],
  [/^CS$|^C'S$|CIUDADANOS/i, "#eb6109"],
  [/PACMA/, "#26a69a"],
  [/EXISTE|TERUEL/i, "#2f6f3e"],
  [/^MM\b|^M[AÁ]S MADRID/i, "#00b4a0"],
  [/COMPROM[IÍ]S/i, "#f28c1b"],
  [/^FA$|FRENTE AMPLIO/i, "#c2185b"],
  [/^CUP/, "#fff200"],
];
export const OTHER_COLOR = "#9e9e9e";

export function styleParty(siglas, fallbackColor) {
  for (const [re, color, short] of PARTY_STYLES) if (re.test(siglas)) return { s: short || siglas, c: color };
  return { s: siglas, c: fallbackColor || OTHER_COLOR };
}

/**
 * @param {Map<string, {s: string, n: string, c?: string}>} info  clave de partido -> datos
 * @param {Map<string, {censo: number, blanco: number, nulos: number, votes: Map<string, number>}>} raw
 */
export function finalize(info, raw) {
  const national = new Map();
  let blancos = 0;
  for (const z of raw.values()) {
    blancos += z.blanco;
    for (const [k, v] of z.votes) national.set(k, (national.get(k) || 0) + v);
  }
  const order = [...national.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const idx = new Map(order.map((k, i) => [k, i]));
  const totalValid = blancos + order.reduce((a, k) => a + national.get(k), 0);
  const parties = order.map((k) => {
    const i = info.get(k) || { s: k, n: k };
    const st = styleParty(i.s, i.c);
    return { s: st.s, n: i.n, c: st.c, pct: round2((100 * national.get(k)) / totalValid) };
  });

  // Implantación: provincias donde el partido tiene ≥1 % del voto a candidaturas. Los cortes de color
  // se calculan solo allí; si no, los partidos regionales tendrían todos los quintiles a 0 %.
  const provVotes = new Map();
  for (const [code, z] of raw) {
    const pv = provVotes.get(code.slice(0, 2)) || new Map();
    for (const [k, v] of z.votes) pv.set(k, (pv.get(k) || 0) + v);
    provVotes.set(code.slice(0, 2), pv);
  }
  const present = order.map(() => new Set());
  for (const [prov, pv] of provVotes) {
    let tot = 0;
    for (const v of pv.values()) tot += v;
    for (const [k, v] of pv) if (idx.has(k) && v >= 0.01 * tot) present[idx.get(k)].add(prov);
  }

  const rows = {};
  const shares = order.map(() => []);
  for (const [code, z] of raw) {
    const sorted = [...z.votes.entries()].filter(([k, v]) => v > 0 && idx.has(k)).sort((a, b) => b[1] - a[1]);
    const row = [z.censo, z.blanco, z.nulos];
    let cand = 0;
    for (const [k, v] of sorted) {
      row.push(idx.get(k), v);
      cand += v;
    }
    rows[code] = row;
    const valid = cand + z.blanco;
    if (!valid) continue;
    const prov = code.slice(0, 2);
    order.forEach((k, i) => {
      if (present[i].has(prov)) shares[i].push((100 * (z.votes.get(k) || 0)) / valid);
    });
  }
  parties.forEach((p, i) => {
    const xs = shares[i].sort((a, b) => a - b);
    p.q = xs.length ? [1, 2, 3, 4].map((k) => Math.round(xs[Math.floor((xs.length * k) / 5)] * 10) / 10) : [];
  });
  return { parties, rows };
}

/** Agrupa filas por provincia (dos primeras cifras del código de zona). */
export function byProvince(rows) {
  const out = {};
  for (const [code, row] of Object.entries(rows)) (out[code.slice(0, 2)] ||= {})[code] = row;
  return out;
}

const round2 = (x) => Math.round(x * 100) / 100;
