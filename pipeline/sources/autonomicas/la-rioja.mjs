// Parlamento de La Rioja, 28-5-2023. Gobierno de La Rioja (opendata): resumen por mesa y votos por partido por mesa
// (CSV ';' ISO-8859-1, todas las elecciones desde 1983; se filtra ANIO_ELECTORAL=2023).
import { finalize } from "../../../extension/src/lib/results.js";

const RESUMEN = "https://ias1.larioja.org/opendata/download?r=Y2Q9Mzk4fGNmPTAz";
const DETALLE = "https://ias1.larioja.org/opendata/download?r=Y2Q9NDAwfGNmPTAz";

const parse = (buf) => {
  const lines = new TextDecoder("latin1").decode(buf).split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(";");
  const col = (n) => header.indexOf(n);
  return { rows: lines.slice(1).filter((l) => l.startsWith("2023;")).map((l) => l.split(";")), col };
};
const cusec = (f, col) => "26" + f[col("CODIGO_MUNICIPIO")].padStart(3, "0") + f[col("DISTRITO")].padStart(2, "0") + f[col("SECCION")].padStart(3, "0");

export default {
  id: "autonomicas-la-rioja-2023-05",
  cat: "autonomicas",
  label: "Autonómicas La Rioja 28M 2023",
  date: "2023-05-28",
  provinces: ["26"],
  source: {
    type: "autonomica",
    attribution: [{ name: "Gobierno de La Rioja — Datos abiertos: resultados electorales por mesa", url: "https://web.larioja.org/dato-abierto/datoabierto?n=opd-398" }],
    async load({ cache }) {
      const res = parse(await cache(RESUMEN, "resumen_mesa.csv", { minBytes: 10000 }));
      const det = parse(await cache(DETALLE, "detalle_mesa.csv", { minBytes: 10000 }));
      const info = new Map();
      const raw = new Map();
      const zoneOf = (f, col) => {
        if (+f[col("CODIGO_MUNICIPIO")] >= 200 && /ausentes|CERA/i.test(f.join(";"))) return null; // MESA CERA
        const k = cusec(f, col);
        let z = raw.get(k);
        if (!z) raw.set(k, (z = { censo: 0, blanco: 0, nulos: 0, votes: new Map() }));
        return z;
      };
      for (const f of res.rows) {
        const z = zoneOf(f, res.col);
        if (!z) continue;
        z.censo += +f[res.col("CENSO")];
        z.blanco += +f[res.col("VOTOS_EN_BLANCO")];
        z.nulos += +f[res.col("VOTOS_NULOS")];
      }
      for (const f of det.rows) {
        if (/ausentes|CERA/i.test(f[det.col("MUNICIPIO")])) continue;
        const k = cusec(f, det.col);
        const z = raw.get(k);
        if (!z) continue;
        const s = f[det.col("SIGLAS_PARTIDO")];
        if (!info.has(s)) info.set(s, { s, n: f[det.col("DENOMINACION_PARTIDO")] });
        z.votes.set(s, (z.votes.get(s) || 0) + +f[det.col("VOTOS")]);
      }
      return finalize(info, raw);
    },
  },
};
