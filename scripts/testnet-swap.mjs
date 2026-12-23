// Runs the swap test on BNB Smart Chain TESTNET (chain 97). Never prints keys.
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, parseEther, formatEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fheBscTestnet, sepolia as fheSepolia } from '@fhevm/sdk/chains';

const RPC = process.env.BSC_TESTNET_RPC ?? 'https://bsc-testnet-dataseed.bnbchain.org';
const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const keys = read('../.secrets/wallets.json');
const { abi, bytecode } = read('../results/v1-artifact.json');
const pub = createPublicClient({ chain: bscTestnet, transport: http(RPC), pollingInterval: 400 });
if ((await pub.getChainId()) !== 97) throw new Error('Not BNB testnet, stopping');
const w = Object.fromEntries(
  Object.entries(keys).map(([r, k]) => [
    r,
    createWalletClient({ account: privateKeyToAccount(k.key), chain: bscTestnet, transport: http(RPC) }),
  ]),
);
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const mined = async (hash) => {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (r.status !== 'success') throw new Error('tx failed ' + hash);
  return r;
};

// Same amount of test BNB for every wallet, so funding gives no clue.
for (const [role, c] of Object.entries(w)) {
  if (role === 'sponsor') continue;
  if ((await pub.getBalance({ address: c.account.address })) === 0n)
    await mined(await w.sponsor.sendTransaction({ to: c.account.address, value: parseEther('0.01') }));
}
log('wallets funded equally');

setFhevmRuntimeConfig({});
// Zama's public keys are checked against its contract on Sepolia (read only).
const sepoliaClient = createPublicClient({
  chain: sepolia,
  transport: http(process.env.SEPOLIA_RPC ?? 'https://ethereum-sepolia-rpc.publicnode.com'),
});
const fhe = createFhevmClient({
  publicClient: pub,
  chain: fheBscTestnet,
  options: { keyVerification: { chain: fheSepolia, client: sepoliaClient } },
});
await fhe.ready;
const full = { personal: 1000n, aid: 0n };
const mixed = { personal: 200n, aid: 800n };

async function run(name, plan) {
  const { contractAddress: address } = await mined(await w.sponsor.deployContract({ abi, bytecode }));
  log(name, 'deployed', address);
  const send = async (who, functionName, args) =>
    mined(await w[who].writeContract({ address, abi, functionName, args }));
  const get = (functionName, args = []) => pub.readContract({ address, abi, functionName, args });
  const enc = async (value, who) => {
    const r = await fhe.encryptValue({
      value: { type: 'uint64', value },
      contractAddress: address,
      userAddress: w[who].account.address,
    });
    return [r.encryptedValue, r.inputProof];
  };
  const students = Object.keys(plan);
  const e0 = Date.now();
  const inputs = await Promise.all(
    students.map(async (s) => ({ aid: await enc(plan[s].aid, 'sponsor'), personal: await enc(plan[s].personal, s) })),
  );
  log(name, 'encrypted inputs in', ((Date.now() - e0) / 1000).toFixed(1), 's');
  await send('sponsor', 'addCafe', [w.cashierA.account.address]);
  const txs = {};
  const setup = {};
  for (const [i, s] of students.entries()) {
    setup[s] = [
      (await send('sponsor', 'enroll', [w[s].account.address, ...inputs[i].aid])).gasUsed,
      (await send(s, 'addPersonal', inputs[i].personal)).gasUsed,
    ].map(String);
  }
  const payMs = {};
  for (const s of students) {
    await send('cashierA', 'createOrder', [w[s].account.address, 1000n]);
    const id = await get('orderCount');
    const p0 = Date.now();
    const pay = await send(s, 'pay', [id]);
    payMs[s] = Date.now() - p0;
    const r1 = await send('cashierA', 'refund', [id, 500n]);
    const r2 = await send('cashierA', 'refund', [id, 500n]);
    txs[s] = [pay, r1, r2].map((r) => ({
      hash: r.transactionHash,
      gas: String(r.gasUsed),
      logs: r.logs.map((l) => `${l.address}:${l.topics[0].slice(0, 10)}:${l.topics.length}:${l.data.length}`).join('|'),
    }));
    log(name, s, 'gas', txs[s].map((x) => x.gas).join(' / '), 'pay mined in', payMs[s], 'ms');
  }
  return { address, txs, setup, payMs, get, send };
}

const normal = await run('normal', { student1: full, student2: mixed });
const swapped = await run('swapped', { student1: mixed, student2: full });
const control = await run('control', { student1: full, student2: mixed });

const same = (a, b, s, k) => a.txs[s].every((x, i) => x[k] === b.txs[s][i][k]);
const verdict = {};
for (const s of ['student1', 'student2'])
  verdict[s] = {
    feesSameAfterSwap: same(normal, swapped, s, 'gas'),
    recordsSameAfterSwap: same(normal, swapped, s, 'logs'),
    controlFeesSame: same(normal, control, s, 'gas'),
    controlRecordsSame: same(normal, control, s, 'logs'),
  };
console.log(JSON.stringify(verdict, null, 1));
console.log('setup gas', JSON.stringify({ normal: normal.setup, swapped: swapped.setup, control: control.setup }));
const pick = ({ address, txs, setup, payMs }) => ({ address, txs, setup, payMs });
writeFileSync(
  new URL('../results/testnet-swap.json', import.meta.url),
  JSON.stringify(
    { at: new Date().toISOString(), verdict, normal: pick(normal), swapped: pick(swapped), control: pick(control) },
    null,
    2,
  ),
);

// Who can really decrypt? One more order, half refunded, then try each role.
await normal.send('cashierA', 'createOrder', [w.student2.account.address, 1000n]);
const id = await normal.get('orderCount');
const p0 = Date.now();
await normal.send('student2', 'pay', [id]);
const reader = async (who, handle) => {
  const kp = await fhe.generateTransportKeyPair();
  const signedPermit = await fhe.signDecryptionPermit({
    contractAddresses: [normal.address],
    startTimestamp: Math.floor(Date.now() / 1000) - 60,
    durationSeconds: 86400,
    signerAddress: w[who].account.address,
    signer: w[who],
    transportKeyPair: kp,
  });
  return (
    await fhe.decryptValue({
      encryptedValue: handle,
      contractAddress: normal.address,
      transportKeyPair: kp,
      signedPermit,
    })
  ).value;
};
let order = await normal.get('getOrder', [id]);
console.log(
  'cashier reads "paid":',
  await reader('cashierA', order[5]),
  'after',
  ((Date.now() - p0) / 1000).toFixed(1),
  's from pressing pay',
);
await normal.send('cashierA', 'refund', [id, 500n]);
order = await normal.get('getOrder', [id]);
const [personal, aid] = await normal.get('balancesOf', [w.student2.account.address]);
console.log(
  'student2 reads personal / aid:',
  String(await reader('student2', personal)),
  '/',
  String(await reader('student2', aid)),
  '(expected 200 / 300)',
);
for (const who of ['cashierA', 'sponsor', 'outsider'])
  console.log(
    who,
    'tries to read the split:',
    await reader(who, order[7]).then(
      (v) => 'LEAK ' + v,
      (e) =>
        'refused: ' +
        String(e.shortMessage ?? e.message)
          .split('\n')[0]
          .slice(0, 140),
    ),
  );
log('done. sponsor balance left', formatEther(await pub.getBalance({ address: w.sponsor.account.address })));
process.exit(0);
