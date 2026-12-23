// Gives every visitor their own canteen, and keeps strangers from using up the free test money.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export class Problem extends Error {}
const setting = (name, usual) => Number(process.env[name] ?? usual);
export const LIMITS = {
  spares: setting('SPARES', 3), // fresh canteens kept ready
  perDay: setting('CANTEENS_PER_DAY', 25), // new canteens a day, for everyone together
  perIp: setting('CANTEENS_PER_IP', 5), // new canteens an hour from one internet connection
  orders: setting('ORDERS_PER_CANTEEN', 12),
  actions: setting('ACTIONS_PER_CANTEEN', 40), // transactions in one canteen
  waiting: 2, // transactions one canteen can have in line at once
  requests: 400, // requests per 10 seconds from one internet connection
};
const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);

export function openTables({ dir, version, make, canAfford, ready }) {
  mkdirSync(dir, { recursive: true });
  const file = new URL('tables.json', dir);
  const saved = existsSync(file) ? JSON.parse(readFileSync(file)) : {};
  const state = { spares: [], taken: {}, stock: { left: 0 }, day: today(), made: 0, ...saved };
  // Canteens made with an older contract no longer work with this app.
  if (state.version !== version) Object.assign(state, { version, spares: [], taken: {} });
  const save = () => {
    const next = new URL('tables.json.new', dir);
    writeFileSync(next, JSON.stringify(state));
    renameSync(next, file); // so a crash can't leave a half-written file
  };

  let making = false;
  async function restock() {
    if (making) return;
    making = true;
    try {
      while (state.spares.length < LIMITS.spares) {
        if (state.day !== today()) Object.assign(state, { day: today(), made: 0 });
        if (state.made >= LIMITS.perDay) return console.log('Daily canteen limit reached.');
        if (!(await canAfford())) return console.log('Test BNB is low. No new canteens until it is topped up.');
        state.made++; // counted first, so repeated failures can't drain the wallet
        save();
        const table = {
          ...(await make(state.stock)),
          orders: 0,
          actions: 0,
          splits: {},
          rounds: [],
          guest: null, // the visitor's own wallet, if they join with one
          used: Date.now(),
        };
        state.spares.push(table);
        save();
        ready(table);
        console.log('Canteen ready', table.address, `(${state.spares.length} spare)`);
      }
    } catch (e) {
      console.error('Making a canteen failed:', String(e.shortMessage ?? e.message).slice(0, 200));
    } finally {
      making = false;
    }
  }

  const visits = new Map(); // memory only: addresses of visitors are never written to disk
  const visit = (ip) => {
    if (!visits.has(ip)) visits.set(ip, { claims: [], since: 0, count: 0 });
    return visits.get(ip);
  };
  setInterval(() => {
    const now = Date.now();
    for (const [ip, v] of visits)
      if (now - v.since > 60_000 && !v.claims.some((t) => now - t < 3_600_000)) visits.delete(ip);
    for (const [id, t] of Object.entries(state.taken)) if (now - t.used > DAY) delete state.taken[id];
    restock();
  }, 60_000).unref();

  state.spares.forEach(ready);
  Object.values(state.taken).forEach(ready);
  restock();

  return {
    save,
    slowDown(ip) {
      const v = visit(ip);
      if (Date.now() - v.since > 10_000) Object.assign(v, { since: Date.now(), count: 0 });
      if (++v.count > LIMITS.requests) throw new Problem('Too many requests. Wait a few seconds.');
    },
    /** The visitor's canteen, or the next fresh one to look at before they do anything. */
    look(id) {
      const mine = Object.hasOwn(state.taken, id) && state.taken[id];
      if (mine) mine.used = Date.now();
      const table = mine || state.spares[0];
      if (!table)
        throw new Problem(
          making
            ? 'A fresh canteen is being set up. This takes about 30 seconds.'
            : 'All the demo canteens are used up for now. The Proof page still works.',
        );
      return table;
    },
    isMine: (id) => Object.hasOwn(state.taken, id),
    /** Hands the next fresh canteen to this visitor. */
    claim(ip) {
      const v = visit(ip);
      v.claims = v.claims.filter((t) => Date.now() - t < 3_600_000);
      if (v.claims.length >= LIMITS.perIp)
        throw new Problem('Your internet connection has opened several canteens already. Try again in an hour.');
      const table = this.look('');
      state.spares.shift();
      v.claims.push(Date.now());
      const id = randomBytes(24).toString('base64url');
      table.used = Date.now();
      state.taken[id] = table;
      save();
      restock();
      return { id, table };
    },
  };
}
