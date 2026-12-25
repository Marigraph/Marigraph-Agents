// An append-only file where every line carries the hash of the line before it.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
export const GENESIS = '0'.repeat(64);
// Same bytes in Node and in the browser: keys sorted, no spaces.
export function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
export const hashOf = (e) => { const { hash, ...rest } = e; return createHash('sha256').update(canon(rest)).digest('hex'); };
export function check(entries) {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.n !== i) return { ok: false, at: i, why: 'an entry is missing' };
    if (e.prev !== prev) return { ok: false, at: i, why: 'it does not follow the entry before it' };
    if (hashOf(e) !== e.hash) return { ok: false, at: i, why: 'its text was changed' };
    prev = e.hash;
  }
  return { ok: true, count: entries.length, head: prev };
}
export class Ledger {
  constructor(file) {
    this.file = file; this.entries = [];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      let text = fs.readFileSync(file, 'utf8');
      if (text && !text.endsWith('\n')) { // a write cut short by a crash: drop only that unfinished line
        text = text.slice(0, text.lastIndexOf('\n') + 1); fs.copyFileSync(file, file + '.cut'); fs.writeFileSync(file, text);
      }
      this.entries = text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const c = check(this.entries);
      if (!c.ok) throw new Error(`The record is broken at entry ${c.at}: ${c.why}. Refusing to write on top of it.`);
    }
  }
  get head() { return this.entries.at(-1)?.hash ?? GENESIS; }
  add(obj) {
    const e = JSON.parse(JSON.stringify({ ...obj, n: this.entries.length, prev: this.head }));
    e.hash = hashOf(e);
    fs.appendFileSync(this.file, JSON.stringify(e) + '\n');
    this.entries.push(e);
    return e;
  }
}
