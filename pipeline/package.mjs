// Empaqueta extension/ en dist/voto-por-barrios-<versión>.zip para subirlo a Chrome Web Store y
// Microsoft Edge Add-ons (manifest.json en la raíz del ZIP).  Uso:  cd pipeline && npm run package
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "extension");
const manifest = JSON.parse(await readFile(path.join(SRC, "manifest.json"), "utf8"));
const out = path.join(ROOT, "dist", `voto-por-barrios-${manifest.version}.zip`);

async function* walk(dir) {
  for (const e of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const parts = [];
const central = [];
let offset = 0;
let count = 0;
for await (const file of walk(SRC)) {
  const name = Buffer.from(path.relative(SRC, file).split(path.sep).join("/"), "utf8");
  const data = await readFile(file);
  const comp = deflateRawSync(data, { level: 9 });
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); // versión necesaria
  local.writeUInt16LE(0x0800, 6); // nombres en UTF-8
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(0x00210000, 10); // fecha/hora fijas (1-1-1980): ZIP reproducible
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(20, 4);
  cen.writeUInt16LE(20, 6);
  cen.writeUInt16LE(0x0800, 8);
  cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(0x00210000, 12);
  cen.writeUInt32LE(crc, 16);
  cen.writeUInt32LE(comp.length, 20);
  cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(name.length, 28);
  cen.writeUInt32LE(offset, 42);
  parts.push(local, name, comp);
  central.push(cen, name);
  offset += local.length + name.length + comp.length;
  count++;
}
const cenSize = central.reduce((a, b) => a + b.length, 0);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(count, 8);
end.writeUInt16LE(count, 10);
end.writeUInt32LE(cenSize, 12);
end.writeUInt32LE(offset, 16);
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, Buffer.concat([...parts, ...central, end]));
console.log(`${path.relative(ROOT, out)}: ${count} ficheros, ${((offset + cenSize + 22) / 1e6).toFixed(1)} MB`);
