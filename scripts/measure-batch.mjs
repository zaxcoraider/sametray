// Finds how many students fit in one aid update on BNB TESTNET. Only simulates, so it costs nothing.
import { fhe, pub, read, w } from './lib-testnet.mjs';
const { abi } = read('../artifacts/contracts/SameTray.sol/SameTray.json');
const { address } = read('../results/guess.json').rounds[0];
const four = ['student3', 'student4', 'student5', 'student6'].map((s) => w[s].account.address);
await fhe.ready;
const account = w.outsider.account.address; // the sponsor of that recorded canteen
const { encryptedValue, inputProof } = await fhe.encryptValue({
  value: { type: 'uint64', value: 0n },
  contractAddress: address,
  userAddress: account,
});
const gasFor = (n) =>
  pub.estimateContractGas({
    address,
    abi,
    account,
    functionName: 'grantAid',
    args: [Array.from({ length: n }, (_, i) => four[i % 4]), Array(n).fill(encryptedValue), inputProof],
  });
let good = 1;
let bad = 64;
let why;
const gas = { 1: await gasFor(1) };
while (bad - good > 1) {
  const n = (good + bad) >> 1;
  try {
    gas[n] = await gasFor(n);
    good = n;
  } catch (e) {
    bad = n;
    why = /HCU\w+|0x[0-9a-f]{8}\b/.exec(e.message)?.[0] ?? e.shortMessage;
  }
}
console.log(`largest update: ${good} students, ${gas[good]} gas. With ${bad}: ${why}`);
console.log('gas for one student:', gas[1]);
process.exit();
