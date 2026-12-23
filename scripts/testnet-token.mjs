// Swap test with the official cUSDCMock token on BNB TESTNET, including the students' deposits.
import { writeFileSync } from 'node:fs';
import { parseAbi } from 'viem';
import { compare } from '../web/public/check.js';
import { decryptAs, fhe, pub, read, w } from './lib-testnet.mjs';
const { abi, bytecode } = read('../artifacts/contracts/SameTray.sol/SameTray.json');
const C = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const U = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
const erc = parseAbi(['function mint(address,uint256)', 'function approve(address,uint256) returns (bool)']);
const tok = parseAbi([
  'function wrap(address,uint256)',
  'function confidentialTransferAndCall(address,bytes32,bytes,bytes) returns (bytes32)',
  'function confidentialBalanceOf(address) view returns (bytes32)',
]);
const $ = (n) => BigInt(Math.round(n * 1e6));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const send = async (who, address, abi_, functionName, args) => {
  const r = await pub.waitForTransactionReceipt({
    hash: await w[who].writeContract({ address, abi: abi_, functionName, args }),
    timeout: 45_000,
  });
  if (r.status !== 'success') throw new Error(`${functionName} failed ${r.transactionHash}`);
  return r;
};
const addr = (r) => w[r].account.address;
await fhe.ready;
// Public step: every student turns the SAME $40 into hidden money.
await Promise.all(
  [
    ['sponsor', 200],
    ['student1', 40],
    ['student2', 40],
  ].map(async ([r, n]) => {
    await send(r, U, erc, 'mint', [addr(r), $(n)]);
    await send(r, U, erc, 'approve', [C, $(n)]);
    await send(r, C, tok, 'wrap', [addr(r), $(n)]);
  }),
);
log('students each wrapped the same $40');
const enc = async (value, who, contractAddress) => {
  const r = await fhe.encryptValue({ value: { type: 'uint64', value }, contractAddress, userAddress: addr(who) });
  return [r.encryptedValue, r.inputProof];
};
// Aid arrives in two parts: some when the student joins, the rest later with everyone else's.
// Each student also sets a secret limit on aid per order. "No limit" is a very large number.
const NO_LIMIT = 2n ** 64n - 1n;
const full = { personal: 10, aid: 0, later: 0, limit: $(3) },
  mixed = { personal: 2, aid: 5, later: 3, limit: NO_LIMIT };
const cafeWallet = async () =>
  decryptAs(
    'cashierA',
    await pub.readContract({ address: C, abi: tok, functionName: 'confidentialBalanceOf', args: [addr('cashierA')] }),
    C,
  );
const cafeBefore = await cafeWallet();
async function run(name, plan) {
  const dep = await pub.waitForTransactionReceipt({
    hash: await w.sponsor.deployContract({ abi, bytecode, args: [C, 5n] }),
    timeout: 45_000,
  });
  const address = dep.contractAddress;
  log(name, 'deployed', address);
  const S = ['student1', 'student2'];
  const [pool, gifts, aids, pers, limits] = await Promise.all([
    enc($(50), 'sponsor', C),
    fhe.encryptValues({
      values: S.map((s) => ({ type: 'uint64', value: $(plan[s].later) })),
      contractAddress: address,
      userAddress: addr('sponsor'),
    }),
    Promise.all(S.map((s) => enc($(plan[s].aid), 'sponsor', address))),
    Promise.all(S.map((s) => enc($(plan[s].personal), s, C))),
    Promise.all(S.map((s) => enc(plan[s].limit, s, address))),
  ]);
  await send('sponsor', address, abi, 'addCafe', [addr('cashierA')]);
  await send('sponsor', C, tok, 'confidentialTransferAndCall', [address, ...pool, '0x']);
  const txs = { both: {}, student1: {}, student2: {} };
  for (const [i, s] of S.entries()) {
    txs[s].enroll = await send('sponsor', address, abi, 'enroll', [addr(s), ...aids[i]]);
    txs[s].deposit = await send(s, C, tok, 'confidentialTransferAndCall', [address, ...pers[i], '0x']);
    txs[s].setAidLimit = await send(s, address, abi, 'setAidLimit', limits[i]);
  }
  txs.both.grantAid = await send('sponsor', address, abi, 'grantAid', [
    S.map(addr),
    gifts.encryptedValues,
    gifts.inputProof,
  ]);
  for (const [i, s] of S.entries()) {
    const id = BigInt(i + 1);
    await send('cashierA', address, abi, 'createOrder', [addr(s), $(10)]);
    txs[s].pay = await send(s, address, abi, 'pay', [id]);
    txs[s].refund = await send('cashierA', address, abi, 'refund', [id, $(5)]);
  }
  await new Promise((r) => setTimeout(r, 6000)); // let the 5 second refund window end
  for (const [i, s] of S.entries()) txs[s].settle = await send('cashierA', address, abi, 'settle', [BigInt(i + 1)]);
  for (const who of Object.values(txs)) for (const k of Object.keys(who)) who[k] = who[k].transactionHash;
  log(name, 'finished');
  return { address, txs };
}
const normal = await run('normal', { student1: full, student2: mixed });
const swapped = await run('swapped', { student1: mixed, student2: full });
const control = await run('control', { student1: full, student2: mixed });
const steps = Object.entries(normal.txs).flatMap(([s, t]) => Object.keys(t).map((k) => [s, k]));
const table = await Promise.all(
  steps.map(async ([s, k]) => {
    const [x, c] = await Promise.all([swapped, control].map((r) => compare(normal.txs[s][k], r.txs[s][k])));
    return {
      s,
      k,
      records: x.count,
      differ: x.differ.length,
      controlDiffer: c.differ.length,
      charged: [...x.fees, c.fees[1]].map((f) => f.charged).join(' / '),
      clean: [...x.fees, c.fees[1]].map((f) => f.clean).join(' / '),
    };
  }),
);
console.table(table);
const at = (r, f, a) => pub.readContract({ address: r.address, abi, functionName: f, args: a });
const [[p1, a1], [p2, a2]] = await Promise.all(
  ['student1', 'student2'].map((s) => at(normal, 'balancesOf', [addr(s)])),
);
const vals = await Promise.all([
  decryptAs('student1', p1, normal.address),
  decryptAs('student1', a1, normal.address),
  decryptAs('student2', p2, normal.address),
  decryptAs('student2', a2, normal.address),
  cafeWallet().then((v) => v - cafeBefore),
]);
const money = Object.fromEntries(
  ['s1 personal (5)', 's1 aid (0)', 's2 personal (2)', 's2 aid (3)', 'cafe wallet (+30 this run)'].map((k, i) => [
    k,
    Number(vals[i]) / 1e6,
  ]),
);
console.log('after $5 refund, in dollars:', JSON.stringify(money));
writeFileSync(
  new URL('../results/testnet-token.json', import.meta.url),
  JSON.stringify({ at: new Date().toISOString(), table, money, normal, swapped, control }, null, 2),
);
log('done');
process.exit(0);
