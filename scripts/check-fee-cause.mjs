// Is the 4-gas difference fully explained by "an earlier Zama transaction in the same block"?
import { pub, read } from './lib-testnet.mjs';
const EXECUTOR = '0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08';
const { raw } = read('../results/testnet-fees-flipped.json');
const top = {};
for (const r of raw) top[r.k] = Math.max(top[r.k] ?? 0, r.gas);
const blocks = [...new Set(raw.map((r) => r.block))];
const firstIdx = Object.fromEntries(
  await Promise.all(
    blocks.map(async (b) => {
      const logs = await pub.getLogs({ address: EXECUTOR, fromBlock: BigInt(b), toBlock: BigInt(b) });
      return [b, Math.min(...logs.map((l) => l.transactionIndex))];
    }),
  ),
);
const table = { 'first in block': {}, 'after another Zama tx': {} };
for (const r of raw) {
  const t = table[r.index === firstIdx[r.block] ? 'first in block' : 'after another Zama tx'];
  const k = `${top[r.k] - r.gas} lower`;
  t[k] = (t[k] ?? 0) + 1;
}
console.log(JSON.stringify(table, null, 1));
process.exit(0);
