// Makes one fresh virtual canteen on BNB TESTNET: its own contract, with Maya and Leo ready to pay.
import { parseAbi } from 'viem';
import { encrypt } from './encrypt.mjs';
import { pub, read, w } from './lib-testnet.mjs';

const { abi, bytecode } = read('../artifacts/contracts/SameTray.sol/SameTray.json');
const HIDDEN = '0xbD875FBC6048461f703691793049Da082CeF9e78'; // cUSDCMock
const PLAIN = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC'; // USDCMock
const token = parseAbi([
  'function mint(address,uint256)',
  'function approve(address,uint256) returns (bool)',
  'function wrap(address,uint256)',
  'function confidentialTransferAndCall(address,bytes32,bytes,bytes) returns (bytes32)',
]);
const $ = (n) => BigInt(n) * 1_000_000n;
const addr = (r) => w[r].account.address;

export const REFUND_WINDOW = 120;
export const STUDENTS = {
  student1: { name: 'Maya', address: addr('student1'), own: 30, aid: 0, limit: 5 },
  student2: { name: 'Leo', address: addr('student2'), own: 22, aid: 8, limit: 8 },
};
export const GUEST = { own: 40, aid: 8 }; // a visitor who joins with their own wallet
const FUND = 200;
const BATCH = 50; // turn money into hidden money for this many canteens at once, to save fees

const done = async (hash) => {
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 45_000 });
  if (r.status !== 'success') throw new Error('Setup step failed ' + hash);
  return r;
};
const write = async (who, address, functionName, args, a = abi) =>
  done(await w[who].writeContract({ address, abi: a, functionName, args }));
// Three steps in one job, so another canteen can't use the approval in between.
const hideMoney = (run, payer, to, amount) =>
  run(payer, async () => {
    await write(payer, PLAIN, 'mint', [addr(payer), amount], token);
    await write(payer, PLAIN, 'approve', [HIDDEN, amount], token);
    await write(payer, HIDDEN, 'wrap', [to, amount], token);
  });

/**
 * Lets a visitor's own wallet join as a student. We never see its key. It gets free test BNB for fees,
 * the same public starting money as everyone, and hidden aid. What it does with them is its own business.
 * Each finished step is noted in `guest`, so trying again never pays out twice.
 */
export async function joinCanteen(run, table) {
  const { guest, seat } = table;
  if (!guest.fees) {
    if ((await pub.getBalance({ address: guest.address })) < 1_000_000_000_000_000n)
      await run('sponsor', async () =>
        done(await w.sponsor.sendTransaction({ to: guest.address, value: 1_000_000_000_000_000n })),
      );
    guest.fees = true;
  }
  if (!guest.money) {
    await hideMoney(run, 'sponsor', guest.address, $(GUEST.own));
    guest.money = true;
  }
  if (!guest.joined) {
    await run('sponsor', () => write('sponsor', table.address, 'enroll', [guest.address, ...seat]));
    guest.joined = true;
  }
}

/**
 * `run(role, job)` must run one job at a time per wallet, so two canteens never clash.
 * `stock` is kept between canteens. `left` counts canteens the wallets still hold hidden test money for.
 * `deposits` holds the starting money, hidden once and reused. That's fine only because these starting
 * amounts are shown on the page anyway. Real students would hide a new amount every time.
 */
export async function makeCanteen(run, stock) {
  const send = (who, ...step) => run(who, () => write(who, ...step));

  // Keep the pretend accounts able to pay network fees (free test BNB, from the sponsor's test wallet).
  for (const r of ['cashierA', ...Object.keys(STUDENTS)])
    if ((await pub.getBalance({ address: addr(r) })) < 3_000_000_000_000_000n)
      await run('sponsor', async () =>
        done(await w.sponsor.sendTransaction({ to: addr(r), value: 5_000_000_000_000_000n })),
      );

  if (!stock.left) {
    await Promise.all(
      // Every student turns the same amount, so this public step says nothing about who has aid.
      [['sponsor', FUND], ...Object.keys(STUDENTS).map((r) => [r, 40])].map(([r, n]) =>
        hideMoney(run, r, addr(r), $(n * BATCH)),
      ),
    );
    stock.left = BATCH;
  }

  if (!stock.deposits) {
    const deposits = {};
    for (const [r, n] of [['sponsor', FUND], ...Object.entries(STUDENTS).map(([k, p]) => [k, p.own])]) {
      const { encryptedValues, inputProof } = await encrypt([$(n)], HIDDEN, addr(r));
      deposits[r] = [encryptedValues[0], inputProof];
    }
    stock.deposits = deposits;
  }
  const { contractAddress: address } = await run('sponsor', async () =>
    done(await w.sponsor.deployContract({ abi, bytecode, args: [HIDDEN, BigInt(REFUND_WINDOW)] })),
  );
  stock.left--;
  const people = Object.entries(STUDENTS);
  const aid = await encrypt([...people.map(([, p]) => p.aid), GUEST.aid].map($), address, addr('sponsor'));
  await send('sponsor', address, 'addCafe', [addr('cashierA')]);
  await send('sponsor', HIDDEN, 'confidentialTransferAndCall', [address, ...stock.deposits.sponsor, '0x'], token);
  for (const [i, [r]] of people.entries()) {
    await send('sponsor', address, 'enroll', [addr(r), aid.encryptedValues[i], aid.inputProof]);
    await send(r, HIDDEN, 'confidentialTransferAndCall', [address, ...stock.deposits[r], '0x'], token);
    // The student's secret limit on aid per lunch, so the sponsor can't work out the split from public prices.
    const limit = await encrypt([$(STUDENTS[r].limit)], address, addr(r));
    await send(r, address, 'setAidLimit', [limit.encryptedValues[0], limit.inputProof]);
  }
  // The last hidden amount is kept for a visitor's own wallet, so joining is quick.
  return { address, limits: true, seat: [aid.encryptedValues[people.length], aid.inputProof] };
}
