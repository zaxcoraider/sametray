// Builds the two large browser parts. Each is loaded only when a visitor asks for it.
import { build } from 'esbuild';
const all = { bundle: true, format: 'esm', external: ['node:url'], logLevel: 'warning' };
await Promise.all([
  build({ ...all, entryPoints: ['web/wallet/index.js'], outfile: 'web/public/wallet.bundle.js', minify: true }),
  build({ ...all, entryPoints: ['web/wallet/nym.js'], outfile: 'web/public/nym.bundle.js' }),
]);
