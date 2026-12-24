// The site's pages and their security rules. Used by our own server and by the copy on Vercel.
import { extname } from 'node:path';
import { NODES } from './public/check.js';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};
/** Web address -> file, relative to this folder. */
export const files = {
  '/': 'public/index.html',
  '/sponsor': 'public/sponsor.html',
  '/proof': 'public/proof.html',
  '/guess': 'public/guess.html',
  '/guess.json': '../results/guess.json', // the lunches and the locked answers, never the answers
  '/proof.json': '../results/testnet-token.json', // public addresses and transaction hashes only
};
for (const f of [
  'style.css',
  'ui.js',
  'app.js',
  'replay.js',
  'sponsor.js',
  'proof.js',
  'guess.js',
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

export function headersFor(path) {
  // These pages read the network themselves, so the visitor doesn't have to trust this server.
  const connect = ['/proof', '/guess'].includes(path)
    ? `; connect-src 'self' ${NODES.join(' ')}`
    : path === '/'
      ? WALLET
      : '';
  return {
    'content-type': types[extname(files[path])],
    'content-security-policy': `default-src 'self'; frame-ancestors 'none'${connect}`,
    'x-content-type-options': 'nosniff',
    // Lets the browser hide amounts on several processor cores at once, which is much faster.
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
  };
}
