import { $, call, el, usd } from '/ui.js';
import { readPublic, records } from '/check.js';

const { rounds, lockTx } = await (await fetch('/guess.json')).json();
const scan = 'https://testnet.bscscan.com/tx/';
const coin = () => crypto.getRandomValues(new Uint8Array(1))[0] & 1;
let done = [];
let pair, sides;

function slip(key) {
  const r = rounds[pair];
  const link = (step, text) =>
    el('a', { href: scan + r[key].txs[step], target: '_blank', rel: 'noopener', textContent: text });
  const row = (name, value) =>
    el('div', { className: 'slip-line' }, el('span', { textContent: name }), el('span', { textContent: value }));
  const button = el('button', {
    type: 'button',
    className: 'main',
    textContent: `It was student ${key}`,
    onclick: () => guess(key),
  });
  const status = el('span', { className: 'status' });
  const node = el(
    'article',
    { className: 'slip', id: 'slip-' + key },
    el('div', { className: 'slip-top' }, el('span', { textContent: `Student ${key}` }), status),
    row('Lunch', usd(r.price)),
    row('Refund', usd(r.refund)),
    row('Paid with', 'Hidden'),
    row('Refunded to', 'Hidden'),
    el('div', { className: 'links' }, link('pay', 'Payment'), link('refund', 'Refund')),
    button,
  );
  return { node, button, status };
}

function show() {
  const left = rounds.map((_, i) => i).filter((i) => !done.includes(i) && i !== pair);
  // Once every pair is done, they can still be looked at again, but no longer count.
  const from = left.length ? left : rounds.map((_, i) => i).filter((i) => i !== pair);
  pair = from[crypto.getRandomValues(new Uint32Array(1))[0] % from.length];
  // Sides are swapped at random, so people who always pick the left one don't tilt the result.
  const keys = coin() ? ['A', 'B'] : ['B', 'A'];
  sides = Object.fromEntries(keys.map((k) => [k, slip(k)]));
  $('pair').replaceChildren(...keys.map((k) => sides[k].node));
  $('result').textContent = '';
  $('after').hidden = true;
  $('entries').open = false;
}

const freeze = (on) => Object.values(sides).forEach((s) => (s.button.disabled = on));
async function guess(pick) {
  freeze(true);
  const r = rounds[pair];
  let a;
  try {
    a = await call('/api/guess', { pair, pick });
  } catch (e) {
    $('result').textContent = e.message;
    return freeze(false);
  }
  done.push(pair);
  for (const [k, s] of Object.entries(sides)) {
    s.button.hidden = true;
    s.status.textContent = k === a.answer ? 'Had meal aid' : 'No aid';
  }
  $('result').textContent =
    pick === a.answer
      ? `Right, it was student ${a.answer}. Could you tell, or was it luck?`
      : `No, it was student ${a.answer}. Nothing public gave it away.`;
  const share = Math.round((a.right / a.guesses) * 100);
  $('totals').textContent =
    (a.guesses < 20
      ? `So far ${a.right} of ${a.guesses} guesses were right. That's too few to say much yet.`
      : `${a.right} of ${a.guesses} guesses were right, or ${share}%. A coin flip gets about 50%.`) +
    (a.counted ? '' : ' This one was not counted.');
  $('next').textContent = done.length < rounds.length ? 'Try another pair' : 'Look at one again';
  $('locked').textContent = 'Checking the locked answer…';
  $('after').hidden = false;
  const mine = pair;
  const text = await check(r, a).catch(() => "Couldn't reach the network to check the locked answer.");
  if (mine === pair) $('locked').textContent = text;
}

// Compares the answer with the copy published on the network before the lunches.
async function check(r, a) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(a.text)));
  const hash = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const [lock, first] = await Promise.all([readPublic(lockTx), readPublic(r.A.txs.enroll)]);
  const published = new TextDecoder().decode(
    Uint8Array.from(lock.tx.input.slice(2).match(/../g), (x) => parseInt(x, 16)),
  );
  const ok =
    a.text.startsWith(`SameTray pair ${rounds.indexOf(r) + 1}: student ${a.answer} had meal aid.`) &&
    published.includes(hash) &&
    BigInt(lock.receipt.blockNumber) < BigInt(first.receipt.blockNumber);
  return ok
    ? 'Checked in your browser: this answer was locked before the lunches happened.'
    : "This answer doesn't match the locked copy. Don't trust this result.";
}

// Both students' public records, side by side.
$('entries').addEventListener('toggle', async () => {
  if (!$('entries').open) return;
  const mine = pair;
  const r = rounds[pair];
  $('raw').replaceChildren();
  $('entries-note').textContent = 'Reading the network…';
  try {
    const steps = await Promise.all(
      [
        ['pay', 'Payment'],
        ['refund', 'Refund'],
      ].map(async ([step, title]) => {
        const [a, b] = await Promise.all(['A', 'B'].map((k) => readPublic(r[k].txs[step])));
        return { title, a: records(a), b: records(b), gas: [a, b].map((x) => Number(x.receipt.gasUsed)) };
      }),
    );
    if (mine !== pair) return;
    const cell = (tag, textContent) => el(tag, { textContent });
    $('raw').replaceChildren(
      ...steps.map((s) =>
        el(
          'div',
          { className: 'raw', tabIndex: 0 },
          el(
            'table',
            {},
            el('thead', {}, el('tr', {}, cell('th', `${s.title}, student A`), cell('th', `${s.title}, student B`))),
            el(
              'tbody',
              {},
              ...s.a.map((line, i) => el('tr', {}, cell('td', line), cell('td', s.b[i] ?? ''))),
              el('tr', {}, ...s.gas.map((g) => cell('td', `network fee ${g} gas`))),
            ),
          ),
        ),
      ),
    );
    $('entries-note').textContent =
      'Hidden values and addresses are shown as #1, #2 and so on. The order numbers differ because student A always ordered first. Fees can differ by a few gas because of where a payment lands in its block.';
  } catch {
    if (mine === pair) $('entries-note').textContent = "Couldn't read the network. Close this and open it again.";
  }
});

$('lock').href = scan + lockTx;
$('next').addEventListener('click', () => {
  show();
  $('ask').scrollIntoView({ block: 'start' });
});
done = (await call('/api/guess').catch(() => ({ done: [] }))).done;
show();
