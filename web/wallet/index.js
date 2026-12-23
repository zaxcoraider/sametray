// The student's own wallet. Everything here runs in the student's browser.
// The keys stay in their wallet, or in this browser for a test wallet made here. Amounts are hidden before they leave this page, and private numbers are
// opened here with a permit only this wallet can sign. None of those numbers are sent to our server.
import {
  createPublicClient,
  createWalletClient,
  custom,
  encodeFunctionData,
  fallback,
  getAddress,
  http,
  keccak256,
  parseAbi,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fheBscTestnet, sepolia as fheSepolia } from '@fhevm/sdk/chains';
import { NODES } from '../public/check.js';

const HIDDEN = '0xbD875FBC6048461f703691793049Da082CeF9e78'; // cUSDCMock
const NO_LIMIT = 2n ** 64n - 1n;
const NONE = '0x' + '0'.repeat(64);
const FEE = 200_000_000n; // 0.2 gwei
const abi = parseAbi([
  'function pay(uint256 orderId)',
  'function setAidLimit(bytes32 limit, bytes proof)',
  'function aidLimitOf(address student) view returns (bytes32)',
  'function balancesOf(address student) view returns (bytes32 personal, bytes32 aid)',
  'function getOrder(uint256 orderId) view returns (address cafe, address student, uint64 price, uint64 refunded, uint64 submittedAt, bool settled, bytes32 paid, bytes32 personalLeft, bytes32 aidLeft)',
  'function confidentialTransferAndCall(address to, bytes32 amount, bytes proof, bytes data) returns (bytes32)',
]);
const usd = (v) => Number(v) / 1e6;
const units = (cents) => BigInt(cents) * 10_000n;

const pub = createPublicClient({
  chain: bscTestnet,
  // BNB Chain's own servers first. Many calls travel as one, and slow ones get time (Nym).
  transport: fallback(NODES.map((n) => http(n, { batch: true, timeout: 90_000 }))),
  pollingInterval: 800,
});
setFhevmRuntimeConfig({});
const fhe = createFhevmClient({
  publicClient: pub,
  chain: fheBscTestnet,
  options: {
    keyVerification: {
      chain: fheSepolia,
      client: createPublicClient({
        chain: sepolia,
        transport: http('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 90_000 }),
      }),
    },
  },
});

// Browsers can have several wallets. Each one announces itself (EIP-6963).
const found = new Map();
window.addEventListener('eip6963:announceProvider', (e) => found.set(e.detail.info.uuid, e.detail));
window.dispatchEvent(new Event('eip6963:requestProvider'));
export const wallets = () =>
  found.size
    ? [...found.values()].map((d) => ({ name: d.info.name, provider: d.provider }))
    : window.ethereum
      ? [{ name: 'my wallet', provider: window.ethereum }]
      : [];

let provider, address;
let local; // a throwaway test wallet made on this page, if the visitor chose that
let permits = {}; // memory only, so closing the page locks the receipts again
let opened = new Map();
export const account = () => address;
/** True when the wallet lives in this page, so nothing has to be confirmed in a wallet app. */
export const here = () => Boolean(local);
export const canRead = (contract) => Boolean(permits[contract]);

const plain = (e) => {
  let rejected = false;
  for (let x = e; x; x = x.cause) rejected ||= x.code === 4001;
  if (rejected) return new Error('You cancelled this in your wallet. Nothing was changed.');
  const text = String(e.shortMessage ?? e.message);
  if (/insufficient funds/i.test(text)) return new Error('This wallet has run out of test BNB for network fees.');
  return new Error(text.slice(0, 160));
};
const tidy = async (job) => {
  try {
    return await job();
  } catch (e) {
    console.error(e);
    throw plain(e);
  }
};

/** Loads Zama's tools and checks its keys ahead of time. Takes about 35 seconds through Nym. */
export const warmUp = () => void fhe.ready.catch(() => {});

export const connect = (chosen, onChange) =>
  tidy(async () => {
    const [a] = await chosen.request({ method: 'eth_requestAccounts' });
    if (!a) throw new Error('The wallet did not share an account.');
    if (provider !== chosen) {
      chosen.on?.('accountsChanged', ([next]) => {
        address = next ? next.toLowerCase() : undefined;
        permits = {};
        opened = new Map();
        onChange();
      });
    }
    provider = chosen;
    local = undefined;
    address = a.toLowerCase();
    warmUp();
  });

const KEY = 'sametray:test-wallet';
export const hasTestWallet = () => Boolean(localStorage.getItem(KEY));
/**
 * Makes a throwaway wallet in this browser, for test money only. The key never leaves the page.
 * With `fresh` (used with Nym) it is always a new one and is never saved, so it can't be linked to an
 * earlier visit. Otherwise it is kept in this browser, so refreshing the page doesn't lose it.
 */
export function useTestWallet(fresh) {
  let key = fresh ? undefined : localStorage.getItem(KEY);
  if (!key) {
    key = generatePrivateKey();
    if (!fresh) localStorage.setItem(KEY, key);
  }
  local = privateKeyToAccount(key);
  provider = undefined;
  permits = {};
  opened = new Map();
  address = local.address.toLowerCase();
  warmUp();
}

// Signs on this page and sends the finished transaction through the page's own network calls.
async function sendFromHere(to, functionName, args) {
  const request = await pub.prepareTransactionRequest({
    account: local,
    to,
    data: encodeFunctionData({ abi, functionName, args }),
    maxFeePerGas: FEE,
    maxPriorityFeePerGas: FEE,
    type: 'eip1559',
  });
  const raw = await local.signTransaction(request);
  const hash = keccak256(raw);
  // A lost answer may be asked for again. The same signed payment can only count once, so "already sent" is fine.
  await pub.sendRawTransaction({ serializedTransaction: raw }).catch((e) => {
    if (!/already known|nonce too low|already exists|already imported/i.test(`${e.details} ${e.message}`)) throw e;
  });
  return hash;
}

const signer = async () => {
  const w = createWalletClient({ account: address, chain: bscTestnet, transport: custom(provider) });
  if ((await w.getChainId()) !== bscTestnet.id) {
    try {
      await w.switchChain({ id: bscTestnet.id });
    } catch (e) {
      if (e.code === 4001 || e.cause?.code === 4001) throw e;
      await w.addChain({ chain: bscTestnet });
      await w.switchChain({ id: bscTestnet.id });
    }
  }
  return w;
};
const send = async (to, functionName, args) => {
  const hash = local
    ? await sendFromHere(to, functionName, args)
    : await (
        await signer()
      ).writeContract({
        address: to,
        abi,
        functionName,
        args,
        maxFeePerGas: FEE,
        maxPriorityFeePerGas: FEE,
      });
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (r.status !== 'success') throw new Error('The network refused this. Nothing was changed.');
};
const hide = async (value, contractAddress) => {
  await fhe.ready;
  const r = await fhe.encryptValues({
    values: [{ type: 'uint64', value }],
    contractAddress,
    userAddress: address,
  });
  return [r.encryptedValues[0], r.inputProof];
};

/** Asks the wallet to sign a permit that lets this page open this wallet's own private numbers for a day. */
export const unlock = (contract) =>
  tidy(async () => {
    await fhe.ready;
    const who = address;
    const transportKeyPair = await fhe.generateTransportKeyPair();
    const signedPermit = await fhe.signDecryptionPermit({
      contractAddresses: [contract],
      startTimestamp: Math.floor(Date.now() / 1000) - 60,
      durationSeconds: 86400,
      signerAddress: getAddress(who),
      signer: local ?? (await signer()),
      transportKeyPair,
    });
    if (who !== address) throw new Error('The wallet account changed. Try again.');
    permits[contract] = { transportKeyPair, signedPermit };
  });

// An encrypted value never changes, so each one is opened once. Undefined means "still opening".
function peek(contract, handle) {
  if (!permits[contract] || handle === NONE) return undefined;
  const mine = opened;
  if (mine.has(handle)) return mine.get(handle);
  mine.set(handle, undefined);
  fhe
    .decryptValue({ encryptedValue: handle, contractAddress: contract, ...permits[contract] })
    .then((r) => mine.set(handle, r.value))
    .catch((e) => {
      console.error('Could not open a private value yet:', e.shortMessage ?? e.message);
      setTimeout(() => mine.delete(handle), 1500);
    });
  return undefined;
}

const depositKey = (contract) => `sametray:deposited:${contract}:${address}`;

/** Puts in a hidden part of the starting money, then sets the hidden limit. `limit` null means no limit. */
export const setUp = (contract, cents, limit, say) =>
  tidy(async () => {
    // Remembered on this device, so trying again after a problem doesn't put the money in twice.
    const first = !localStorage.getItem(depositKey(contract));
    const hiddenAmount = first && hide(units(cents), HIDDEN);
    // Started now but second in line, so it is ready by the time the deposit is confirmed.
    const hiddenLimit = hide(limit === null ? NO_LIMIT : units(limit), contract);
    hiddenLimit.catch(() => {}); // reported below
    if (first) {
      say('Hiding your amounts on this device. The first time can take 30 seconds…');
      const amount = await hiddenAmount;
      say(local ? 'Sending your deposit (1 of 2)…' : 'Confirm the deposit in your wallet (1 of 2)…');
      await send(HIDDEN, 'confidentialTransferAndCall', [contract, ...amount, '0x']);
      localStorage.setItem(depositKey(contract), '1');
    }
    const hidden = await hiddenLimit;
    say(local ? 'Sending your secret limit (2 of 2)…' : 'Confirm the limit in your wallet (2 of 2)…');
    await send(contract, 'setAidLimit', hidden);
  });

export const pay = (contract, id) => tidy(() => send(contract, 'pay', [BigInt(id)]));

/** This student's balances and receipts, read from the network and opened on this device. */
export async function view(contract, orders) {
  const get = (functionName, args) => pub.readContract({ address: contract, abi, functionName, args });
  const [limit, [own, aid], ...found] = await Promise.all([
    get('aidLimitOf', [address]),
    get('balancesOf', [address]),
    ...orders.map((o) => get('getOrder', [BigInt(o.id)])),
  ]);
  const read = (h) => {
    const v = peek(contract, h);
    return v === undefined ? null : usd(v);
  };
  const most = peek(contract, limit);
  return {
    name: 'You',
    ready: limit !== NONE,
    locked: !canRead(contract),
    own: read(own),
    aid: read(aid),
    limit: most === undefined ? null : most === NO_LIMIT ? 'none' : usd(most),
    orders: found.map(([, , price, refunded, submittedAt, , paid, ownLeft, aidLeft], i) => {
      const base = { id: orders[i].id, price: usd(price), refunded: usd(refunded) };
      if (!submittedAt) return { ...base, status: 'waiting' };
      if (!canRead(contract)) return { ...base, status: 'locked' };
      // Start opening everything now. Waiting for `paid` first would add a whole round trip.
      const ok = peek(contract, paid);
      const left = { own: read(ownLeft), aid: read(aidLeft) };
      if (ok === undefined) return { ...base, status: 'checking' };
      if (!ok) return { ...base, status: 'unpaid' };
      // Before any refund, what is left is what was paid. Afterwards the till remembers where to look.
      const first = refunded ? orders[i].first : { own: ownLeft, aid: aidLeft };
      const from = first && { own: read(first.own), aid: read(first.aid) };
      const all = from && [left.own, left.aid, from.own, from.aid].every((v) => v !== null);
      return {
        ...base,
        status: 'paid',
        from: all ? from : null,
        back: all ? { own: from.own - left.own, aid: from.aid - left.aid } : null,
      };
    }),
  };
}
