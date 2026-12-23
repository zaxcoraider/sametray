// Records the lunches for the "Who had help?" page on BNB TESTNET. Each pair is one student with meal aid
// and one without. A coin flip picks who, and the answers are locked publicly BEFORE any lunch happens.
// Public part: results/guess.json. Answers: .secrets/guess-answers.json, never upload it.
// Uses only test wallets that the live app doesn't touch.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { parseAbi, stringToHex } from 'viem';
import { decryptAs, fhe, pub, read, w } from './lib-testnet.mjs';

const { abi, bytecode } = read('../artifacts/contracts/SameTray.sol/SameTray.json');
const HIDDEN = '0xbD875FBC6048461f703691793049Da082CeF9e78'; // cUSDCMock
const PLAIN = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC'; // USDCMock
const token = parseAbi([
  'function mint(address,uint256)',
  'function approve(address,uint256) returns (bool)',
  'function wrap(address,uint256)',
  'function confidentialTransferAndCall(address,bytes32,bytes,bytes) returns (bytes32)',
]);
const SPONSOR = 'outsider';
const CAFE = 'cashierB';
const PAIRS = [
  ['student3', 'student4'],
  ['student5', 'student6'],
];
// Price and refund are the same for both students in a pair. Two pairs share a canteen.
const LUNCHES = [
  [10, 7],
  [9, 6],
  [12, 8],
  [10, 5],
  [11, 9],
  [9.5, 7.5],
];
const AID = 8;
const secretFile = new URL('../.secrets/guess-answers.json', import.meta.url);
const publicFile = new URL('../results/guess.json', import.meta.url);
if (existsSync(secretFile)) throw new Error('Answers exist already. Move the old file away first.');

const $ = (n) => BigInt(Math.round(n * 1e6));
const addr = (r) => w[r].account.address;
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s]`, ...a);
const queue = {}; // one transaction at a time per wallet
const run = (role, job) => (queue[role] = (queue[role] ?? Promise.resolve()).catch(() => {}).then(job));
const done = async (hash) => {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (r.status !== 'success') throw new Error('Failed ' + hash);
  return r;
};
const send = (who, address, functionName, args, a = abi) =>
  run(who, async () => done(await w[who].writeContract({ address, abi: a, functionName, args })));
const hide = async (value, who, contractAddress) => {
  const r = await fhe.encryptValue({ value: { type: 'uint64', value }, contractAddress, userAddress: addr(who) });
  return [r.encryptedValue, r.inputProof];
};

// 1. Flip the coins and lock the answers on the public network.
const rounds = LUNCHES.map(([price, refund], i) => {
  const answer = randomInt(2) ? 'A' : 'B';
  const text = `SameTray pair ${i + 1}: student ${answer} had meal aid. ${randomBytes(16).toString('hex')}`;
  return { price, refund, answer, text, lock: createHash('sha256').update(text).digest('hex') };
});
writeFileSync(secretFile, JSON.stringify(rounds.map(({ answer, text }) => ({ answer, text }))), { mode: 0o600 });
const data = stringToHex('SameTray locked answers: ' + rounds.map((r) => r.lock).join(' '));
const lockTx = (await run(SPONSOR, async () => done(await w[SPONSOR].sendTransaction({ to: addr(SPONSOR), data }))))
  .transactionHash;
log('answers locked', lockTx);

// 2. Every student publicly turns the same amount into hidden money.
await fhe.ready;
await Promise.all(
  [[SPONSOR, 100], ...PAIRS.flat().map((s) => [s, 60])].map(async ([r, n]) => {
    await send(r, PLAIN, 'mint', [addr(r), $(n)], token);
    await send(r, PLAIN, 'approve', [HIDDEN, $(n)], token);
    await send(r, HIDDEN, 'wrap', [addr(r), $(n)], token);
  }),
);
log('money hidden');

// 3. The lunches. Student A always goes first, whoever has aid.
async function canteen(n) {
  const { contractAddress: address } = await run(SPONSOR, async () =>
    done(await w[SPONSOR].deployContract({ abi, bytecode, args: [HIDDEN, 120n] })),
  );
  await send(SPONSOR, address, 'addCafe', [addr(CAFE)]);
  const pool = await hide($(30), SPONSOR, HIDDEN);
  await send(SPONSOR, HIDDEN, 'confidentialTransferAndCall', [address, ...pool, '0x'], token);
  let orders = 0;
  for (const [i, pair] of PAIRS.entries()) {
    const round = rounds[n * PAIRS.length + i];
    const people = pair.map((role, j) => ({ role, key: 'AB'[j], helped: 'AB'[j] === round.answer, txs: {} }));
    for (const p of people) {
      p.aid = p.helped ? AID : 0;
      p.own = p.helped ? 20 - AID : 20; // the same $20 in total
      const [aid, own] = [await hide($(p.aid), SPONSOR, address), await hide($(p.own), p.role, HIDDEN)];
      p.txs.enroll = await send(SPONSOR, address, 'enroll', [addr(p.role), ...aid]);
      p.txs.deposit = await send(p.role, HIDDEN, 'confidentialTransferAndCall', [address, ...own, '0x'], token);
    }
    for (const p of people) {
      p.id = BigInt(++orders);
      p.txs.order = await send(CAFE, address, 'createOrder', [addr(p.role), $(round.price)]);
      p.txs.pay = await send(p.role, address, 'pay', [p.id]);
      p.txs.refund = await send(CAFE, address, 'refund', [p.id, $(round.refund)]);
      for (const k in p.txs) p.txs[k] = p.txs[k].transactionHash;
    }
    Object.assign(round, { address, people });
    log('pair', n * PAIRS.length + i + 1, 'recorded');
  }
}
await Promise.all([0, 1, 2].map(canteen));

// 4. Check that every answer is true. scripts/check-guess.mjs then checks what the public can see.
let bad = 0;
await Promise.all(
  rounds.map(async (r, i) => {
    for (const p of r.people) {
      const b = await pub.readContract({
        address: r.address,
        abi,
        functionName: 'balancesOf',
        args: [addr(p.role)],
      });
      const [own, aid] = await Promise.all(b.map((h) => decryptAs(p.role, h, r.address)));
      const fromAid = Math.min(p.aid, r.price);
      const backOwn = Math.min(r.refund, r.price - fromAid);
      if (own !== $(p.own - (r.price - fromAid) + backOwn) || aid !== $(p.aid - fromAid + r.refund - backOwn)) {
        bad++;
        console.log('WRONG BALANCES in pair', i + 1);
      }
    }
  }),
);
log(bad ? `${bad} PROBLEMS` : 'all balances right');
writeFileSync(
  publicFile,
  JSON.stringify(
    {
      at: new Date().toISOString(),
      lockTx,
      rounds: rounds.map(({ price, refund, lock, address, people }) => ({
        price,
        refund,
        lock,
        address,
        ...Object.fromEntries(people.map((p) => [p.key, { address: addr(p.role), txs: p.txs }])),
      })),
    },
    null,
    2,
  ),
);
process.exit(bad ? 1 : 0);
