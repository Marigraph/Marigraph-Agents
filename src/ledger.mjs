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
const fault = (e, i, prev) => e.n !== i ? 'an entry is missing' : e.prev !== prev ? 'it does not follow the entry before it' : hashOf(e) !== e.hash ? 'its text was changed' : null;
export function check(entries) {
  let prev = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const why = fault(entries[i], i, prev);
    if (why) return { ok: false, at: i, why };
    prev = entries[i].hash;
  }
  return { ok: true, count: entries.length, head: prev };
}
class Numbers { // a growing list of plain numbers, eight bytes each
  constructor() { this.a = new Float64Array(4096); this.length = 0; }
  push(x) { if (this.length === this.a.length) { const b = new Float64Array(this.a.length * 2); b.set(this.a); this.a = b; } this.a[this.length++] = x; }
}
const short = (hash) => parseInt(hash.slice(0, 12), 16);
// The record lives on disk. Memory keeps the start of every line and a piece of its hash, so years of it fit.
export class Ledger {
  constructor(file) {
    this.file = file; this.starts = new Numbers(); this.shorts = new Numbers(); this.size = 0; this.head = GENESIS;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!fs.existsSync(file)) return;
    const rest = this.#read((e, start) => {
      const i = this.count, why = fault(e, i, this.head);
      if (why) throw new Error(`The record is broken at entry ${i}: ${why}. Refusing to write on top of it.`);
      this.#note(e, start);
    });
    if (rest) { fs.copyFileSync(file, file + '.cut'); fs.truncateSync(file, this.size); } // a write cut short by a crash: drop only that unfinished line
  }
  get count() { return this.starts.length; }
  #note(e, start) { this.starts.push(start); this.shorts.push(short(e.hash)); this.head = e.hash; }
  // Reads the file in pieces and hands over one entry at a time. Returns how many bytes are left after the last full line.
  #read(each) {
    const fd = fs.openSync(this.file, 'r'), buf = Buffer.allocUnsafe(1 << 20); let rest = Buffer.alloc(0), at = 0;
    try {
      for (let got; (got = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) {
        const part = Buffer.concat([rest, buf.subarray(0, got)]); let a = 0;
        for (let b; (b = part.indexOf(10, a)) >= 0; a = b + 1) { if (b > a) each(JSON.parse(part.toString('utf8', a, b)), at + a); this.size = Math.max(this.size, at + b + 1); }
        at += a; rest = Buffer.from(part.subarray(a));
      }
    } finally { fs.closeSync(fd); }
    return rest.length;
  }
  each(f) { if (this.count) this.#read(f); }
  slice(from, to = this.count) {
    from = Math.max(0, from); to = Math.min(this.count, to); if (from >= to) return [];
    const a = this.starts.a[from], b = to < this.count ? this.starts.a[to] : this.size, buf = Buffer.allocUnsafe(b - a), fd = fs.openSync(this.file, 'r');
    try { fs.readSync(fd, buf, 0, buf.length, a); } finally { fs.closeSync(fd); }
    return buf.toString('utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  }
  get(n) { return Number.isInteger(n) ? this.slice(n, n + 1)[0] ?? null : null; }
  find(hash) { const s = short(hash); for (let i = 0; i < this.count; i++) if (this.shorts.a[i] === s) { const e = this.get(i); if (e.hash === hash) return e; } return null; }
  add(obj) {
    const e = JSON.parse(JSON.stringify({ ...obj, n: this.count, prev: this.head })); e.hash = hashOf(e);
    const line = Buffer.from(JSON.stringify(e) + '\n'); fs.appendFileSync(this.file, line);
    const start = this.size; this.size += line.length; this.#note(e, start); return e;
  }
}
