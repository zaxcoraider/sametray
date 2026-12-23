// The app server. It holds the pretend accounts' TESTNET keys, so the browser never sees them.
// A visitor can also join with their own wallet ('guest'). We hold no key for it and can't open its receipts.
// Each screen's data is decrypted with that person's own key: the till code never asks for a split.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAddress, zeroAddress } from 'viem';
import { joinCanteen, makeCanteen, REFUND_WINDOW, STUDENTS } from '../scripts/canteen.mjs';
import { encrypt } from '../scripts/encrypt.mjs';
import { fhe, pub, read, w } from '../scripts/lib-testnet.mjs';
import { NODES } from './public/check.js';
import { LIMITS, openTables, Problem } from './tables.mjs';

const PORT = Number(process.env.PORT ?? 4173);
// Set PUBLIC_HOST (like sametray.example.com) only when the app is meant to be online.
const HOST = process.env.PUBLIC_HOST;
const { abi, bytecode } = read('../artifacts/contracts/SameTray.sol/SameTray.json');
const usd = (v) => Number(v) / 1e6;
const get = (address, functionName, args = [], more = {}) =>
  pub.readContract({ address, abi, functionName, args, ...more });

// One transaction at a time per wallet. Every canteen shares the same few test wallets.
const queue = {};
const run = (role, job) => (queue[role] = (queue[role] ?? Promise.resolve()).catch(() => {}).then(job));

// Things kept in memory for each canteen: read permits, opened values, and the latest public state.
const memory = new Map();
const mem = ({ address }) => {
  if (!memory.has(address)) memory.set(address, { permits: {}, opened: new Map(), state: null, waiting: 0 });
  return memory.get(address);
};

function permitFor(table, role) {
  const { permits } = mem(table);
  const p = permits[role];
  if (p && p.until > Date.now()) return p.promise;
  const promise = (async () => {
    await fhe.ready;
    const transportKeyPair = await fhe.generateTransportKeyPair();
    const signedPermit = await fhe.signDecryptionPermit({
      contractAddresses: [table.address],
      startTimestamp: Math.floor(Date.now() / 1000) - 60,
      durationSeconds: 86400,
      signerAddress: w[role].account.address,
      signer: w[role].account,
      transportKeyPair,
    });
    return { transportKeyPair, signedPermit };
  })();
  permits[role] = { promise, until: Date.now() + 80_000_000 };
  promise.catch(() => delete permits[role]);
  return promise;
}

// An encrypted value never changes, so each one is read once per person. Undefined means "still reading".
function peek(table, role, handle) {
  const { opened } = mem(table);
  const key = role + handle;
  const hit = opened.get(key);
  if (hit) return hit.value;
  const entry = { value: undefined };
  opened.set(key, entry);
  (async () => {
    try {
      entry.value = (
        await fhe.decryptValue({
          encryptedValue: handle,
          contractAddress: table.address,
          ...(await permitFor(table, role)),
        })
      ).value;
    } catch (e) {
      console.error(role, 'read failed:', String(e.shortMessage ?? e.message).slice(0, 160));
      setTimeout(() => opened.delete(key), 1500);
    }
  })();
  return undefined;
}

const tables = openTables({
  dir: process.env.DATA_DIR ? pathToFileURL(process.env.DATA_DIR + '/') : new URL('./data/', import.meta.url),
  version: createHash('sha256').update(bytecode).digest('hex').slice(0, 16),
  make: (stock) => makeCanteen(run, stock),
  canAfford: async () => (await pub.getBalance({ address: w.sponsor.account.address })) > 20_000_000_000_000_000n,
  // Sign the read permits early, so a visitor's first payment isn't slower than the rest.
  ready: (table) => {
    for (const r of ['cashierA', 'sponsor', ...Object.keys(STUDENTS)])
      permitFor(table, r).catch((e) => console.error('permit', r, e.message));
  },
});

async function send(table, role, functionName, args) {
  const m = mem(table);
  need(m.waiting < LIMITS.waiting, 'Wait for the last action to finish first.');
  need(table.actions < LIMITS.actions, 'This canteen has been used a lot. Press Start fresh to get a new one.');
  table.actions++;
  m.waiting++;
  try {
    return await run(role, async () => {
      const hash = await w[role].writeContract({ address: table.address, abi, functionName, args });
      const r = await pub.waitForTransactionReceipt({ hash, timeout: 45_000 });
      need(r.status === 'success', 'The network refused this. Nothing was changed.');
      return r;
    });
  } finally {
    m.waiting--;
    m.state = null; // read the new state next time
    tables.save();
  }
}

const need = (ok, message) => {
  if (!ok) throw new Problem(message);
};
const cents = (v) => {
  need(Number.isInteger(v) && v > 0 && v <= 10_000, 'Enter an amount between $0.01 and $100.');
  return BigInt(v) * 10_000n;
};
const studentRole = (v) => {
  need(Object.hasOwn(STUDENTS, v), 'Choose a student.');
  return v;
};
// Everyone who can buy here: the pretend students, plus the visitor's own wallet once it has joined.
const everyone = ({ guest }) => ({
  ...STUDENTS,
  ...(guest?.joined ? { guest: { name: 'You', address: guest.address } } : {}),
});
const buyerRole = (table, v) => {
  need(typeof v === 'string' && Object.hasOwn(everyone(table), v), 'Choose a student.');
  return v;
};
async function readOrder(table, id) {
  const [cafe, student, price, refunded, submittedAt, settled, paid, personalLeft, aidLeft] = await get(
    table.address,
    'getOrder',
    [BigInt(id)],
  );
  const people = everyone(table);
  const role = Object.keys(people).find((r) => people[r].address.toLowerCase() === student.toLowerCase());
  return { id, cafe, role, price, refunded, submittedAt: Number(submittedAt), settled, paid, personalLeft, aidLeft };
}
async function order(table, id) {
  need(
    Number.isInteger(id) && id > 0 && BigInt(id) <= (await get(table.address, 'orderCount')),
    'That order does not exist.',
  );
  return readOrder(table, id);
}
// Everyone looking at the same canteen shares one network read a second.
function look(table) {
  const m = mem(table);
  if (m.state && Date.now() - m.state.at < 1000) return m.state.promise;
  const promise = (async () => {
    const roles = Object.keys(STUDENTS);
    const [n, fund, ...balances] = await Promise.all([
      get(table.address, 'orderCount'),
      get(table.address, 'aidPool'),
      ...roles.map((r) => get(table.address, 'balancesOf', [STUDENTS[r].address])),
    ]);
    const orders = await Promise.all(
      Array.from({ length: Math.min(Number(n), LIMITS.orders) }, (_, i) => readOrder(table, Number(n) - i)),
    );
    return { orders, fund, balances: Object.fromEntries(roles.map((r, i) => [r, balances[i]])) };
  })();
  m.state = { at: Date.now(), promise };
  promise.catch(() => (m.state = null));
  return promise;
}

const looking = {
  // The till. Only public facts plus "paid", decrypted with the cashier's own key.
  '/api/till': async (table) => ({
    address: table.address,
    guest: table.guest && { address: table.guest.address, joined: Boolean(table.guest.joined) },
    orders: (await look(table)).orders.map((o) => ({
      id: o.id,
      name: everyone(table)[o.role]?.name,
      // Where the visitor's browser finds its first receipt. Still encrypted, and public anyway.
      ...(o.role === 'guest' ? { mine: true, first: table.splits[o.id] } : {}),
      price: usd(o.price),
      refunded: usd(o.refunded),
      settled: o.settled,
      status: !o.submittedAt
        ? 'waiting'
        : ({ true: 'paid', false: 'unpaid' }[peek(table, 'cashierA', o.paid)] ?? 'checking'),
      closesAt: o.submittedAt ? (o.submittedAt + REFUND_WINDOW) * 1000 : null,
    })),
  }),
  '/api/student': async (table, q) => {
    const role = studentRole(q.get('who'));
    const { orders, balances } = await look(table);
    const read1 = (h) => {
      const v = peek(table, role, h);
      return v === undefined ? null : usd(v);
    };
    return {
      name: STUDENTS[role].name,
      own: read1(balances[role][0]),
      aid: read1(balances[role][1]),
      orders: orders
        .filter((o) => o.role === role)
        .map((o) => {
          const base = { id: o.id, price: usd(o.price), refunded: usd(o.refunded) };
          if (!o.submittedAt) return { ...base, status: 'waiting' };
          const paid = peek(table, role, o.paid);
          if (paid === undefined) return { ...base, status: 'checking' };
          if (!paid) return { ...base, status: 'unpaid' };
          const s = table.splits[o.id];
          const left = { own: read1(o.personalLeft), aid: read1(o.aidLeft) };
          const from = s ? { own: read1(s.own), aid: read1(s.aid) } : null;
          const ready = from && [left.own, left.aid, from.own, from.aid].every((v) => v !== null);
          return {
            ...base,
            status: 'paid',
            from: ready ? from : null,
            back: ready ? { own: from.own - left.own, aid: from.aid - left.aid } : null,
          };
        }),
    };
  },
  // The sponsor. Only the aid fund, decrypted with the sponsor's own key, and its own list.
  '/api/sponsor': async (table) => {
    const fund = peek(table, 'sponsor', (await look(table)).fund);
    return {
      address: table.address,
      fund: fund === undefined ? null : usd(fund),
      rounds: table.rounds.slice(0, 6),
      guest: Boolean(table.guest?.joined),
    };
  },
};

const ours = new Set([zeroAddress, ...Object.values(w).map((x) => x.account.address.toLowerCase())]);
const doing = {
  '/api/join': async (table, b) => {
    need(typeof b.address === 'string' && isAddress(b.address, { strict: false }), 'That is not a wallet address.');
    const address = b.address.toLowerCase();
    need(!ours.has(address), 'That wallet already works here. Use your own.');
    need(
      !table.guest || table.guest.address === address,
      'Another wallet already joined this canteen. Press Start fresh to use this one.',
    );
    const m = mem(table);
    table.guest ??= { address };
    try {
      // Asking twice waits for the same join, because a request through Nym may be sent again.
      if (!table.guest.joined) await (m.joining ??= joinCanteen(run, table));
    } finally {
      m.joining = undefined;
      m.state = null;
      tables.save();
    }
  },
  '/api/order': async (table, b) => {
    const role = buyerRole(table, b.student);
    const price = cents(b.cents);
    need(table.orders < LIMITS.orders, `This canteen has had its ${LIMITS.orders} orders. Press Start fresh.`);
    table.orders++;
    try {
      await send(table, 'cashierA', 'createOrder', [everyone(table)[role].address, price]);
    } catch (e) {
      if (e instanceof Problem) table.orders--;
      throw e;
    }
  },
  '/api/pay': async (table, b) => {
    const role = studentRole(b.student);
    const o = await order(table, b.id);
    need(o.role === role, 'This order belongs to someone else.');
    need(!o.submittedAt, 'This order was already paid.');
    const { blockNumber } = await send(table, role, 'pay', [BigInt(b.id)]);
    // The split at payment time, kept so the student's receipt can show what each refund changed.
    const after = await get(table.address, 'getOrder', [BigInt(b.id)], { blockNumber });
    table.splits[b.id] = { own: after[7], aid: after[8] };
    tables.save();
    peek(table, 'cashierA', after[6]); // start reading "paid" now, so the till updates sooner
  },
  '/api/refund': async (table, b) => {
    const amount = cents(b.cents);
    const o = await order(table, b.id);
    need(o.submittedAt, 'This order has not been paid yet.');
    need(!o.settled, 'This order was already paid out to the café.');
    need(amount <= o.price - o.refunded, `Only $${usd(o.price - o.refunded).toFixed(2)} is left to refund.`);
    table.splits[b.id] ??= { own: o.personalLeft, aid: o.aidLeft }; // paid from the visitor's own wallet
    await send(table, 'cashierA', 'refund', [BigInt(b.id), amount]);
  },
  '/api/settle': async (table, b) => {
    const o = await order(table, b.id);
    need(o.submittedAt && !o.settled, 'This order cannot be collected.');
    need(Date.now() / 1000 > o.submittedAt + REFUND_WINDOW + 2, 'The refund time has not ended yet.');
    await send(table, 'cashierA', 'settle', [BigInt(b.id)]);
  },
  '/api/aid': async (table, b) => {
    const people = everyone(table);
    const roles = Object.keys(people);
    const amounts = roles.map((r) => b.amounts?.[r]);
    need(
      amounts.every((v) => Number.isInteger(v) && v >= 0 && v <= 10_000),
      'Enter an amount between $0.00 and $100 for every student.',
    );
    const total = amounts.reduce((a, v) => a + v, 0);
    need(total > 0, 'Enter an amount for at least one student.');
    const m = mem(table);
    need(!m.giving, 'Aid is already being sent. Wait for it to finish.');
    m.giving = true;
    try {
      // The contract gives nothing when the fund is too small, so check first and say so.
      const fund = peek(table, 'sponsor', await get(table.address, 'aidPool'));
      need(fund !== undefined, 'Still reading the aid fund. Try again in a few seconds.');
      need(BigInt(total) * 10_000n <= fund, `Only $${usd(fund).toFixed(2)} is left in the aid fund.`);
      const { encryptedValues, inputProof } = await encrypt(
        amounts.map((v) => BigInt(v) * 10_000n),
        table.address,
        w.sponsor.account.address,
      );
      let r;
      try {
        r = await send(table, 'sponsor', 'grantAid', [
          roles.map((x) => people[x].address),
          encryptedValues,
          inputProof,
        ]);
      } catch (e) {
        if (e instanceof Problem) throw e;
        console.error(e);
        throw new Problem('We could not confirm this. Check if the aid fund went down before trying again.');
      }
      // The sponsor's own list of what it gave. The amounts are hidden on the network.
      table.rounds.unshift({
        at: Date.now(),
        hash: r.transactionHash,
        gifts: roles.map((x, i) => ({ name: people[x].name, amount: amounts[i] / 100 })),
      });
      tables.save();
    } finally {
      m.giving = false;
    }
  },
};
// These make sense in a canteen nobody has used yet, so they can open one for a new visitor.
const opens = ['/api/order', '/api/aid', '/api/join'];

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};
const files = {
  '/': 'public/index.html',
  '/sponsor': 'public/sponsor.html',
  '/proof': 'public/proof.html',
  '/proof.json': '../results/testnet-token.json', // public addresses and transaction hashes only
};
for (const f of [
  'style.css',
  'ui.js',
  'app.js',
  'sponsor.js',
  'proof.js',
  'check.js',
  'wallet.bundle.js',
  'nym.bundle.js',
])
  files['/' + f] = 'public/' + f;
for (const n of [400, 500, 600, 700])
  files[`/barlow-${n}.woff2`] =
    `../node_modules/@fontsource/barlow-semi-condensed/files/barlow-semi-condensed-latin-${n}-normal.woff2`;

// The visitor's own wallet part talks to the network and to Zama directly, never through us.
const WALLET =
  "; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' data: blob: " +
  `${NODES.join(' ')} https://ethereum-sepolia-rpc.publicnode.com https://relayer.testnet.zama.org ` +
  'https://zama-mpc-testnet-public-efd88e2b.s3.eu-west-1.amazonaws.com ' + // Zama's public encryption key
  'https://validator.nymtech.net wss:'; // only used when a visitor turns on Nym

const TROUBLE = 'The test network did not answer. Wait a few seconds and try again.';
const hosts = HOST ? [HOST] : [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const site = (host) => (HOST ? 'https://' : 'http://') + host;
// Online, the host's proxy adds the visitor's real address at the end of this header.
const ipOf = (req) =>
  (HOST && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress || 'unknown';

async function bodyOf(req) {
  need(
    req.headers['content-type'] === 'application/json' &&
      (!req.headers.origin || req.headers.origin === site(req.headers.host)),
    'Not allowed.',
  );
  let raw = '';
  for await (const c of req) {
    raw += c;
    need(raw.length < 2000, 'Too much data.');
  }
  try {
    return Object(JSON.parse(raw));
  } catch {
    throw new Problem('Not allowed.');
  }
}

createServer(async (req, res) => {
  const reply = (code, body, headers = {}) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  };
  try {
    if (req.url === '/health') return reply(200, { ok: true });
    // Only our own page may use the demo accounts.
    if (!hosts.includes(req.headers.host)) return reply(403, { error: 'Not allowed.' });
    const ip = ipOf(req);
    tables.slowDown(ip);
    const url = new URL(req.url, site(req.headers.host));
    const path = url.pathname;
    // Through Nym there are no cookies, so the canteen's secret number comes in a header instead.
    const hidden = /^[\w-]{32}$/.exec(req.headers['x-canteen'] ?? '')?.[0];
    const id = hidden ?? /(?:^|; )canteen=([\w-]{32})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1] ?? '';

    if (req.method === 'GET' && path === '/api/ip') return reply(200, { address: ip });
    if (req.method === 'GET' && Object.hasOwn(looking, path))
      return reply(200, await looking[path](tables.look(id), url.searchParams));
    if (req.method === 'POST' && (Object.hasOwn(doing, path) || path === '/api/fresh')) {
      const body = await bodyOf(req);
      let table, headers;
      if (tables.isMine(id) && path !== '/api/fresh') table = tables.look(id);
      else {
        need(
          opens.includes(path) || path === '/api/fresh',
          'This canteen has closed. Refresh the page to start again.',
        );
        const mine = tables.claim(ip);
        table = mine.table;
        if (path === '/api/fresh' && body.private === true) return reply(200, { canteen: mine.id });
        headers = {
          'set-cookie': `canteen=${mine.id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400${HOST ? '; Secure' : ''}`,
        };
      }
      // The cookie goes out even if the action fails, so the visitor keeps the canteen they opened.
      try {
        await doing[path]?.(table, body);
      } catch (e) {
        if (!(e instanceof Problem)) console.error(e);
        return reply(e instanceof Problem ? 400 : 500, { error: e instanceof Problem ? e.message : TROUBLE }, headers);
      }
      return reply(200, {}, headers);
    }
    const file = req.method === 'GET' && Object.hasOwn(files, path) && files[path];
    if (!file) return reply(404, { error: 'Not found.' });
    // The proof page reads the network itself, so the visitor doesn't have to trust this server.
    const connect = path === '/proof' ? `; connect-src 'self' ${NODES.join(' ')}` : path === '/' ? WALLET : '';
    res.writeHead(200, {
      'content-type': types[extname(file)],
      'content-security-policy': `default-src 'self'; frame-ancestors 'none'${connect}`,
      'x-content-type-options': 'nosniff',
      // Lets the browser hide amounts on several processor cores at once, which is much faster.
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
    });
    res.end(readFileSync(new URL('./' + file, import.meta.url)));
  } catch (e) {
    if (!(e instanceof Problem)) console.error(e);
    reply(e instanceof Problem ? 400 : 500, { error: e instanceof Problem ? e.message : TROUBLE });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`SameTray is open at ${site(hosts[0])}`));
