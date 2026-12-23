// Many small orders: student1 pays only personal money, student2 pays only aid. Do fees differ?
import { writeFileSync } from 'node:fs';
import { abi, decryptAs, pub, read, w } from './lib-testnet.mjs';
const address = read('../results/testnet-swap.json').control.address;
const get = (functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const N = 8; // $1 orders. student2 has $8 aid, so all 8 are aid only.
const nonce = {};
for (const r of ['cashierA', 'student1', 'student2'])
  nonce[r] = await pub.getTransactionCount({ address: w[r].account.address });
const send = (who, functionName, args) =>
  w[who].writeContract({ address, abi, functionName, args, nonce: nonce[who]++, gas: 1_500_000n });
const wait = (hs) =>
  Promise.all(
    hs.map(async (hash) => {
      const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
      if (r.status !== 'success') throw new Error('failed ' + hash);
      return r;
    }),
  );
const first = (await get('orderCount')) + 1n;
const who = Array.from({ length: N * 2 }, (_, i) => (i % 2 === (process.env.FLIP ? 1 : 0) ? 'student1' : 'student2'));
const hs = [];
for (const s of who) hs.push(await send('cashierA', 'createOrder', [w[s].account.address, 100n]));
await wait(hs);
const pays = [],
  r1 = [],
  r2 = [];
for (let i = 0; i < who.length; i += 2)
  pays.push(
    ...(await wait([
      await send(who[i], 'pay', [first + BigInt(i)]),
      await send(who[i + 1], 'pay', [first + BigInt(i + 1)]),
    ])),
  );
for (const out of [r1, r2])
  for (let i = 0; i < who.length; i += 4) {
    const b = [];
    for (let j = i; j < i + 4; j++) b.push(await send('cashierA', 'refund', [first + BigInt(j), 50n]));
    out.push(...(await wait(b)));
  }
const norm = (r) =>
  r.logs.map((l) => `${l.address}:${l.topics[0].slice(0, 10)}:${l.topics.length}:${l.data.length}`).join('|');
const raw = [];
for (const [k, rs] of Object.entries({ pay: pays, refund1: r1, refund2: r2 }))
  rs.forEach((r, i) =>
    raw.push({
      k,
      who: who[i],
      gas: Number(r.gasUsed),
      block: Number(r.blockNumber),
      index: r.transactionIndex,
      hash: r.transactionHash,
    }),
  );
const res = {};
for (const [k, rs] of Object.entries({ pay: pays, refund1: r1, refund2: r2 })) {
  const by = (s) =>
    rs
      .filter((_, i) => who[i] === s)
      .map((r) => Number(r.gasUsed))
      .sort((a, b) => a - b);
  res[k] = { personalOnly: by('student1'), aidOnly: by('student2'), sameRecords: new Set(rs.map(norm)).size === 1 };
}
console.log(JSON.stringify(res).replaceAll('},', '},\n'));
// How long until the cashier's screen can say "paid"?
await wait([await send('cashierA', 'createOrder', [w.student1.account.address, 100n])]);
const id = await get('orderCount');
const t = Date.now();
await wait([await send('student1', 'pay', [id])]);
const mined = Date.now() - t;
const paid = await decryptAs('cashierA', (await get('getOrder', [id]))[5], address);
const wait_ = { minedMs: mined, cashierSeesPaidMs: Date.now() - t, paid };
console.log(JSON.stringify(wait_));
writeFileSync(
  new URL(`../results/testnet-fees${process.env.FLIP ? '-flipped' : ''}.json`, import.meta.url),
  JSON.stringify(
    { at: new Date().toISOString(), address, N, flip: !!process.env.FLIP, res, wait: wait_, raw },
    null,
    2,
  ),
);
process.exit(0);
