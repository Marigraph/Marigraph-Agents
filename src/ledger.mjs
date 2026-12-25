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
export class Ledger {
  constructor(file) {
    this.file = file; this.entries = [];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      // Read in pieces: a long record must not be held in memory twice while the server starts.
      const fd = fs.openSync(file, 'r'), buf = Buffer.allocUnsafe(1 << 20); let rest = Buffer.alloc(0), whole = 0, prev = GENESIS;
      try {
        for (let got; (got = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) {
          const part = Buffer.concat([rest, buf.subarray(0, got)]), end = part.lastIndexOf(10) + 1;
          rest = part.subarray(end); whole += end;
          for (const line of part.toString('utf8', 0, end).split('\n')) {
            if (!line) continue;
            const e = JSON.parse(line), i = this.entries.length, why = fault(e, i, prev);
            if (why) throw new Error(`The record is broken at entry ${i}: ${why}. Refusing to write on top of it.`);
            prev = e.hash; this.entries.push(e);
          }
        }
      } finally { fs.closeSync(fd); }
      if (rest.length) { fs.copyFileSync(file, file + '.cut'); fs.truncateSync(file, whole); } // a write cut short by a crash: drop only that unfinished line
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
