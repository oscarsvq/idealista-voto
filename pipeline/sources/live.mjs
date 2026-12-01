// Resultados provisionales de la noche electoral desde la web oficial de difusión del Ministerio del
// Interior (p. ej. https://resultados.29neleccionesgenerales.es). Es la API pública que usa esa web:
//   /backend-difu/nomenclator/getPartidosColorAgrup                     catálogo de candidaturas
//   /backend-difu/scope/data/getScopeData/{scope}/1/{elec}/1/1/{nivel}   hijos de un ámbito con su escrutinio
// Nivel 90 = municipio; 100 = distrito municipal (solo en algunas grandes ciudades).
// Es el nivel más fino público la noche electoral: los datos por mesa llegan después, en Infoelectoral.
import { finalize } from "../../extension/src/lib/results.js";

/**
 * @param {{base: string, election: number, convocatoria: string, provinces: Record<string,string>,
 *          districtCities: Record<string,string>}} live   configuración de meta.json
 * @param {(url: string) => Promise<any>} getJson
 */
export async function fetchLive(live, getJson) {
  const api = `${live.base}/backend-difu`;
  const catalog = await getJson(`${api}/nomenclator/getPartidosColorAgrup`);
  const conv = catalog.elecciones.find((e) => e.eleccion === live.election)?.convocatoria?.[live.convocatoria];
  if (!conv) throw new Error(`Sin catálogo de candidaturas para ${live.convocatoria}`);
  const info = new Map();
  const head = new Map();
  for (const [code, p] of Object.entries(conv.partidos)) {
    head.set(code, conv.partidos[p.agrupacion] ? p.agrupacion : code);
    info.set(code, { s: p.siglas, n: p.nombre, c: p.color });
  }

  const raw = new Map();
  let mesas = 0;
  let escrutadas = 0;
  const names = {};
  const add = (area, code) => {
    const e = area.escrutinio;
    if (!e) return;
    const val = (x) => (x ? (x.pro ?? x.def ?? 0) : 0);
    const votes = new Map();
    for (const p of e.partidos || []) {
      const h = head.get(p.codigo) || p.codigo;
      votes.set(h, (votes.get(h) || 0) + val(p.votos));
    }
    raw.set(code, { censo: area.censoNoche || 0, blanco: val(e.votosBlancos), nulos: val(e.votosNulos), votes });
    mesas += area.numMesas || 0;
    escrutadas += val(e.mesasEscrutadas);
  };
  const scopeUrl = (scope, level) => `${api}/scope/data/getScopeData/${scope}/1/${live.election}/1/1/${level}`;

  const jobs = [
    ...Object.values(live.provinces).map((scope) => async () => {
      for (const m of (await getJson(scopeUrl(scope, 90))).mapa || []) if (!live.districtCities[m.codigo]) add(m, m.codigo);
    }),
    ...Object.values(live.districtCities).map((scope) => async () => {
      for (const d of (await getJson(scopeUrl(scope, 100))).mapa || []) {
        add(d, d.codigo);
        names[d.codigo] = d.nombre; // el INE no da nombre a los distritos; la web de difusión sí
      }
    }),
  ];
  await pool(jobs, 4);
  const out = finalize(info, raw);
  out.names = names;
  out.progress = mesas ? Math.round((1000 * escrutadas) / mesas) / 10 : null; // % de mesas escrutadas
  return out;
}

/** Ámbitos (provincias y ciudades con distritos) del nomenclátor de la web de difusión. */
export async function liveScopes(base, election, getJson) {
  const nom = await getJson(`${base}/backend-difu/nomenclator/getNomenclator`);
  const ambitos = nom.amb.find((a) => a.elec === election)?.ambitos;
  if (!ambitos) throw new Error(`Nomenclátor sin ámbitos para la elección ${election}`);
  const byI = new Map(ambitos.map((a) => [a.i, a]));
  const provinces = {};
  const districtCities = {};
  for (const a of ambitos) {
    if (a.l === 30) provinces[a.co] = a.c;
    if (a.l === 100) {
      const city = byI.get(a.p.find((p) => p.l === 90)?.p?.[0]);
      if (city) districtCities[city.co] = city.c;
    }
  }
  return { provinces, districtCities };
}

async function pool(jobs, n) {
  let i = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < jobs.length) await jobs[i++]();
    }),
  );
}
