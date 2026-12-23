// Checks the "Who had help?" recordings: locks, timing, and that nothing public follows the aid.
// Needs the answers file. Reads the test network only, sends nothing, and never prints an answer.
import { createHash } from 'node:crypto';
import { hexToString } from 'viem';
import { fee, readPublic, records } from '../web/public/check.js';
import { pub, read } from './lib-testnet.mjs';

const { rounds, lockTx } = read('../results/guess.json');
const answers = read('../.secrets/guess-answers.json');
let problems = 0;
const must = (ok, what) => {
  if (!ok) problems++;
  if (!ok) console.log('PROBLEM', what);
};
const lock = await pub.getTransaction({ hash: lockTx });
const locked = hexToString(lock.input);
const seen = { helped: {}, not: {} }; // step + position -> what an outsider sees
await Promise.all(
  rounds.map(async (r, i) => {
    const { answer, text } = answers[i];
    must(createHash('sha256').update(text).digest('hex') === r.lock && locked.includes(r.lock), `lock ${i + 1}`);
    must(text.includes(`pair ${i + 1}: student ${answer} `), `text ${i + 1}`);
    for (const step of Object.keys(r.A.txs)) {
      // Creating an order does no hidden maths, so the block position correction doesn't apply to it.
      const [a, b] = await Promise.all(['A', 'B'].map((k) => readPublic(r[k].txs[step])));
      must(BigInt(a.receipt.blockNumber) > lock.blockNumber, `recorded before the lock ${i + 1}`);
      const [ra, rb] = [records(a), records(b)];
      must(ra.length === rb.length, `${i + 1} ${step} count`);
      // Only the order number may differ: student A always orders first.
      const id = (x) =>
        String(BigInt(x.receipt.logs.find((l) => l.address.toLowerCase() === r.address)?.topics[1] ?? 0));
      ra.forEach((line, n) => {
        const [x, y] = [line.split(' '), (rb[n] ?? '').split(' ')];
        x.forEach(
          (v, m) =>
            v !== y[m] &&
            must(
              ['order', 'pay', 'refund'].includes(step) && v === id(a) && y[m] === id(b),
              `${i + 1} ${step} ${line} / ${rb[n]}`,
            ),
        );
      });
      for (const [k, x] of [
        ['A', a],
        ['B', b],
      ]) {
        const place = step === 'order' ? ` ${k}, pair ${(i % 2) + 1} in its canteen` : '';
        (seen[k === answer ? 'helped' : 'not'][step + place] ??= new Set()).add(
          fee(step === 'order' ? { ...x, first: Infinity } : x).clean,
        );
      }
    }
  }),
);
const steps = [...new Set([...Object.keys(seen.helped), ...Object.keys(seen.not)])].sort();
for (const s of steps)
  console.log(
    s.padEnd(38),
    'with aid',
    [...(seen.helped[s] ?? ['none'])].join(','),
    '| without',
    [...(seen.not[s] ?? ['none'])].join(','),
  );
console.log(
  problems ? `${problems} PROBLEMS` : 'Locks match, all lunches came after the lock, only order numbers differ.',
);
process.exit(problems ? 1 : 0);
