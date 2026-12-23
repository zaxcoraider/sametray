// Sends amounts to the encryption program, one job at a time, and closes it when idle to free memory.
import { fork } from 'node:child_process';

let child, idle;
let line = Promise.resolve();
let next = 0;

function start() {
  const env = { ...process.env };
  delete env.TEST_WALLETS;
  child = fork(new URL('./encrypt-worker.mjs', import.meta.url), { env });
  const mine = child;
  mine.on('exit', () => child === mine && (child = undefined));
}

function once(job) {
  clearTimeout(idle);
  if (!child) start();
  const worker = child;
  return new Promise((resolve, reject) => {
    const id = ++next;
    const finish = (f, v) => {
      clearTimeout(limit);
      worker.off('message', onMessage);
      worker.off('exit', onExit);
      idle = setTimeout(() => child?.kill(), 60_000);
      idle.unref();
      f(v);
    };
    const onMessage = (m) => m.id === id && (m.error ? finish(reject, new Error(m.error)) : finish(resolve, m));
    const onExit = () => finish(reject, new Error('The encryption program stopped.'));
    const limit = setTimeout(() => worker.kill(), 120_000);
    worker.on('message', onMessage);
    worker.on('exit', onExit);
    worker.send({ id, ...job, values: job.values.map(String) });
  });
}

/** Returns { encryptedValues, inputProof } for amounts only `contractAddress` can use, sent by `userAddress`. */
export function encrypt(values, contractAddress, userAddress) {
  const result = line.then(() => once({ values, contractAddress, userAddress }));
  line = result.catch(() => {});
  return result;
}
