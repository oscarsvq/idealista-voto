// Genera los PNG de iconos e imágenes de tienda a partir de los SVG de store/ con Edge o Chrome sin
// interfaz.  Uso:  node store/render.mjs   (BROWSER=ruta\al\navegador.exe si no está en la ruta por defecto)
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const browser = process.env.BROWSER || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const tmp = path.join(here, ".render");
mkdirSync(tmp, { recursive: true });
mkdirSync(path.join(root, "extension", "icons"), { recursive: true });
mkdirSync(path.join(here, "images"), { recursive: true });

const jobs = [
  ...[16, 32, 48, 128].map((s) => ["icon.svg", s, s, path.join(root, "extension", "icons", `icon${s}.png`)]),
  ["icon.svg", 300, 300, path.join(here, "images", "logo-300.png")], // logo de Edge Add-ons
  ["promo.svg", 440, 280, path.join(here, "images", "promo-440x280.png")], // imagen promocional pequeña
];

for (const [svg, w, h, out] of jobs) {
  const html = path.join(tmp, "page.html");
  writeFileSync(
    html,
    `<!doctype html><html><body style="margin:0;overflow:hidden">` +
      `<img src="${pathToFileURL(path.join(here, svg)).href}" style="display:block;width:${w}px;height:${h}px"></body></html>`,
  );
  execFileSync(browser, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000",
    `--user-data-dir=${path.join(tmp, "profile")}`, `--window-size=${w},${h}`, `--screenshot=${out}`, pathToFileURL(html).href,
  ], { stdio: "ignore" });
  console.log("escrito", path.relative(root, out));
}
rmSync(tmp, { recursive: true, force: true });
