// The helper that turns a drawing into a PNG. It runs beside the server and is closed when idle.
import fs from 'node:fs';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
const dir = path.join(import.meta.dirname, 'fonts'), fontBuffers = fs.readdirSync(dir).filter((f) => f.endsWith('.ttf')).map((f) => fs.readFileSync(path.join(dir, f)));
const ready = initWasm(fs.readFileSync(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')));
parentPort.on('message', async ({ id, svg }) => {
  try { await ready; const r = new Resvg(svg, { font: { fontBuffers, defaultFontFamily: 'Public Sans Thin' } }), i = r.render(), png = i.asPng(); i.free(); r.free(); parentPort.postMessage({ id, png }); }
  catch (e) { parentPort.postMessage({ id, error: String(e.message ?? e) }); }
});
