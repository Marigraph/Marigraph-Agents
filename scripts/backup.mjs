// Copies the record into a folder, a few thousand entries per file, and checks every hash before saving.
//   node scripts/backup.mjs <folder>            add what is new
//   node scripts/backup.mjs <folder> --restore record.jsonl   put the pieces back together
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib'; import { hashOf, GENESIS } from '../src/ledger.mjs';
const [dir, mode, out] = process.argv.slice(2), B = process.env.URL || 'https://marigraph.dev'; if (!dir) throw new Error('Name a folder.');
fs.mkdirSync(dir, { recursive: true });
const files = fs.readdirSync(dir).filter((f) => /^\d{9}-\d{9}\.jsonl\.gz$/.test(f)).sort(); let n = 0, prev = GENESIS;
const test = (e) => { if (e.n !== n || e.prev !== prev || hashOf(e) !== e.hash) throw new Error(`Entry ${n} does not follow the saved copy. The record was changed, or the copy is damaged. Nothing was saved.`); prev = e.hash; n++; };
const fd = mode === '--restore' ? fs.openSync(out, 'wx') : null;
for (const f of files) { const t = zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8'); for (const l of t.split('\n')) if (l) test(JSON.parse(l)); if (fd) fs.writeSync(fd, t); }
if (fd) { fs.closeSync(fd); console.log(`Restored ${n} entries to ${out}`); process.exit(0); }
const had = n; let part = [];
const save = () => { if (!part.length) return; const name = (x) => String(x).padStart(9, '0'); fs.writeFileSync(path.join(dir, `${name(part[0].n)}-${name(part.at(-1).n)}.jsonl.gz`), zlib.gzipSync(part.map((e) => JSON.stringify(e) + '\n').join(''), { level: 9 })); part = []; };
for (let total = Infinity; n < total;) {
  let p; for (let i = 0; !p; i++) try { const r = await fetch(`${B}/api/record?from=${n}&limit=2000`, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`The site answered ${r.status}`); p = await r.json(); } catch (e) { if (i > 4) throw e; await new Promise((s) => setTimeout(s, 5000 * (i + 1))); }
  if (p.total < n) throw new Error(`The site has ${p.total} entries, the copy has ${n}. The record got shorter. Nothing was saved.`);
  total = p.total; if (!p.entries.length) break; for (const e of p.entries) { test(e); part.push(e); } if (part.length >= 20000) save();
}
save(); fs.writeFileSync(path.join(dir, 'HEAD.json'), JSON.stringify({ entries: n, head: prev }, null, 2) + '\n'); console.log(`${n - had} new entries, ${n} in all, head ${prev}`);
