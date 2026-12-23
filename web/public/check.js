// The privacy check itself. The browser and the test script both use this file.
// It reads two transactions from the network and compares everything an outsider can see.
const EXECUTOR = '0x24f6bbcd97e2fe90e43cb9c32b89a9828d8ece08'; // Zama's contract that does the hidden maths
export const NODES = [
  // BNB Chain's own servers come first: on Dec 22 they still had full records from 6 weeks earlier.
  'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
  'https://data-seed-prebsc-2-s1.bnbchain.org:8545',
  'https://bsc-testnet-rpc.publicnode.com', // drops records after about two weeks
];

async function ask(calls) {
  let problem;
  for (const node of NODES) {
    try {
      const r = await fetch(node, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params }))),
        signal: AbortSignal.timeout(12_000),
      });
      const answers = await r.json();
      const results = calls.map((_, id) => answers.find((a) => a.id === id)?.result);
      if (results.every((x) => x != null)) return results;
      problem = new Error('The record is missing on this server.');
    } catch (e) {
      problem = e;
    }
  }
  throw problem;
}

/** Reads what the public can see about one transaction. */
export async function readPublic(hash) {
  const [tx, receipt] = await ask([
    ['eth_getTransactionByHash', [hash]],
    ['eth_getTransactionReceipt', [hash]],
  ]);
  const [block] = await ask([['eth_getBlockReceipts', [receipt.blockNumber]]]);
  const maths = block.filter((r) => r.logs.some((l) => l.address.toLowerCase() === EXECUTOR));
  return { tx, receipt, first: Math.min(...maths.map((r) => Number(r.transactionIndex))) };
}

const words = (hex) => hex.slice(2).match(/.{1,64}/g) ?? [];

/**
 * Turns a transaction into one line of text per public record.
 * Small numbers (prices, counts) are kept exactly. Long random values (hidden amounts, addresses,
 * signatures) get a label in order of appearance, so reusing one in a different place still shows up.
 */
export function records({ tx, receipt }) {
  const labels = new Map();
  const name = (word) => {
    if (word.length === 64 && BigInt('0x' + word) < 2n ** 64n) return String(BigInt('0x' + word));
    if (!labels.has(word)) labels.set(word, '#' + (labels.size + 1));
    return labels.get(word);
  };
  const address = (a) => name(a.slice(2).toLowerCase().padStart(64, '0'));
  return [
    `call ${tx.input.slice(0, 10)} size ${tx.input.length} from ${address(tx.from)} to ${address(tx.to)} value ${BigInt(tx.value)} ok ${receipt.status}`,
    ...receipt.logs.map(
      (l) =>
        `${address(l.address)} ${l.topics[0].slice(0, 10)} ${[...l.topics.slice(1), l.data].flatMap(words).map(name).join(' ')}`,
    ),
  ];
}

/**
 * Splits the fee into what was charged, and what is left without two causes that have nothing to do
 * with the student: random encrypted bytes, and coming after other hidden maths in the same block.
 */
export function fee({ tx, receipt, first }) {
  const bytes = tx.input.slice(2).match(/../g);
  const random = bytes.reduce((n, b) => n + (b === '00' ? 4 : 16), 0);
  const charged = Number(receipt.gasUsed);
  return { charged, clean: charged - random + (first < Number(receipt.transactionIndex) ? 4 : 0) };
}

export async function compare(hashA, hashB) {
  const [a, b] = await Promise.all([readPublic(hashA), readPublic(hashB)]);
  const [ra, rb] = [records(a), records(b)];
  const differ = Array.from({ length: Math.max(ra.length, rb.length) }, (_, i) => i).filter((i) => ra[i] !== rb[i]);
  return { count: ra.length, differ, records: [ra, rb], fees: [fee(a), fee(b)] };
}
