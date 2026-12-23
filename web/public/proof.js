import { $, el } from '/ui.js';
import { compare } from '/check.js';

const proof = await (await fetch('/proof.json')).json();
const people = { student1: 'Student 1', student2: 'Student 2' };
const steps = [
  ['enroll', 'Join the meal plan'],
  ['deposit', 'Add own money'],
  ['setAidLimit', 'Set a secret aid limit'],
  ['grantAid', 'Receive the aid update'],
  ['pay', 'Pay $10'],
  ['refund', 'Get $5 back'],
  ['settle', 'Café collects the rest'],
];
const count = (n) => n.toLocaleString('en-US');
const scan = 'https://testnet.bscscan.com/';
// In the first run student 1 had no aid. In the second run the two students swapped.
const runs = (who) => (who === 'student1' ? [proof.normal, proof.swapped] : [proof.swapped, proof.normal]);
const hash = (run, who, step) => (step === 'grantAid' ? run.txs.both : run.txs[who])[step];

let who = 'student1',
  turn = 0;

function slip([step, title]) {
  const [without, withAid] = runs(who).map((r) => hash(r, who, step));
  const link = (h, text) => el('a', { href: scan + 'tx/' + h, target: '_blank', rel: 'noopener', textContent: text });
  const status = el('span', { className: 'status', textContent: 'Reading…' });
  const more = el('div');
  const node = el(
    'article',
    { className: 'slip' },
    el('div', { className: 'slip-top' }, el('span', { textContent: title }), status),
    el(
      'div',
      { className: 'slip-line' },
      el('span', { className: 'links' }, link(without, 'Without aid'), link(withAid, 'With aid')),
    ),
    more,
  );
  return { node, status, more, hashes: [without, withAid] };
}

function rawTable(c) {
  const [a, b] = c.records;
  return el(
    'details',
    {},
    el('summary', { textContent: `See all ${a.length} public entries` }),
    el(
      'div',
      { className: 'raw', tabIndex: 0 },
      el(
        'table',
        {},
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', { scope: 'col', textContent: 'Without aid' }),
            el('th', { scope: 'col', textContent: 'With aid' }),
          ),
        ),
        el(
          'tbody',
          {},
          ...Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
            el(
              'tr',
              { className: a[i] === b[i] ? '' : 'differs' },
              el('td', { textContent: a[i] ?? 'missing' }),
              el('td', { textContent: b[i] ?? 'missing' }),
            ),
          ),
        ),
      ),
    ),
  );
}

function feeText([a, b]) {
  if (a.charged === b.charged && a.clean === b.clean) return `Same network fee: ${count(a.charged)} gas.`;
  const both = `Network fee: ${count(a.charged)} and ${count(b.charged)} gas.`;
  return a.clean === b.clean
    ? `${both} The gap of ${count(Math.abs(a.charged - b.charged))} comes from random data or block position.`
    : `${both} We can't explain this gap.`;
}

async function check() {
  const mine = ++turn;
  $('again').disabled = true;
  $('result').className = 'note verdict';
  $('result').textContent = 'Reading the network…';
  const slips = steps.map(slip);
  $('steps').replaceChildren(...slips.map((s) => s.node));
  let same = 0,
    unread = 0;
  for (const s of slips) {
    let c;
    try {
      c = await compare(...s.hashes);
    } catch {
      /* handled below */
    }
    if (mine !== turn) return; // the visitor picked another student
    if (!c) {
      unread++;
      s.status.textContent = "Couldn't read";
      continue;
    }
    const ok = !c.differ.length && c.fees[0].clean === c.fees[1].clean;
    if (ok) same++;
    s.status.textContent = ok ? 'Same' : 'Different';
    s.status.classList.add(ok ? 'paid' : 'unpaid');
    s.more.append(el('p', { className: 'fee', textContent: feeText(c.fees) }), rawTable(c));
  }
  const different = steps.length - same - unread;
  $('result').classList.toggle('bad', different > 0);
  $('result').textContent = different
    ? `${different} of ${steps.length} steps look different. This could show who had aid.`
    : unread
      ? `${same} of ${steps.length} steps look the same. The network didn't answer for ${unread}. Press Check again.`
      : `All ${steps.length} steps look the same with and without aid.`;
  $('again').disabled = false;
}

function pick(next) {
  who = next;
  $('who').replaceChildren(
    ...Object.entries(people).map(([k, name]) => {
      const b = el('button', { type: 'button', textContent: name, onclick: () => pick(k) });
      b.setAttribute('aria-pressed', k === who);
      return b;
    }),
  );
  check();
}

$('when').textContent = new Date(proof.at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
$('run-a').href = scan + 'address/' + proof.normal.address;
$('run-b').href = scan + 'address/' + proof.swapped.address;
$('again').addEventListener('click', check);
pick(who);
