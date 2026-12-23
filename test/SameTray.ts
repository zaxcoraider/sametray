import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { parseAbi } from 'viem';

void describe('SameTray', async function () {
  const { fhevm, viem, provider } = await network.create();
  const [sponsor, cafeA, cafeB, s1, s2, outsider] = await viem.getWalletClients();
  const pub = await viem.getPublicClient();
  type W = typeof sponsor;

  async function setup(students: { w: W; personal: bigint; aid: bigint }[], pool = 100000n, window = 0n) {
    const token = await viem.deployContract('TestToken');
    const c = await viem.deployContract('SameTray', [token.address, window]);
    const enc = (value: bigint, w: W, contractAddress = c.address) =>
      fhevm.helpers.encryptUint64({ value, contractAddress, userAddress: w.account.address });
    const deposit = async (w: W, value: bigint) => {
      const e = await enc(value, w, token.address);
      await token.write.confidentialTransferAndCall([c.address, e.externalEuint64, e.inputProof, '0x'], {
        account: w.account,
      });
    };
    await c.write.addCafe([cafeA.account.address]);
    await c.write.addCafe([cafeB.account.address]);
    await token.write.faucet([sponsor.account.address, 1000000n]);
    await deposit(sponsor, pool);
    for (const { w, personal, aid } of students) {
      const a = await enc(aid, sponsor);
      await c.write.enroll([w.account.address, a.externalEuint64, a.inputProof]);
      // Everyone starts with the same public amount, then deposits a hidden part of it.
      await token.write.faucet([w.account.address, 2000n]);
      await deposit(w, personal);
    }
    const dec = (euint64: `0x${string}`, w: W) =>
      fhevm.helpers.decryptUint64({ euint64, contractAddress: c.address, userAddress: w.account.address });
    const balances = async (w: W) => {
      const [p, a] = await c.read.balancesOf([w.account.address]);
      return [await dec(p, w), await dec(a, w)];
    };
    const buy = async (w: W, price: bigint) => {
      await c.write.createOrder([w.account.address, price], { account: cafeA.account });
      const id = await c.read.orderCount();
      const hash = await c.write.pay([id], { account: w.account });
      return { id, hash };
    };
    const limitAid = async (w: W, value: bigint) => {
      const e = await enc(value, w);
      await c.write.setAidLimit([e.externalEuint64, e.inputProof], { account: w.account });
    };
    const refund = (id: bigint, amount: bigint, w: W = cafeA) => c.write.refund([id, amount], { account: w.account });
    const wallet = async (w: W) =>
      fhevm.helpers.decryptUint64({
        euint64: await token.read.confidentialBalanceOf([w.account.address]),
        contractAddress: token.address,
        userAddress: w.account.address,
      });
    return { c, token, enc, deposit, dec, balances, buy, limitAid, refund, wallet };
  }

  void it('sends both $5 refunds to the right places and rejects one more cent', async function () {
    const t = await setup([
      { w: s1, personal: 1000n, aid: 0n },
      { w: s2, personal: 200n, aid: 800n },
    ]);
    const a = await t.buy(s1, 1000n);
    const b = await t.buy(s2, 1000n);
    assert.deepEqual(await t.balances(s1), [0n, 0n]);
    assert.deepEqual(await t.balances(s2), [0n, 0n]);
    await t.refund(a.id, 500n);
    await t.refund(b.id, 500n);
    assert.deepEqual(await t.balances(s1), [500n, 0n]);
    assert.deepEqual(await t.balances(s2), [200n, 300n]);
    await t.refund(a.id, 500n);
    await t.refund(b.id, 500n);
    assert.deepEqual(await t.balances(s1), [1000n, 0n]);
    assert.deepEqual(await t.balances(s2), [200n, 800n]);
    await assert.rejects(t.refund(a.id, 1n), /BadAmount/);
    await assert.rejects(t.refund(b.id, 1n), /BadAmount/);
  });

  void it('never turns an aid-only purchase into personal money', async function () {
    const t = await setup([{ w: s1, personal: 0n, aid: 1000n }]);
    const o = await t.buy(s1, 1000n);
    for (let i = 0; i < 4; i++) await t.refund(o.id, 250n);
    assert.deepEqual(await t.balances(s1), [0n, 1000n]);
  });

  void it('moves nothing if the student cannot afford it, and refunds nothing', async function () {
    const t = await setup([{ w: s1, personal: 100n, aid: 300n }]);
    const o = await t.buy(s1, 1000n);
    assert.deepEqual(await t.balances(s1), [100n, 300n]);
    await t.refund(o.id, 1000n);
    assert.deepEqual(await t.balances(s1), [100n, 300n]);
  });

  void it('lets a student secretly limit aid per order, so the sponsor cannot work out the split', async function () {
    const t = await setup([{ w: s1, personal: 1500n, aid: 800n }]);
    await t.limitAid(s1, 300n);
    const { id } = await t.buy(s1, 1000n);
    assert.deepEqual(await t.balances(s1), [800n, 500n]);
    // A refund still follows what was really spent: $7 own first, then the $3 of aid.
    await t.refund(id, 800n);
    assert.deepEqual(await t.balances(s1), [1500n, 600n]);

    await t.limitAid(s1, 0n); // no aid at all
    await t.buy(s1, 100n);
    assert.deepEqual(await t.balances(s1), [1400n, 600n]);
    await t.limitAid(s1, 2n ** 64n - 1n); // no limit
    await t.buy(s1, 700n);
    assert.deepEqual(await t.balances(s1), [1300n, 0n]);

    const limit = await t.c.read.aidLimitOf([s1.account.address]);
    assert.equal(await t.dec(limit, s1), 2n ** 64n - 1n);
    for (const w of [sponsor, cafeA, outsider]) await assert.rejects(t.dec(limit, w));
    await assert.rejects(t.limitAid(outsider, 1n), /NotEnrolled/);
  });

  void it('takes nothing when the limit leaves too much for personal money', async function () {
    const t = await setup([{ w: s1, personal: 100n, aid: 1000n }]);
    await t.limitAid(s1, 200n);
    await t.buy(s1, 1000n);
    assert.deepEqual(await t.balances(s1), [100n, 1000n]);
  });

  void it('stops other cafes and outsiders from acting on an order', async function () {
    const t = await setup([{ w: s1, personal: 1000n, aid: 0n }]);
    const o = await t.buy(s1, 1000n);
    await assert.rejects(t.refund(o.id, 100n, cafeB), /NotOrderCafe/);
    await assert.rejects(t.refund(o.id, 100n, outsider), /NotOrderCafe/);
    await assert.rejects(t.c.write.pay([o.id], { account: s1.account }), /AlreadySubmitted/);
  });

  void it('does not let the cashier, sponsor or an outsider decrypt the split or balances', async function () {
    const t = await setup([{ w: s1, personal: 200n, aid: 800n }]);
    const o = await t.buy(s1, 1000n);
    await t.refund(o.id, 500n);
    const order = await t.c.read.getOrder([o.id]);
    const [p, a] = await t.c.read.balancesOf([s1.account.address]);
    // Control: the student can read all four values.
    assert.deepEqual(await Promise.all([order[7], order[8], p, a].map((h) => t.dec(h, s1))), [0n, 500n, 200n, 300n]);
    for (const who of [cafeA, cafeB, sponsor, outsider])
      for (const handle of [order[7], order[8], p, a]) await assert.rejects(t.dec(handle, who));
  });

  void it('pays the cafe what is left, once, after the window, and blocks later refunds', async function () {
    const t = await setup([{ w: s1, personal: 200n, aid: 800n }]);
    const o = await t.buy(s1, 1000n);
    await t.refund(o.id, 500n);
    await assert.rejects(t.c.write.settle([o.id], { account: cafeB.account }), /NotOrderCafe/);
    await t.c.write.settle([o.id], { account: cafeA.account });
    assert.equal(await t.wallet(cafeA), 500n);
    await assert.rejects(t.c.write.settle([o.id], { account: cafeA.account }), /AlreadySettled/);
    await assert.rejects(t.refund(o.id, 100n), /AlreadySettled/);
    const late = await setup([{ w: s1, personal: 1000n, aid: 0n }], 100000n, 3600n);
    const o2 = await late.buy(s1, 1000n);
    await assert.rejects(late.c.write.settle([o2.id], { account: cafeA.account }), /TooEarly/);
  });

  void it('pays the cafe nothing for an order the student could not afford', async function () {
    const t = await setup([{ w: s1, personal: 100n, aid: 0n }]);
    const o = await t.buy(s1, 1000n);
    await t.c.write.settle([o.id], { account: cafeA.account });
    assert.equal(await t.wallet(cafeA), 0n);
  });

  void it('lets students withdraw personal money but never aid', async function () {
    const t = await setup([{ w: s1, personal: 200n, aid: 800n }]);
    const take = async (v: bigint) => {
      const e = await t.enc(v, s1);
      await t.c.write.withdraw([e.externalEuint64, e.inputProof], { account: s1.account });
    };
    await take(201n);
    assert.deepEqual(await t.balances(s1), [200n, 800n]);
    assert.equal(await t.wallet(s1), 1800n);
    await take(200n);
    assert.deepEqual(await t.balances(s1), [0n, 800n]);
    assert.equal(await t.wallet(s1), 2000n);
  });

  void it('adds aid later to several students at once, and only the sponsor can read the pool', async function () {
    const t = await setup(
      [
        { w: s1, personal: 200n, aid: 300n },
        { w: s2, personal: 200n, aid: 0n },
      ],
      1000n,
    );
    const grant = async (to: W[], amounts: bigint[], by: W = sponsor) => {
      const { encryptedValues, inputProof } = await fhevm.client.encryptValues({
        values: amounts.map((value) => ({ type: 'uint64', value })),
        contractAddress: t.c.address,
        userAddress: by.account.address,
      });
      const hash = await t.c.write.grantAid([to.map((w) => w.account.address), encryptedValues, inputProof], {
        account: by.account,
      });
      return pub.getTransactionReceipt({ hash });
    };
    const pool = async (w: W) => t.dec(await t.c.read.aidPool(), w);
    assert.equal(await pool(sponsor), 700n);
    for (const w of [cafeA, s1, outsider]) await assert.rejects(pool(w));

    const r = await grant([s1, s2], [500n, 0n]);
    assert.deepEqual(await t.balances(s1), [200n, 800n]);
    assert.deepEqual(await t.balances(s2), [200n, 0n]);
    assert.equal(await pool(sponsor), 200n);
    // The aided student and the one given zero leave the same public event.
    const granted = r.logs.filter((l) => l.address === t.c.address.toLowerCase());
    assert.equal(granted.length, 2);
    assert.equal(granted[0].topics[0], granted[1].topics[0]);
    assert.equal(granted[0].data, granted[1].data);

    await grant([s1, s2], [500n, 0n]); // only 200 left, so nothing is granted and the pool shows it
    assert.deepEqual(await t.balances(s1), [200n, 800n]);
    assert.equal(await pool(sponsor), 200n);

    // Buying and refunding never touch the pool, so the sponsor learns nothing from it.
    const before = await t.c.read.aidPool();
    const o = await t.buy(s1, 500n);
    await t.refund(o.id, 100n);
    assert.equal(await t.c.read.aidPool(), before);

    // One bad student cancels the whole batch.
    await assert.rejects(grant([s1, outsider], [100n, 0n]), /NotEnrolled/);
    assert.deepEqual(await t.balances(s1), [200n, 400n]);
    await assert.rejects(grant([s1], [1n], s1), /NotSponsor/);
    await assert.rejects(grant([s1, s2], [1n]), /BadAmount/);
  });

  void it('cannot create unbacked money: small pool, over-deposit, fake token call', async function () {
    const t = await setup([{ w: s1, personal: 3000n, aid: 800n }], 500n);
    assert.deepEqual(await t.balances(s1), [0n, 0n]);
    const [, aid] = await t.c.read.balancesOf([s1.account.address]);
    await assert.rejects(
      t.c.write.onConfidentialTransferReceived([s1.account.address, s1.account.address, aid, '0x'], {
        account: s1.account,
      }),
      /NotToken/,
    );
    await assert.rejects(t.deposit(outsider, 0n), /NotEnrolled/);
  });

  void it('swap test: public records have the same shape whoever gets aid', async function () {
    // Gas is NOT compared here. The local simulator stores a cleartext copy of every value, and
    // storing a zero is cheaper, so its gas depends on the secrets. Gas must be compared on testnet.
    // Locally we compare the exact sequence of EVM steps of every contract instead, except the
    // simulator's cleartext calculator. That one works on the real numbers, so its branches depend
    // on them. It is looked up by address, and it does not exist on a real network.
    const executor = '0xe3a9105a3a932253A70F126eb1E3b589C643dD24';
    const proxy = await pub.readContract({
      address: executor,
      abi: parseAbi(['function getCleartextArithmeticAddress() view returns (address)']),
      functionName: 'getCleartextArithmeticAddress',
    });
    const slot = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
    const stored = await pub.getStorageAt({ address: proxy, slot });
    assert.ok(stored);
    const calculator = '0x' + stored.slice(-40).toLowerCase();
    const opcodes = async (hash: `0x${string}`) => {
      const t = (await provider.request({
        method: 'debug_traceTransaction',
        params: [hash, { disableMemory: true, disableStorage: true }],
      })) as { structLogs: { pc: number; op: string; depth: number; stack: string[] }[] };
      assert.ok(t.structLogs.length > 1000);
      // Follow which contract's code is running at each depth, and hash the steps per contract.
      const code: string[] = ['SameTray'];
      const seen: Record<string, { n: number; h: ReturnType<typeof createHash> }> = {};
      for (const l of t.structLogs) {
        const at = code[l.depth - 1];
        seen[at] ??= { n: 0, h: createHash('sha256') };
        seen[at].n++;
        seen[at].h.update(`${String(l.pc)}:${l.op};`);
        if (/^(STATIC|DELEGATE)?CALL$/.test(l.op)) {
          const target = l.stack.at(-2);
          assert.ok(target);
          code[l.depth] = '0x' + target.replace(/^0x/, '').padStart(40, '0').slice(-40);
        }
      }
      assert.ok(calculator in seen, 'cleartext calculator should have been called');
      return Object.fromEntries(
        Object.entries(seen)
          .filter(([k]) => k !== calculator)
          .map(([k, v]) => [k, `${String(v.n)}:${v.h.digest('hex').slice(0, 16)}`]),
      );
    };
    const run = async (swap: boolean) => {
      const full = { personal: 1000n, aid: 0n };
      const mixed = { personal: 200n, aid: 800n };
      const t = await setup([
        { w: s1, ...(swap ? mixed : full) },
        { w: s2, ...(swap ? full : mixed) },
      ]);
      const hashes: `0x${string}`[] = [];
      for (const w of [s1, s2]) {
        const o = await t.buy(w, 1000n);
        hashes.push(o.hash, await t.refund(o.id, 500n), await t.refund(o.id, 500n));
      }
      const shape = [];
      for (const hash of hashes) {
        const r = await pub.getTransactionReceipt({ hash });
        shape.push({
          steps: await opcodes(hash),
          status: r.status,
          logs: r.logs.map((l) => [
            l.address === t.c.address.toLowerCase() ? 'SameTray' : l.address,
            l.topics[0],
            l.data.length,
          ]),
        });
      }
      return shape;
    };
    const normal = await run(false);
    const swapped = await run(true);
    assert.deepEqual(swapped, normal);
    // Within one run, both students must also look alike.
    assert.deepEqual(
      normal.slice(0, 3).map((x) => x.logs),
      normal.slice(3).map((x) => x.logs),
    );
  });
});
