// Parlamento de Canarias, 28-5-2023. ISTAC (Gobierno de Canarias), dataset C00010A_000053 v1.2:
// "Resultados de elecciones Autonómicas circunscripciones insulares según candidaturas, hasta escala de secciones electorales".
// Se usa el voto a las listas de las circunscripciones INSULARES (la papeleta que elige 50 de los 70 diputados y que
// varía localmente: CC, NC-bc, ASG, AHI, AMF...), no la lista de la circunscripción regional (C00010A_000054, 20 diputados,
// solo 3 candidaturas), que no distingue islas. ISTAC no publica por sección el censo, los votos en blanco ni los nulos
// (solo hasta municipio, C00010A_000001), así que esos campos van a 0 y los porcentajes de la extensión son sobre votos a candidaturas.
import { finalize } from "../../../extension/src/lib/results.js";

const BASE = "https://datos.canarias.es/api/estadisticas/statistical-resources/v1.0/datasets/ISTAC/C00010A_000053/1.2";
const HEADERS = { accept: "application/json" };
const SEC = /^\d{8}_(\d{5})_D(\d{2})_S(\d{3})$/;

export default {
  id: "autonomicas-canarias-2023-05",
  cat: "autonomicas",
  label: "Autonómicas Canarias 28M 2023",
  date: "2023-05-28",
  note: "Voto de las circunscripciones insulares. El ISTAC no publica blancos, nulos ni censo por sección: los % son sobre votos a candidaturas.",
  provinces: ["35", "38"],
  source: {
    type: "autonomica",
    attribution: [{ name: "ISTAC — Resultados Autonómicas 2023, circunscripciones insulares (C00010A_000053)", url: "https://www3.gobiernodecanarias.org/istac/elecciones/" }],
    async load({ cache }) {
      const dec = new TextDecoder("utf-8");
      const data = JSON.parse(dec.decode(await cache(BASE + "?fields=-metadata&lang=es", "C00010A_000053_data.json", { minBytes: 100_000, headers: HEADERS }))).data;
      const meta = JSON.parse(dec.decode(await cache(BASE + "?fields=-data&lang=es", "C00010A_000053_meta.json", { minBytes: 100_000, headers: HEADERS }))).metadata;

      const dims = Object.fromEntries(data.dimensions.dimension.map((d) => [d.dimensionId, d.representations.representation]));
      const byIdx = (rep) => { const a = []; for (const r of rep) a[r.index] = r.code; return a; };
      const [terr, meas, cand] = [byIdx(dims.TERRITORIO), byIdx(dims.MEDIDAS), byIdx(dims.CANDIDATURAS)];
      const obs = data.observations.split(" | "); // orden TERRITORIO × MEDIDAS × CANDIDATURAS, observación vacía = sin votos
      if (obs.length !== terr.length * meas.length * cand.length) throw new Error("ISTAC: nº de observaciones inesperado");
      const iVotes = meas.indexOf("VOTOS_VALIDOS_CANDIDATURA");

      const names = new Map(meta.dimensions.dimension.find((d) => d.id === "CANDIDATURAS").dimensionValues.value.map((v) => [v.id, v.name.text[0].value]));
      const info = new Map();
      for (const c of cand) {
        if (c === "_T") continue;
        const n = names.get(c) ?? c;
        info.set(c, { s: /\(([^()]*)\)\s*$/.exec(n)?.[1] ?? n, n });
      }

      const raw = new Map();
      terr.forEach((code, t) => {
        const m = SEC.exec(code);
        if (!m) return;
        const votes = new Map();
        cand.forEach((c, ci) => {
          if (c === "_T") return;
          votes.set(c, +obs[(t * meas.length + iVotes) * cand.length + ci] || 0);
        });
        raw.set(m[1].slice(0, 2) + m[1].slice(2) + m[2] + m[3], { censo: 0, blanco: 0, nulos: 0, votes });
      });
      return finalize(info, raw);
    },
  },
};
