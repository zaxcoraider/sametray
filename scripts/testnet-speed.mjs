// Where does the cashier's wait go? The till signs its read permit once, before any customer arrives.
import { writeFileSync } from 'node:fs';
import { abi, fhe, pub, read, w } from './lib-testnet.mjs';
const address = read('../results/testnet-swap.json').control.address;
const get = (functionName, args = []) => pub.readContract({ address, abi, functionName, args });
const send = async (who, functionName, args) => {
  const r = await pub.waitForTransactionReceipt({
    hash: await w[who].writeContract({ address, abi, functionName, args }),
    timeout: 30_000,
  });
  if (r.status !== 'success') throw new Error('failed');
  return r;
};
// Clear any stuck transaction by replacing it with an empty one.
for (const c of [w.cashierA, w.student1]) {
  const a = { address: c.account.address };
  const [latest, pending] = await Promise.all([
    pub.getTransactionCount(a),
    pub.getTransactionCount({ ...a, blockTag: 'pending' }),
  ]);
  for (let nonce = latest; nonce < pending; nonce++) {
    await pub.waitForTransactionReceipt({
      hash: await c.sendTransaction({ to: a.address, value: 0n, nonce }),
      timeout: 30_000,
    });
    console.log('cleared stuck nonce', nonce);
  }
}
const s0 = Date.now();
await fhe.ready;
const kp = await fhe.generateTransportKeyPair();
const signedPermit = await fhe.signDecryptionPermit({
  contractAddresses: [address],
  startTimestamp: Math.floor(Date.now() / 1000) - 60,
  durationSeconds: 86400,
  signerAddress: w.cashierA.account.address,
  signer: w.cashierA.account,
  transportKeyPair: kp,
});
const readPaid = async (id) =>
  (
    await fhe.decryptValue({
      encryptedValue: (await get('getOrder', [id]))[5],
      contractAddress: address,
      transportKeyPair: kp,
      signedPermit,
    })
  ).value;
const out = { setupOnceMs: Date.now() - s0, orders: [] };
let t = Date.now();
await readPaid(1n);
out.oldOrderReadMs = Date.now() - t; // already computed, so this is pure read time
for (let i = 0; i < 6; i++) {
  await send('cashierA', 'createOrder', [w.student1.account.address, 100n]);
  const id = await get('orderCount');
  t = Date.now();
  await send('student1', 'pay', [id]);
  const mined = Date.now() - t;
  const paid = await readPaid(id);
  const total = Date.now() - t;
  await send('cashierA', 'refund', [id, 100n]);
  out.orders.push({ mined, afterMined: total - mined, total, paid });
}
console.log(JSON.stringify(out, null, 1));
writeFileSync(
  new URL('../results/testnet-speed.json', import.meta.url),
  JSON.stringify({ at: new Date().toISOString(), ...out }, null, 2),
);
process.exit(0);
