// "Hide my internet address". Sends this page's own network calls through the Nym mixnet, so the services
// they reach see one of Nym's shared exits instead of the visitor's address.
// There is no quiet fallback: once this is on, a call that can't go through Nym fails.
// Not covered: loading this page and the files below, and anything the wallet app sends by itself.
import { mixFetch, setupMixTunnel } from '@nymproject/mix-fetch';

const KEYS = 'https://relayer.testnet.zama.org/v2/keyurl';
const SEPOLIA = 'https://ethereum-sepolia-rpc.publicnode.com';
const local = ['localhost', '127.0.0.1'].includes(location.hostname); // Nym can't reach your own computer
const native = window.fetch.bind(window);
const saved = new Map(); // public files fetched openly beforehand, the same for everyone
const seen = new Map(); // host -> what happened to each call, for the report
let canteen = '';

const count = (host, how, ms) => {
  const h = seen.get(host) ?? { nym: 0, direct: 0, blocked: 0, failed: 0, times: [] };
  h[how]++;
  if (ms !== undefined) h.times.push(ms);
  seen.set(host, h);
};
/** Every service this page has called since the switch was turned on. */
export const report = () => [...seen].map(([host, h]) => ({ host, ...h }));

// Encrypted amounts are big, and Nym sends at a steady pace, so one takes about 15 seconds. Two at once slow each
// other down, and a call we give up on keeps going inside Nym. So big ones wait their turn and get plenty of time.
const BIG = 10_000; // bytes
let line = Promise.resolve();
const inTurn = (job) => {
  const mine = line.then(job);
  line = mine.catch(() => {});
  return mine;
};

async function routed(input, init = {}) {
  if (typeof input !== 'string' && !(input instanceof URL)) throw new TypeError('This call cannot go through Nym.');
  const url = new URL(input, location.href);
  if (url.protocol === 'data:' || url.protocol === 'blob:') return native(input, init); // never leaves the device
  if (saved.has(url.href)) return new Response(saved.get(url.href).slice(0));
  const ours = url.origin === location.origin;
  // Cookies don't travel through Nym, so our own server gets the canteen's secret number in a header.
  const headers = ours ? { ...init.headers, 'x-canteen': canteen } : init.headers;
  if (ours && local) {
    count(url.host, 'direct');
    return native(url, { ...init, headers });
  }
  // Requests sometimes get lost on the way, so each try has a time limit. Orders and refunds are never
  // repeated, because the first one may have arrived. Everything else is harmless to ask twice.
  const once = ours && (init.method ?? 'GET') !== 'GET' && url.pathname !== '/api/join';
  const big = (init.body?.length ?? init.body?.byteLength ?? 0) > BIG;
  const limit = big ? 90_000 : once ? 60_000 : seen.get(url.host)?.nym ? 20_000 : 35_000;
  for (let left = once ? 1 : big ? 2 : 3; ; left--) {
    let start = performance.now();
    try {
      const go = () => {
        start = performance.now();
        return within(limit, () => mixFetch(url.href, { ...init, headers }));
      };
      const r = await (big ? inTurn(go) : go());
      count(url.host, 'nym', performance.now() - start);
      return r;
    } catch (e) {
      count(url.host, 'failed');
      if (init.signal?.aborted) throw e;
      if (left > 1) continue;
      throw new Error(
        once
          ? 'No answer through Nym. It may still have worked, so check before trying again.'
          : 'Nym stopped answering. Refresh the page to try again.',
        { cause: e },
      );
    }
  }
}
const within = (ms, job) => {
  let timer;
  const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error('No answer in time')), ms)));
  return Promise.race([job(), late]).finally(() => clearTimeout(timer));
};

// Catches calls that would skip Nym. The browser itself enforces this too, see `lock`.
function guard() {
  window.fetch = routed;
  const refuse = (url) => {
    count(new URL(url, location.href).host, 'blocked');
    throw new Error('Blocked: this call would have shown your internet address.');
  };
  XMLHttpRequest.prototype.open = (_, url) => refuse(url);
  navigator.sendBeacon = (url) => refuse(url);
  window.WebSocket = class {
    constructor(url) {
      refuse(url);
    }
  };
  window.EventSource = class {
    constructor(url) {
      refuse(url);
    }
  };
}
// From here on the browser refuses direct calls to every service, ours included. Only Nym's own entry
// points stay reachable. `onblocked` counts anything the browser stopped.
function lock() {
  document.addEventListener('securitypolicyviolation', (e) => {
    if (e.effectiveDirective === 'connect-src') count(new URL(e.blockedURI, location.href).host, 'blocked');
  });
  document.head.append(
    Object.assign(document.createElement('meta'), {
      httpEquiv: 'Content-Security-Policy',
      content: `connect-src ${local ? "'self' " : ''}data: blob: wss: https://validator.nymtech.net`,
    }),
  );
}

let turning;
/** Connects to Nym and moves this visitor to a new canteen, opened through it. Works once per page load. */
export const hideAddress = (say, onSafe) => (turning ??= turnOn(say, onSafe));
async function turnOn(say, onSafe) {
  say('Getting public files first…');
  const list = await native(KEYS).then((r) => r.arrayBuffer());
  saved.set(KEYS, list);
  const { fheKeyInfo, crs } = JSON.parse(new TextDecoder().decode(list)).response;
  const urls = [...fheKeyInfo.map((k) => k.fhePublicKey), ...Object.values(crs)].flatMap((x) => x.urls);
  await Promise.all(
    urls.map(async (u) => {
      const r = await native(u);
      if (!r.ok) throw new Error('A public file did not load.');
      saved.set(new URL(u).href, await r.arrayBuffer());
    }),
  );
  const before = (await native('/api/ip').then((r) => r.json())).address;
  say('Connecting to Nym, about 10 seconds…');
  await setupMixTunnel(); // Nym's own settings, so its fake traffic and random timing stay on
  guard();
  lock();
  onSafe(); // from here on every call goes through Nym, so slow preparation can start
  say('Opening a new canteen through Nym, about 20 seconds…');
  const fresh = await window.fetch('/api/fresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"private":true}',
  });
  const answer = await fresh.json();
  if (!fresh.ok) throw Object.assign(new Error(answer.error), { ours: true }); // Nym worked, our server said no
  canteen = answer.canteen;
  const after = (await window.fetch('/api/ip').then((r) => r.json())).address;
  // The first call to each service is the slow one, so make it now.
  const ask = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}';
  window.fetch(KEYS + '#warm').catch(() => {});
  window.fetch(SEPOLIA, { method: 'POST', headers: { 'content-type': 'application/json' }, body: ask }).catch(() => {});
  return { before, after };
}
