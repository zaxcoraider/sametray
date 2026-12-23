// Read only: who can decrypt an order that was paid with $2 personal + $8 aid?
import { abi, decryptAs, pub, read, w } from './lib-testnet.mjs';
const { normal } = read('../results/testnet-swap.json');
const address = normal.address;
const n = await pub.readContract({ address, abi, functionName: 'orderCount' });
const o = await pub.readContract({ address, abi, functionName: 'getOrder', args: [n] });
const [p, a] = await pub.readContract({ address, abi, functionName: 'balancesOf', args: [o[1]] });
console.log('order', String(n), 'student is student2:', o[1] === w.student2.account.address, 'refunded', String(o[3]));
const items = { paid: o[5], personalLeft: o[6], aidLeft: o[7], personalBalance: p, aidBalance: a };
const roles = ['student2', 'cashierA', 'sponsor', 'outsider'];
const rows = await Promise.all(
  roles.flatMap((r) =>
    Object.entries(items).map(async ([k, h]) => [
      r,
      k,
      await decryptAs(r, h, address).then(
        (v) => 'READ ' + v,
        (e) =>
          'refused (' +
          String(e.shortMessage ?? e.message)
            .split('\n')[0]
            .slice(0, 90) +
          ')',
      ),
    ]),
  ),
);
for (const r of rows) console.log(r[0].padEnd(9), r[1].padEnd(16), r[2]);
process.exit(0);
