// Cortes de Castilla-La Mancha, 28-5-2023. Fuentes oficiales de la Junta (portal electoral elecciones2023.castillalamancha.es y
// datosabiertos.castillalamancha.es, ambos retirados; solo quedan copias en Internet Archive):
//  - PDF "Resultados provisionales" por mesa (municipio, distrito-sección-mesa, censo, nulos, blancos y votos por candidatura).
//    Se interpreta el texto del PDF (generado por la propia Junta) → resultados por SECCIÓN censal.
//  - CSV "Resultados_CLM_2023" de datos abiertos (resultados por candidatura y municipio) → códigos INE de municipio.
// Las mesas "SIN GRABAR" del PDF (11 de 2.778) quedan sin datos.
import zlib from "node:zlib";
import { finalize } from "../../../extension/src/lib/results.js";

const WB = "http://web.archive.org/web/2024id_/";
const PDF_URL = WB + "https://elecciones2023.castillalamancha.es/sites/default/files/2023-06/ResultadosprovisionalesCLMbis.pdf";
const CSV_URL = WB + "https://datosabiertos.castillalamancha.es/sites/datosabiertos.castillalamancha.es/files/Resultados_CLM_2023.csv";
const PROVINCES = ["02", "13", "16", "19", "45"]; // orden de las secciones del PDF

// Texto posicionado de cada página: [{x, y, t}] a partir de los bloques BT…ET (TJ/Tj con Tm absoluto).
function pdfPages(buf) {
  const s = buf.toString("latin1");
  const objs = new Map();
  const objRe = /(\d+) 0 obj\r?\n/g;
  const starts = [];
  for (let m; (m = objRe.exec(s)); ) starts.push([+m[1], m.index + m[0].length]);
  for (const [n, a] of starts) objs.set(n, [a, s.indexOf("endobj", a)]);
  const body = (n) => s.slice(...objs.get(n));
  const stream = (n) => {
    const [a, b] = objs.get(n);
    const st = s.slice(a, b).indexOf("stream");
    if (st < 0) return null;
    let off = a + st + 6;
    if (s[off] === "\r") off++;
    if (s[off] === "\n") off++;
    try { return zlib.inflateSync(buf.subarray(off, s.indexOf("endstream", off))).toString("latin1"); } catch { return null; }
  };
  const kids = [...body(2).match(/\/Kids\s*\[([^\]]*)\]/)[1].matchAll(/(\d+) 0 R/g)].map((m) => +m[1]);
  return kids.map((k) => {
    const contents = body(k).match(/\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/)[1];
    const items = [];
    for (const [, ref] of contents.matchAll(/(\d+) 0 R/g)) {
      const d = stream(+ref);
      if (!d) continue;
      for (const [, blk] of d.matchAll(/BT([\s\S]*?)ET/g)) {
        const tm = blk.match(/1 0 0 1 ([\d.-]+) ([\d.-]+) Tm/);
        if (!tm) continue;
        let t = "";
        for (const j of blk.matchAll(/\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*Tj/g)) {
          for (const p of (j[1] ?? `(${j[2]})`).matchAll(/\(((?:[^()\\]|\\.)*)\)|(-?[\d.]+)/g)) {
            if (p[1] !== undefined) t += p[1].replace(/\\([()\\])/g, "$1").replace(/\\(\d{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
            else if (+p[2] < -200) t += " ";
          }
        }
        if (t.trim()) items.push({ x: +tm[1], y: +tm[2], t });
      }
    }
    return items;
  });
}

const CANON = [
  [/^FE DE LAS|^FE DE/, "FE DE LAS JONS"],
  [/^AQUI/, "AQUI AHORA"],
  [/^P\.C\.P/, "P.C.P.E."],
  [/^PCAS/, "PCAS-TC-RC"],
  [/^UNIDAS/, "UNIDAS PODEMOS CLM"],
  [/^PAIS CON/, "PAIS CON GESTORES"],
  [/^ESPA/, "ESPAÑA VACIADA"],
  [/^T.PA/, "TÚPATRIA"],
];
const canon = (t) => {
  const c = t.replace(/\s+/g, " ").trim();
  for (const [re, name] of CANON) if (re.test(c)) return name;
  return c;
};

// Columnas de candidatura de una cabecera: agrupa por x; si no cuadra con el nº de columnas de datos, prueba otros umbrales.
function partyColumns(hdr, blancosX, k) {
  const cand = hdr.filter((i) => i.x > blancosX + 20).sort((a, b) => a.x - b.x);
  for (const gap of [12, 14, 15, 16, 17, 18, 19, 20, 22, 24, 26, 28]) {
    const cells = [];
    for (const h of cand) {
      const last = cells[cells.length - 1];
      if (last && h.x - last.x0 < gap) last.items.push(h);
      else cells.push({ x0: h.x, items: [h] });
    }
    if (cells.length === k) return cells.map((c) => canon(c.items.sort((a, b) => b.y - a.y).map((i) => i.t).join("")));
  }
  throw new Error(`Cabecera del PDF no interpretable (${k} columnas)`);
}

const norm = (s) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/^(.*) \((el|la|los|las|l'|els)\)$/, "$2 $1").replace(/[^a-z0-9]+/g, " ").trim();

function parseMesas(pages) {
  const out = [];
  let parties = null, pre = 0, prov = -1, sig = "";
  for (const items of pages) {
    const mun = items.find((i) => i.t.trim() === "Municipio");
    let body = items;
    if (mun) {
      const hdr = items.filter((i) => i.y > 484);
      body = items.filter((i) => i.y <= 484);
      const bl = hdr.find((i) => /Blancos/.test(i.t));
      pre = hdr.some((i) => /Correc/.test(i.t)) ? 7 : 6;
      // nº de columnas de candidatura: de la primera fila de datos
      const row = body.filter((i) => /^\d-\d{3}-[A-Z]$/.test(i.t.trim()))[0];
      if (row) {
        const k = body.filter((i) => i.y === row.y && i.x > row.x + 1).length - pre;
        parties = partyColumns(hdr, bl.x, k);
        if (parties.join("|") !== sig) { sig = parties.join("|"); prov++; }
      }
    }
    if (!parties) continue;
    const mesaItems = body.filter((i) => /^\d-\d{3}-[A-Z]$/.test(i.t.trim()));
    const names = body.filter((i) => i.x < 170 && !/^\d/.test(i.t.trim()) && !/^[#\d.]+$/.test(i.t.trim()) && !/MESA SIN GRABAR/.test(i.t) && !/^(Municipio|Mesa)\s*$/.test(i.t));
    for (const m of mesaItems) {
      const nums = body.filter((i) => Math.abs(i.y - m.y) < 0.5 && i.x > m.x + 1).sort((a, b) => a.x - b.x).map((i) => i.t.trim());
      if (nums.length !== pre + parties.length) throw new Error(`Fila con ${nums.length} columnas en ${m.t}`);
      const nm = names.filter((n) => owner(mesaItems, n) === m).sort((a, b) => b.y - a.y).map((n) => n.t).join(" ");
      const v = nums.map((n) => parseInt(n, 10));
      out.push({
        prov: PROVINCES[prov], name: nm.replace(/\s+/g, " ").trim(), mesa: m.t.trim(),
        censo: v[pre - 4], nulos: v[pre - 2], blanco: v[pre - 1], votes: parties.map((p, i) => [p, v[pre + i]]),
      });
    }
  }
  return out;
}
// Un nombre (que puede ocupar varias líneas por encima de la fila de datos) pertenece a la primera fila de mesa a su altura o por debajo.
function owner(mesas, n) {
  let best = null;
  for (const m of mesas) if (m.y <= n.y + 1 && (!best || m.y > best.y)) best = m;
  return best;
}

export default {
  id: "autonomicas-castilla-la-mancha-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Castilla-La Mancha 28M 2023",
  date: "2023-05-28",
  note: "Datos por mesa del escrutinio provisional de la Junta (copia en archive.org: la web oficial ya no existe); totales a ±0,02 puntos del resultado definitivo.",
  provinces: ["02", "13", "16", "19", "45"],
  source: {
    type: "autonomica",
    attribution: [
      { name: "Junta de Comunidades de Castilla-La Mancha — Elecciones a Cortes 2023 (resultados por mesa)", url: "https://elecciones2023.castillalamancha.es/resultados/resultadospormesa" },
      { name: "Datos abiertos de Castilla-La Mancha — resultados autonómicas 2023", url: "https://datosabiertos.castillalamancha.es/" },
    ],
    async load({ cache }) {
      // códigos INE por (provincia, nombre) desde el CSV municipal
      const csv = new TextDecoder("latin1").decode(await cache(CSV_URL, "Resultados_CLM_2023.csv", { minBytes: 1000 }));
      const muns = new Map();
      for (const line of csv.split(/\r?\n/).slice(4)) {
        const f = line.split(";");
        if (f.length < 7 || +f[2] >= 990) continue;
        muns.set(f[1].padStart(2, "0") + "|" + norm(f[3]), f[1].padStart(2, "0") + f[2].padStart(3, "0"));
      }
      const mesas = parseMesas(pdfPages(Buffer.from(await cache(PDF_URL, "mesas.pdf", { minBytes: 10000 }))));
      const info = new Map();
      const raw = new Map();
      const unknown = new Set();
      for (const m of mesas) {
        const ine = muns.get(m.prov + "|" + norm(m.name));
        if (!ine) { unknown.add(m.prov + "|" + m.name); continue; }
        const [d, s] = m.mesa.split("-");
        const cusec = ine + d.padStart(2, "0") + s.padStart(3, "0");
        let z = raw.get(cusec);
        if (!z) raw.set(cusec, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        z.censo += m.censo;
        z.blanco += m.blanco;
        z.nulos += m.nulos;
        for (const [p, n] of m.votes) {
          info.set(p, { s: p, n: p });
          z.votes.set(p, (z.votes.get(p) || 0) + n);
        }
      }
      if (unknown.size) throw new Error("Municipios del PDF sin código INE: " + [...unknown].join("; "));
      return finalize(info, raw);
    },
  },
};
