// "Who had help?": counts guesses about the recorded lunches. Keeps two totals and nothing about the visitor.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { Problem } from './tables.mjs';

const PER_IP = 60; // counted guesses an hour from one internet connection, enough for a school class
const HOUR = 3_600_000;

export function openGuesses({ dir, answers }) {
  const file = new URL('guesses.json', dir);
  const totals = { guesses: 0, right: 0, ...(existsSync(file) ? JSON.parse(readFileSync(file)) : {}) };
  const recent = new Map(); // memory only: ip -> times of counted guesses
  setInterval(() => {
    for (const [ip, times] of recent) if (Date.now() - times.at(-1) > HOUR) recent.delete(ip);
  }, 60_000).unref();

  // The browser remembers which pairs it has done, so a pair counts once.
  const done = (cookie = '') => {
    const list = /(?:^|; )guessed=([\d.]{0,40})(?:;|$)/.exec(cookie)?.[1] ?? '';
    return [...new Set(list.split('.').filter(Boolean).map(Number))].filter((n) => n < answers.length);
  };
  return {
    done,
    guess({ pair, pick }, cookie, ip) {
      if (!Number.isInteger(pair) || !answers[pair] || !['A', 'B'].includes(pick)) throw new Problem('Not allowed.');
      const { answer, text } = answers[pair];
      const before = done(cookie);
      const times = (recent.get(ip) ?? []).filter((t) => Date.now() - t < HOUR);
      const counted = !before.includes(pair) && times.length < PER_IP;
      if (counted) {
        recent.set(ip, [...times, Date.now()]);
        totals.guesses++;
        if (pick === answer) totals.right++;
        const next = new URL('guesses.json.new', dir);
        writeFileSync(next, JSON.stringify(totals));
        renameSync(next, file); // so a crash can't leave a half-written file
      }
      const list = [...new Set([...before, pair])].join('.');
      return {
        answer,
        text,
        counted,
        ...totals,
        cookie: `guessed=${list}; Path=/api/guess; HttpOnly; SameSite=Strict; Max-Age=2592000`,
      };
    },
  };
}
