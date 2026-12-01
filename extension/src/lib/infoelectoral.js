// Intérprete de los ficheros de resultados por mesa del Ministerio del Interior (Infoelectoral),
// <tipo><aaaa><mm>_MESA.zip. Formato: FICHEROS.doc incluido en cada ZIP (registros de ancho fijo, ANSI).
//   03: candidaturas · 09: datos comunes por mesa · 10: votos por candidatura y mesa
//   11/12: municipios de menos de 250 habitantes (solo municipales; nivel municipio)
import { readZip } from "./zip.js";
import { finalize } from "./results.js";

export const INFOELECTORAL_URL = (file) => `https://infoelectoral.interior.gob.es/estaticos/docxl/apliextr/${file}.zip`;

/** @param {Uint8Array|ArrayBuffer} zipBytes  @returns {Promise<{parties, rows}>} */
export async function parseMesaZip(zipBytes) {
  const zip = readZip(zipBytes);
  const dec = new TextDecoder("latin1");
  const file = async (nn) => {
    const name = [...zip.keys()].find((n) => /\.DAT$/i.test(n) && n.split("/").pop().startsWith(nn));
    return name ? dec.decode(await zip.get(name)()).split(/\r?\n/).filter(Boolean) : [];
  };
  const tipo = [...zip.keys()].map((n) => n.split("/").pop()).find((n) => /^03\d{6}\.DAT$/i.test(n))?.slice(2, 4);
  if (!tipo) throw new Error("ZIP sin fichero de candidaturas (03)");

  // 03: agrupamos por la cabecera de acumulación nacional (PSC -> PSOE, SUMAR-ECP -> SUMAR...).
  const cands = new Map();
  for (const l of await file(`03${tipo}`)) {
    cands.set(l.slice(8, 14), { s: l.slice(14, 64).trim(), n: l.slice(64, 214).trim(), nat: l.slice(226, 232) });
  }
  const head = (code) => {
    const c = cands.get(code);
    return c && cands.has(c.nat) ? c.nat : code;
  };
  const info = new Map([...cands].map(([code, c]) => [code, { s: c.s, n: c.n }]));

  const raw = new Map();
  const zone = (code) => {
    let z = raw.get(code);
    if (!z) raw.set(code, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
    return z;
  };
  const cusec = (l) => l.slice(11, 13) + l.slice(13, 16) + l.slice(16, 18) + l.slice(18, 21);

  for (const l of await file(`09${tipo}`)) {
    if (l.slice(13, 16) === "999") continue; // C.E.R.A.: residentes en el extranjero, sin sección
    const z = zone(cusec(l));
    z.censo += +l.slice(30, 37); // censo de escrutinio
    z.blanco += +l.slice(65, 72);
    z.nulos += +l.slice(72, 79);
  }
  for (const l of await file(`10${tipo}`)) {
    if (l.slice(13, 16) === "999") continue;
    const v = +l.slice(29, 36);
    if (!v) continue;
    const z = zone(cusec(l));
    const h = head(l.slice(23, 29));
    z.votes.set(h, (z.votes.get(h) || 0) + v);
  }

  // Municipales: municipios <250 hab. solo tienen datos a nivel municipio (clave de 5 cifras).
  for (const l of await file(`11${tipo}`)) {
    const z = zone(l.slice(11, 13) + l.slice(13, 16));
    z.censo += +l.slice(133, 136);
    z.blanco += +l.slice(148, 151);
    z.nulos += +l.slice(151, 154);
  }
  const seen = new Set();
  for (const l of await file(`12${tipo}`)) {
    const key = l.slice(9, 20); // provincia + municipio + candidatura: un registro por candidato
    if (seen.has(key)) continue;
    seen.add(key);
    const z = zone(l.slice(9, 11) + l.slice(11, 14));
    const h = head(l.slice(14, 20));
    z.votes.set(h, (z.votes.get(h) || 0) + +l.slice(20, 23));
  }
  return finalize(info, raw);
}
