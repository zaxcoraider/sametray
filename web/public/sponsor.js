import { $, call, el, toCents, usd } from '/ui.js';

const students = { student1: 'Maya', student2: 'Leo' };
const button = $('give').querySelector('button');
let busy = false;

const addAmounts = (people) =>
  $('amounts').append(
    ...Object.entries(people).map(([role, name]) => {
      const input = el('input', { id: 'aid-' + role, inputMode: 'decimal', autocomplete: 'off', value: '0.00' });
      return el(
        'div',
        { className: 'amount' },
        el('label', { htmlFor: input.id, textContent: name }),
        el('div', { className: 'money' }, el('span', { textContent: '$', ariaHidden: 'true' }), input),
      );
    }),
  );
addAmounts(students);

function note(text = '', bad = false) {
  $('give-note').textContent = text;
  $('give-note').classList.toggle('bad', bad);
}

function roundSlip(r) {
  const when = new Date(r.at).toLocaleString([], {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  return el(
    'article',
    { className: 'slip' },
    el(
      'div',
      { className: 'slip-top' },
      el('span', { textContent: when }),
      el('a', {
        href: 'https://testnet.bscscan.com/tx/' + r.hash,
        target: '_blank',
        rel: 'noopener',
        textContent: 'Public record',
      }),
    ),
    el(
      'table',
      { className: 'split' },
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          el('td'),
          el('th', { scope: 'col', textContent: 'You see' }),
          el('th', { scope: 'col', textContent: 'Public sees' }),
        ),
      ),
      el(
        'tbody',
        {},
        ...r.gifts.map((g) =>
          el(
            'tr',
            {},
            el('th', { scope: 'row', textContent: g.name }),
            el('td', { textContent: usd(g.amount) }),
            el('td', { textContent: 'Updated' }),
          ),
        ),
      ),
    ),
  );
}

let seen = '';
async function refresh() {
  let d;
  try {
    d = await call('/api/sponsor');
  } catch (e) {
    if (!seen) note(e.message, true);
    return;
  }
  if (!seen) note();
  $('contract').href = 'https://testnet.bscscan.com/address/' + d.address;
  if (d.guest && !students.guest) {
    students.guest = 'You (own wallet)';
    addAmounts({ guest: students.guest });
  }
  button.disabled = busy || d.fund === null;
  const now = JSON.stringify(d);
  if (now === seen) return;
  seen = now;
  $('fund').textContent = d.fund === null ? '…' : usd(d.fund);
  $('rounds').replaceChildren(
    ...(d.rounds.length
      ? d.rounds.map(roundSlip)
      : [
          el('p', {
            className: 'empty',
            textContent: 'No aid given from this screen yet. Enter the amounts and press Give aid.',
          }),
        ]),
  );
}

$('give').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  const amounts = {};
  for (const [role, name] of Object.entries(students)) {
    const cents = toCents($('aid-' + role).value);
    if (Number.isNaN(cents)) return note(`Enter ${name}'s amount like 5.00, or 0.00 for no aid.`, true);
    amounts[role] = cents;
  }
  busy = button.disabled = true;
  note('Hiding the amounts and sending, about 25 seconds…');
  try {
    await call('/api/aid', { amounts });
    for (const role of Object.keys(amounts)) $('aid-' + role).value = '0.00';
    note('Aid given. Every student was updated together.');
  } catch (err) {
    note(err.message, true);
  }
  busy = false;
  await refresh();
});
(async function loop() {
  if (!document.hidden) await refresh();
  setTimeout(loop, 1500);
})();
