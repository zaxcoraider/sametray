// Creates throwaway TESTNET wallets. Keys stay in .secrets/ (gitignored) and are never printed.
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const file = new URL('../.secrets/wallets.json', import.meta.url);
if (existsSync(file)) {
  console.error('wallets.json already exists, not overwriting');
  process.exit(1);
}
const roles = [
  'sponsor',
  'cashierA',
  'cashierB',
  'student1',
  'student2',
  'student3',
  'student4',
  'student5',
  'student6',
  'outsider',
];
const out = {};
for (const r of roles) {
  const key = generatePrivateKey();
  out[r] = { address: privateKeyToAccount(key).address, key };
}
mkdirSync(new URL('.', file), { recursive: true, mode: 0o700 });
writeFileSync(file, JSON.stringify(out, null, 2), { mode: 0o600, flag: 'wx' });
for (const r of roles) console.log(r.padEnd(9), out[r].address);
