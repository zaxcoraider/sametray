// The same lunches through three tills. Runs on this computer only: no wallet, test money or network.
// Usage: npm run compare
//
// Each pair is two students with the same price and the same refund. A coin flip decides which one has aid.
// 1. "Tells staff": the till shows staff who gets aid, so the refund can follow the aid rule. A simple model.
// 2. "Quiet, cash back": the till hides who gets aid, so every refund is paid as cash. A simple model.
// 3. SameTray: the real contract, on a local chain with Zama's test version of the encryption.
// Network fees are not compared here, because the local chain's fees can't be trusted. The proof page does that.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

import { network } from 'hardhat';
import { type Hash, padHex, toHex } from 'viem';

// @ts-expect-error This file is plain JavaScript, shared with the proof page, and has no types.
import { records } from '../web/public/check.js';

const PAIRS = Number(process.env.PAIRS ?? 100);
const SEED = Number(process.env.SEED ?? 20261224);
const CENT = 10_000n;

// Repeatable random numbers (mulberry32), so anyone gets the same lunches.
let state = SEED;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const between = (from: number, to: number) => BigInt(from + Math.floor(random() * (to - from + 1)));
const min = (...v: bigint[]) => v.reduce((a, b) => (a < b ? a : b));

const { fhevm, viem } = await network.create();
const [sponsor, cafe, s1, s2] = await viem.getWalletClients();
const pub = await viem.getPublicClient();
type W = typeof sponsor;

interface Student {
  w: W;
  own: bigint;
  aid: bigint;
  limit: bigint;
}

/** What should happen, worked out in plain numbers without the contract. */
function expected(s: Student, price: bigint, refund: bigint) {
  const fromAid = min(s.aid, price, s.limit);
  const backOwn = min(refund, price - fromAid);
  return { fromAid, fromOwn: price - fromAid, backOwn, backAid: refund - backOwn };
}

/** One pair through the real contract. Returns everything the cashier or the public can see, for each student. */
async function sameTray(students: Student[], price: bigint, refund: bigint) {
  const token = await viem.deployContract('TestToken');
  const c = await viem.deployContract('SameTray', [token.address, 0n]);
  const hide = (value: bigint, w: W, contractAddress = c.address) =>
    fhevm.helpers.encryptUint64({ value, contractAddress, userAddress: w.account.address });
  const open = (euint64: Hash, w: W) =>
    fhevm.helpers.decryptUint64({ euint64, contractAddress: c.address, userAddress: w.account.address });
  const deposit = async (w: W, value: bigint) => {
    await token.write.faucet([w.account.address, 10_000n * CENT]);
    const e = await hide(value, w, token.address);
    await token.write.confidentialTransferAndCall([c.address, e.externalEuint64, e.inputProof, '0x'], {
      account: w.account,
    });
  };
  await c.write.addCafe([cafe.account.address]);
  await deposit(sponsor, 10_000n * CENT);
  for (const s of students) {
    const a = await hide(s.aid, sponsor);
    await c.write.enroll([s.w.account.address, a.externalEuint64, a.inputProof]);
    await deposit(s.w, s.own);
    const l = await hide(s.limit, s.w);
    await c.write.setAidLimit([l.externalEuint64, l.inputProof], { account: s.w.account });
  }

  const publicRecord = async (hash: Hash, id: bigint) => {
    const [tx, receipt] = await Promise.all([pub.getTransaction({ hash }), pub.getTransactionReceipt({ hash })]);
    // The order number shows who ordered first, not who has aid, so it is blanked.
    const logs = receipt.logs.map((l) =>
      l.address.toLowerCase() === c.address.toLowerCase() && l.topics[1] === padHex(toHex(id), { size: 32 })
        ? { ...l, topics: [l.topics[0], padHex('0x0', { size: 32 }), ...l.topics.slice(2)] }
        : l,
    );
    return records({ tx, receipt: { ...receipt, logs } });
  };

  const views = [];
  let refused = 0;
  let wrong = 0n;
  for (const s of students) {
    await c.write.createOrder([s.w.account.address, price], { account: cafe.account });
    const id = await c.read.orderCount();
    const paid = await c.write.pay([id], { account: s.w.account });
    const first = await c.read.getOrder([id]);
    const back = await c.write.refund([id, refund], { account: cafe.account });
    const o = await c.read.getOrder([id]);
    const balances = await c.read.balancesOf([s.w.account.address]);

    // The cashier tries to open the split before and after the refund, and the student's balances.
    for (const handle of [first[7], first[8], o[7], o[8], ...balances]) {
      await assert.rejects(open(handle, cafe), /not authorized to decrypt/);
      refused++;
    }
    views.push({
      price: o[2],
      refunded: o[3],
      paid: await fhevm.helpers.decryptBool({
        ebool: o[6],
        contractAddress: c.address,
        userAddress: cafe.account.address,
      }),
      records: [await publicRecord(paid, id), await publicRecord(back, id)],
    });

    // The student opens their own numbers, compared with the plain calculation.
    const want = expected(s, price, refund);
    const split = [await open(first[7], s.w), await open(first[8], s.w)];
    assert.deepEqual(split, [want.fromOwn, want.fromAid]);
    const [own, aid] = [await open(balances[0], s.w), await open(balances[1], s.w)];
    assert.equal(own + aid, s.own + s.aid - price + refund); // no money appears or disappears
    const aidOff = aid - (s.aid - want.fromAid + want.backAid);
    wrong += aidOff < 0n ? -aidOff : aidOff;
  }
  return { views, refused, wrong };
}

const text = (v: unknown) => JSON.stringify(v, (_, x: unknown) => (typeof x === 'bigint' ? x.toString() : x));
const differ = ([a, b]: unknown[]) => text(a) !== text(b);

const told = { tellsStaff: 0, quietCash: 0, sameTray: 0 };
const wrong = { tellsStaff: 0n, quietCash: 0n, sameTray: 0n };
let aidRefunds = 0;
let refused = 0;
const began = Date.now();
for (let i = 0; i < PAIRS; i++) {
  const price = between(80, 300) * 5n * CENT; // $4 to $15
  const refund = between(10, Number(price / (5n * CENT))) * 5n * CENT; // $0.50 up to the whole price
  const helped = random() < 0.5 ? 0 : 1;
  const wallets = random() < 0.5 ? [s1, s2] : [s2, s1];
  const students = wallets.map((w, k) => ({
    w,
    own: price + between(0, 400) * 5n * CENT,
    aid: k === helped ? between(20, 240) * 5n * CENT : 0n, // $1 to $12
    limit: between(20, 240) * 5n * CENT,
  }));
  const want = students.map((s) => expected(s, price, refund));

  // Till 1: staff see who has aid, and send each part to the right place.
  if (differ(students.map((s) => ({ price, refund, aid: s.aid > 0n })))) told.tellsStaff++;
  // Till 2: staff see nothing, so all of it goes out as cash, the aid part included.
  if (differ(students.map(() => ({ price, refund })))) told.quietCash++;
  for (const x of want) wrong.quietCash += x.backAid;
  if (want[helped].backAid > 0n) aidRefunds++;
  // Till 3: the real contract.
  const r = await sameTray(students, price, refund);
  if (differ(r.views)) told.sameTray++;
  wrong.sameTray += r.wrong;
  refused += r.refused;
}

const usd = (v: bigint) => Number(v / CENT) / 100;
const result = {
  what: 'Local simulation. The first two tills are simple models. SameTray is the real contract on a local chain.',
  seed: SEED,
  pairs: PAIRS,
  lunches: PAIRS * 2,
  refundsThatIncludedAid: aidRefunds,
  toldApart: told,
  aidSentToTheWrongPlace: {
    tellsStaff: usd(wrong.tellsStaff),
    quietCash: usd(wrong.quietCash),
    sameTray: usd(wrong.sameTray),
  },
  cashierAttemptsToOpenPrivateNumbers: { tried: PAIRS * 12, refused },
};
console.log(`${((Date.now() - began) / 1000).toFixed(0)} s`);
console.log(JSON.stringify(result, null, 2));
if (process.env.SAVE) {
  writeFileSync(new URL('../results/tills.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
}
