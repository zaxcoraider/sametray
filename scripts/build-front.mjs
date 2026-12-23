// Collects the pages for Vercel in web/front/. Vercel shows them and passes /api calls to our own server.
// Usage: node scripts/build-front.mjs <our server's web address>
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { files, headersFor } from '../web/pages.mjs';

const back = process.argv[2];
if (!/^[\w.-]+$/.test(back ?? '')) throw new Error('Give the address of our server, like app.example.com');
const out = new URL('../web/front/', import.meta.url);
mkdirSync(out, { recursive: true });

const pages = Object.entries(files).map(([path, file]) => {
  const name = file.startsWith('public/') ? file.slice(7) : path.slice(1);
  copyFileSync(new URL('../web/' + file, import.meta.url), new URL(name, out));
  return { src: `^${path.replaceAll('.', '\\.')}$`, dest: '/' + name, headers: headersFor(path) };
});
const api = {
  src: '^/api/(.*)$',
  dest: `https://${back}/api/$1`,
  // Proves to our server that the call came through this site, so it can trust the visitor address Vercel adds.
  transforms: [
    {
      type: 'request.headers',
      op: 'set',
      target: { key: 'x-front-secret' },
      args: '$FRONT_SECRET',
      env: ['FRONT_SECRET'],
    },
  ],
};
const nothingElse = { src: '^/.*$', status: 404 };
writeFileSync(
  new URL('vercel.json', out),
  JSON.stringify({ framework: null, routes: [api, ...pages, nothingElse] }, null, 2),
);
