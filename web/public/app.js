import { $, call, el, toCents, usd } from '/ui.js';
import { load, STEPS } from '/replay.js';

let buyer, phone;
let own; // the wallet code, loaded only when someone chooses "My wallet" because it is large
let nym; // "Hide my internet address", loaded only if someone turns it on
let hiding = null; // the address our server saw before and after
const students = { student1: 'Maya', student2: 'Leo' };
const busy = new Set(); // order actions in progress, so a redraw keeps their buttons disabled
const typed = {}; // refund amounts being typed
const last = {};
let recording,
  step = 0; // the recorded lunch: which step is on screen, or 0 when the screen is live
const shown = () => (step ? recording.steps[step - 1] : last);

// When each private number started opening, so a long wait can be explained instead of looking broken.
const opening = {};
const isSlow = (key) => key in opening && Date.now() - opening[key] > (hiding ? 90_000 : 30_000);
function timeOpening(key, stuck) {
  if (stuck) opening[key] ??= Date.now();
  else delete opening[key];
  return isSlow(key);
}
const slowNote = (sent) =>
  el(
    'p',
    { className: 'slow' },
    `Zama’s test network seems slow right now. ${sent} This page keeps trying. Meanwhile, `,
    el('a', { href: '#recorded', textContent: 'watch a recorded lunch' }),
    '.',
  );

const timers = {};
function note(where, text = '', bad = false, keep = false) {
  const n = $(where + '-note');
  n.textContent = text;
  n.classList.toggle('bad', bad);
  clearTimeout(timers[where]);
  if (text && !keep) timers[where] = setTimeout(() => (n.textContent = ''), bad ? 10000 : 6000);
}
async function act(where, key, working, done, path, body) {
  if (busy.has(key)) return;
  busy.add(key);
  note(where, working, false, true);
  draw();
  try {
    await (typeof path === 'function' ? path() : call(path, body));
    note(where, done);
  } catch (e) {
    note(where, e.message, true);
  }
  busy.delete(key);
  await refresh();
}

function choices(box, people, current, pick) {
  box.replaceChildren(
    ...Object.entries(people).map(([k, name]) => {
      const b = el('button', { type: 'button', textContent: name, onclick: () => pick(k) });
      b.setAttribute('aria-pressed', k === current);
      return b;
    }),
  );
}

const tillWords = {
  waiting: 'Waiting for payment',
  checking: 'Checking payment, about 10 seconds',
  paid: 'Paid',
  unpaid: 'Not paid',
};
function tillSlip(o) {
  const left = o.price - o.refunded,
    key = 'till' + o.id,
    slip = el('article', { className: 'slip' });
  slip.append(
    el(
      'div',
      { className: 'slip-top' },
      el('span', { textContent: `Order ${o.id}, ${o.name}` }),
      el('span', { textContent: usd(o.price) }),
    ),
  );
  const state = !o.recorded && isSlow(key) ? 'Still checking payment' : tillWords[o.status];
  const word = o.refunded ? `${state}, ${usd(o.refunded)} refunded` : state;
  const line = el(
    'div',
    { className: 'slip-line' },
    el('span', { className: 'status ' + o.status, textContent: o.settled ? word + ', collected' : word }),
  );
  if (o.status === 'paid' && !o.settled && !o.recorded) {
    if (left > 0.001) {
      const input = el('input', {
        inputMode: 'decimal',
        autocomplete: 'off',
        // $7 of a $10 lunch, so one refund usually shows both own money and aid coming back.
        value: typed[o.id] ?? Math.min(o.price * 0.7, left).toFixed(2),
        oninput: (e) => (typed[o.id] = e.target.value),
      });
      input.id = 'refund-' + o.id;
      input.setAttribute('aria-label', `Refund amount for order ${o.id}`);
      const form = el(
        'form',
        {
          className: 'refund',
          onsubmit: (e) => {
            e.preventDefault();
            const cents = toCents(input.value);
            if (!cents) return note('till', 'Enter a refund amount like 5.00.', true);
            delete typed[o.id];
            act(
              'till',
              key,
              `Refunding ${usd(cents / 100)}…`,
              `Refunded ${usd(cents / 100)} on order ${o.id}.`,
              '/api/refund',
              { id: o.id, cents },
            );
          },
        },
        el('div', { className: 'money' }, el('span', { textContent: '$', ariaHidden: 'true' }), input),
        el('button', { textContent: 'Refund', disabled: busy.has(key) }),
      );
      line.append(form);
    }
    if (left > 0.001 && Date.now() > o.closesAt + 3000)
      line.append(
        el('button', {
          type: 'button',
          className: 'collect',
          textContent: `Collect ${usd(left)}`,
          disabled: busy.has(key),
          onclick: () =>
            act('till', key, 'Collecting…', `Collected ${usd(left)} from order ${o.id}.`, '/api/settle', { id: o.id }),
        }),
      );
  }
  slip.append(line);
  // The same line for everyone who paid: this is the one thing the till is never told.
  if (o.status === 'paid')
    slip.append(
      el(
        'p',
        { className: 'untold' },
        el('span', { textContent: 'Did meal aid help pay?' }),
        el('strong', { textContent: 'The till can’t tell' }),
      ),
    );
  if (!o.recorded && isSlow(key)) slip.append(slowNote('The payment was sent, and nothing is lost.'));
  return slip;
}

function phoneSlip(o) {
  const slip = el('article', { className: 'slip' }),
    key = 'phone' + o.id;
  slip.append(
    el(
      'div',
      { className: 'slip-top' },
      el('span', { textContent: `Order ${o.id}` }),
      el('span', { textContent: usd(o.price) }),
    ),
  );
  if (o.recorded && o.status === 'waiting') slip.append(el('p', { textContent: 'Ready to pay.' }));
  else if (o.status === 'waiting') {
    const who = phone;
    slip.append(
      el('button', {
        type: 'button',
        className: 'main',
        textContent: `Pay ${usd(o.price)}`,
        disabled: busy.has(key),
        onclick: () =>
          who === 'guest'
            ? act('phone', key, own.here() ? 'Paying…' : 'Confirm the payment in your wallet…', 'Payment sent.', () =>
                own.pay(last.till.address, o.id),
              )
            : act('phone', key, 'Paying…', 'Payment sent.', '/api/pay', { student: who, id: o.id }),
      }),
    );
  } else if (o.status === 'unpaid')
    slip.append(el('p', { className: 'status unpaid', textContent: 'Not enough money. Nothing was taken.' }));
  else if (o.status === 'locked')
    slip.append(el('p', { textContent: 'Locked. Open your receipts above to read this one.' }));
  else if (!o.recorded && isSlow(phone + o.id))
    slip.append(slowNote(`The ${o.refunded ? 'refund' : 'payment'} was sent, and nothing is lost.`));
  else if (o.status === 'checking' || !o.from)
    slip.append(
      el('p', {
        textContent: o.refunded
          ? 'Adding the refund to your private receipt, about 10 seconds…'
          : 'Opening your private receipt, about 10 seconds…',
      }),
    );
  else {
    const row = (name, v, cls = '') =>
      el(
        'tr',
        { className: cls },
        el('th', { scope: 'row', textContent: name }),
        el('td', { textContent: usd(v.own) }),
        el('td', { textContent: usd(v.aid) }),
      );
    slip.append(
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
            el('th', { scope: 'col', textContent: 'My money' }),
            el('th', { scope: 'col', textContent: 'Meal aid' }),
          ),
        ),
        el('tbody', {}, row('Paid with', o.from), o.refunded ? row('Refunded to', o.back, 'back') : null),
      ),
      el('p', {
        className: 'why',
        textContent: 'Your own money comes back first. The rest returns to meal aid. The cashier can’t see this.',
      }),
    );
  }
  return slip;
}

// The steps a visitor's own wallet goes through: connect, join, choose, open.
let walletStep = '';
// A different suggestion for everyone, made in this browser, so the usual choice can't be guessed.
const suggest = (from, to) => (from + (crypto.getRandomValues(new Uint32Array(1))[0] % (to - from + 1))).toFixed(2);
function drawWallet() {
  const box = $('wallet');
  if (step) {
    box.replaceChildren();
    walletStep = '';
    $('whose').textContent =
      `${students[phone]} is pretend, so we opened these with their key. The cashier’s key can’t.`;
    $('balances').hidden = $('phone-orders').hidden = false;
    return;
  }
  const mine = phone === 'guest';
  const s = last.guest,
    guest = last.till?.guest,
    contract = last.till?.address;
  const joined = mine && guest?.joined && own?.account() === guest.address;
  $('whose').textContent = !mine
    ? `${students[phone]} is pretend, so our server holds this key and could open these receipts.` +
      (s?.limit ? ` Secret limit: at most ${usd(s.limit)} of aid per lunch, so the sponsor can’t be sure either.` : '')
    : joined && s?.ready
      ? `Your key stays in ${own.here() ? 'this browser' : 'your wallet'}. Private numbers are opened on this device only.`
      : '';
  $('balances').hidden = mine && !(joined && s?.ready && !s.locked);
  $('phone-orders').hidden = mine && !(joined && s?.ready);
  const stage = !mine
    ? ''
    : !own
      ? 'loading'
      : !own.account()
        ? 'connect' + own.wallets().length
        : !joined
          ? guest?.joined || (guest && guest.address !== own.account())
            ? 'other'
            : 'join'
          : !s
            ? 'loading'
            : !s.ready
              ? 'setup'
              : s.locked
                ? 'unlock'
                : 'open' + s.limit;
  const now = stage + own?.account() + Boolean(hiding) + busy.has('wallet');
  if (now === walletStep) return; // so a redraw never wipes what someone is typing
  walletStep = now;
  const text = (t) => el('p', { textContent: t });
  const button = (label, onclick) =>
    el('button', { type: 'button', className: 'main', textContent: label, disabled: busy.has('wallet'), onclick });
  const go = (working, done, job) => act('phone', 'wallet', working, done, job);
  const say = (t) => note('phone', t, false, true);
  if (stage === 'loading') box.replaceChildren(text('Loading the wallet part…'));
  else if (stage.startsWith('connect'))
    box.replaceChildren(
      text('Pay from your own wallet. We never see your key, or how your lunch was paid for.'),
      ...(hiding ? [] : [hideOffer(button, go, say)]),
      button(!hiding && own.hasTestWallet() ? 'Use my test wallet' : 'Make a test wallet here', () => {
        own.useTestWallet(Boolean(hiding));
        note('phone', 'Your test wallet is ready.');
        refresh();
      }),
      el('p', {
        className: 'hint',
        textContent: hiding
          ? 'No app needed. It’s new, its payments go through Nym too, and it’s gone when you close or refresh this page.'
          : 'No app needed. The key is made and kept in this browser. Use it for test money only.',
      }),
      ...own
        .wallets()
        .map((x) =>
          button(`Connect ${x.name}`, () =>
            go('Waiting for your wallet…', 'Wallet connected.', () => own.connect(x.provider, refresh)),
          ),
        ),
      hiding && own.wallets().length
        ? el('p', { className: 'hint', textContent: 'A wallet app sends payments itself, so those skip Nym.' })
        : '',
    );
  else if (stage === 'other')
    box.replaceChildren(
      text('Another wallet joined this canteen. Switch back to it in your wallet, or press Start fresh below.'),
    );
  else if (stage === 'join')
    box.replaceChildren(
      text(
        'Join as a student and get $40 of test money, $8 of meal aid, and test BNB for fees. It is all free and worth nothing.',
      ),
      text(
        own.here()
          ? 'Your test wallet’s address will be public on the test network.'
          : 'Your wallet address will be public on the test network, so use one you don’t mind showing.',
      ),
      button('Join this canteen', () =>
        go('Adding you to the canteen, about 20 seconds…', 'You joined.', () =>
          call('/api/join', { address: own.account() }),
        ),
      ),
    );
  else if (stage === 'setup') {
    const field = (id, label, value, hint) => [
      el('label', { htmlFor: id, textContent: label }),
      el(
        'div',
        { className: 'money' },
        el('span', { textContent: '$', ariaHidden: 'true' }),
        el('input', { id, inputMode: 'decimal', autocomplete: 'off', value }),
      ),
      el('p', { className: 'hint', textContent: hint }),
    ];
    const form = el(
      'form',
      {
        className: 'setup',
        onsubmit: (e) => {
          e.preventDefault();
          const put = toCents($('put').value);
          const most = $('most').value.trim() === '' ? null : toCents($('most').value);
          if (!put || put > 4000) return note('phone', 'Enter an amount between $0.01 and $40.', true);
          if (Number.isNaN(most)) return note('phone', 'Enter a limit like 5.00, or leave it empty.', true);
          const mineHere = own.here();
          go('Getting ready…', mineHere ? 'All set.' : 'All set. Open your receipts next.', async () => {
            await own.setUp(contract, put, most, say);
            if (mineHere) await own.unlock(contract); // nothing to confirm, so save a step
          });
        },
      },
      ...field('put', 'Money to put in', suggest(15, 35), 'Part of your $40. Nobody else can see how much.'),
      ...field(
        'most',
        'Most aid each lunch may use',
        suggest(2, 7),
        'Your secret. Without a limit, whoever gave you aid could work out when you used it. Leave empty for no limit.',
      ),
      el('button', { className: 'main', textContent: 'Set up privately', disabled: busy.has('wallet') }),
    );
    box.replaceChildren(form);
  } else if (stage === 'unlock')
    box.replaceChildren(
      text(
        own.here()
          ? 'This lets the page read your private numbers. It’s free.'
          : 'Your wallet will ask you to sign. It’s free, and it lets this page read your private numbers.',
      ),
      button('Open my receipts', () =>
        go(own.here() ? 'Opening…' : 'Sign in your wallet…', 'Opening, about 10 seconds.', () => own.unlock(contract)),
      ),
    );
  else if (stage.startsWith('open'))
    box.replaceChildren(
      ...(s.limit === null
        ? []
        : [
            el('p', {
              className: 'hint',
              textContent:
                s.limit === 'none'
                  ? 'Your secret aid limit: none. Your sponsor could work out when you use aid.'
                  : `Your secret aid limit: ${usd(s.limit)} for each lunch.`,
            }),
          ]),
    );
  else box.replaceChildren();
}

function hideOffer(button, go, say) {
  const b = button('Hide my internet address first', () =>
    go('Loading Nym…', 'Your address is hidden. Now choose a wallet.', async () => {
      nym = await import('/nym.bundle.js');
      try {
        hiding = await nym.hideAddress(say, own.warmUp);
      } catch (e) {
        console.error(e);
        if (e.ours) throw e;
        throw new Error('Nym did not connect. Refresh the page to try again or to carry on without it.');
      }
      for (const k of Object.keys(last)) delete last[k];
    }),
  );
  b.classList.remove('main');
  return el(
    'div',
    { className: 'offer' },
    b,
    el('p', {
      className: 'hint',
      textContent:
        'Optional and much slower: a whole lunch takes about 3 minutes. Uses the Nym network and starts a new canteen. It doesn’t cover a wallet app, or the page you already loaded.',
    }),
  );
}

// What went through Nym and what didn't, counted in this browser.
function drawReport() {
  const box = $('report');
  box.hidden = !hiding;
  if (!hiding) return;
  const cell = (tag, t) => el(tag, { textContent: t });
  const middle = (t) => (t.length ? (t.toSorted((a, b) => a - b)[t.length >> 1] / 1000).toFixed(1) + ' s' : '');
  const same = hiding.before === hiding.after;
  $('report-ip').textContent = same
    ? 'This copy runs on your own computer, so its own calls don’t use Nym.'
    : `Our server saw ${hiding.before} before. Now it sees ${hiding.after}, a Nym exit shared with other people.`;
  $('report-wallet').textContent = own?.here()
    ? 'Your test wallet’s payments are included above.'
    : 'A wallet app sends payments through its own servers, which see your real address.';
  $('report-rows').replaceChildren(
    ...nym
      .report()
      .map((r) =>
        el(
          'tr',
          {},
          cell('th', r.host),
          ...[r.nym, r.direct, r.blocked, r.failed, middle(r.times)].map((v) => cell('td', String(v))),
        ),
      ),
  );
}

// The strip above the tray: offers the recorded lunch, then explains each step of it.
function drawGuide() {
  const box = $('guide');
  box.hidden = !step && (Boolean(hiding) || Boolean(last.till?.orders.length));
  $('new-order').hidden = $('fresh').parentNode.hidden = Boolean(step);
  const key = String(step);
  if (box.dataset.step === key) return; // keeps the focus on the button
  const had = box.contains(document.activeElement);
  box.dataset.step = key;
  box.classList.toggle('playing', step > 0);
  const button = (textContent, onclick, className = '') =>
    el('button', { type: 'button', textContent, onclick, className });
  if (!step)
    box.replaceChildren(
      el(
        'p',
        {},
        el('strong', { textContent: 'New here? ' }),
        'See a real lunch and refund in four steps, with no waiting.',
      ),
      el(
        'div',
        { className: 'guide-buttons' },
        button('Watch a recorded lunch', () => play(1)),
      ),
    );
  else {
    const { title, text } = STEPS[step - 1];
    const end = step === STEPS.length;
    box.replaceChildren(
      el(
        'div',
        {},
        el('p', {
          className: 'guide-label',
          textContent: `Recorded ${recording.date}, step ${step} of ${STEPS.length}`,
        }),
        el('p', {}, el('strong', { textContent: title + ' ' }), text),
        end
          ? el(
              'p',
              { className: 'links' },
              ...recording.links.map((l) => el('a', { ...l, target: '_blank', rel: 'noopener' })),
            )
          : null,
      ),
      el(
        'div',
        { className: 'guide-buttons' },
        step > 1 ? button('Back', () => play(step - 1), 'quiet') : null,
        end ? null : button('Next', () => play(step + 1)),
        button(end ? 'Try it live' : 'Stop', () => play(0), end ? '' : 'quiet'),
      ),
    );
    if (had) box.querySelector('.guide-buttons button:not(.quiet)').focus({ preventScroll: true });
  }
}

async function play(next) {
  if (next && !recording) {
    try {
      recording = await load();
    } catch {
      return note('till', 'The recording did not load. Try again.', true);
    }
  }
  const was = step;
  step = next;
  if (!step && location.hash === '#recorded') history.replaceState(null, '', location.pathname);
  if (step && !was) $('guide').scrollIntoView({ block: 'nearest' });
  note('till');
  if (Boolean(was) !== Boolean(step) || step) pickPhone('student2');
}

function draw() {
  drawGuide();
  drawWallet();
  const { till } = shown();
  const focus = document.activeElement?.id,
    at = document.activeElement?.selectionStart;
  if (till)
    $('till-orders').replaceChildren(
      ...(till.orders.length
        ? till.orders.map(tillSlip)
        : [
            el('p', {
              className: 'empty',
              textContent:
                'Start here: press Create order. Then pay on the student phone, and come back to give a refund.',
            }),
          ]),
    );
  const s = shown()[phone];
  $('own').textContent = s?.own == null ? '…' : usd(s.own);
  $('aid').textContent = s?.aid == null ? '…' : usd(s.aid);
  if (s)
    $('phone-orders').replaceChildren(
      ...(s.orders.length
        ? s.orders.map(phoneSlip)
        : [
            el('p', {
              className: 'empty',
              textContent:
                phone === 'guest'
                  ? 'No orders yet. Choose You at the till and create one.'
                  : `${s.name} has no orders. Create one at the till.`,
            }),
          ]),
    );
  else $('phone-orders').replaceChildren();
  if (focus?.startsWith('refund-') && $(focus)) {
    $(focus).focus();
    $(focus).setSelectionRange(at, at);
  }
  $('new-order').querySelector('.main').disabled = busy.has('new');
}

let seen = '';
async function refresh() {
  if (step) return;
  drawReport();
  const who = phone;
  try {
    const [till, student] = await Promise.all([
      call('/api/till'),
      who === 'guest' ? undefined : call('/api/student?who=' + who),
    ]);
    if (!last.till) note('till');
    last.till = till;
    if (Boolean(students.guest) !== Boolean(till.guest?.joined)) {
      if (till.guest?.joined) students.guest = 'You';
      else delete students.guest;
      if (!students[buyer]) buyer = 'student2';
      pickBuyer(buyer);
    }
    if (student) last[who] = student;
    // Read straight from the network and opened in this browser. Our server isn't asked.
    else if (own?.account() && own.account() === till.guest?.address && till.guest.joined) {
      const me = own.account();
      const seen = await own.view(
        till.address,
        till.orders.filter((o) => o.mine),
      );
      if (own.account() === me) last.guest = seen;
    } else delete last.guest;
    $('contract').href = 'https://testnet.bscscan.com/address/' + till.address;
  } catch (e) {
    if (!last.till && !step) note('till', e.message, true, true);
    return;
  }
  if (step) return; // the recording started while we were asking
  const late = [
    ...last.till.orders.map((o) => timeOpening('till' + o.id, o.status === 'checking')),
    ...(last[who]?.orders ?? []).map((o) =>
      timeOpening(who + o.id, o.status === 'checking' || (o.status === 'paid' && !o.from)),
    ),
  ];
  const now = JSON.stringify([
    last,
    late,
    phone,
    own?.account(),
    own?.wallets().length,
    [...busy],
    last.till.orders.map((o) => Date.now() > o.closesAt + 3000),
  ]);
  if (now !== seen) {
    seen = now;
    draw();
  }
}

buyer = phone = 'student2'; // Leo has aid, so the first lunch shows what the app does
const pickBuyer = (k) => {
  buyer = k;
  choices($('buyers'), students, buyer, pickBuyer);
};
const pickPhone = (k) => {
  phone = k;
  note('phone');
  const people = { student1: 'Maya', student2: 'Leo', ...(step ? {} : { guest: 'My wallet' }) };
  choices($('people'), people, phone, pickPhone);
  if (k === 'guest' && !own)
    import('/wallet.bundle.js').then(
      (m) => {
        own = m;
        refresh();
      },
      () => note('phone', 'The wallet part did not load. Refresh the page to try again.', true, true),
    );
  draw();
  refresh();
};
pickBuyer(buyer);
pickPhone(phone);
$('new-order').addEventListener('submit', (e) => {
  e.preventDefault();
  const cents = toCents($('price').value);
  if (!cents) return note('till', 'Enter a price like 10.00.', true);
  const name = students[buyer],
    who = buyer;
  act(
    'till',
    'new',
    buyer === 'guest' ? 'Creating your order…' : `Creating ${name}'s order…`,
    `Order ready. ${name} can pay now.`,
    '/api/order',
    {
      student: who,
      cents,
    },
  ).then(() => {
    if (phone !== who) pickPhone(who);
    // On a phone the two screens are stacked, so bring the Pay button into view.
    if (matchMedia('(max-width: 62rem)').matches) $('phone-title').scrollIntoView({ block: 'start' });
  });
});
$('fresh').addEventListener('click', async () => {
  if (hiding) return location.reload(); // leaves Nym too, and the hidden canteen with it
  $('fresh').disabled = true;
  try {
    await call('/api/fresh', {});
    location.reload();
  } catch (e) {
    note('till', e.message, true);
    $('fresh').disabled = false;
  }
});
const fromLink = () => location.hash === '#recorded' && !step && play(1);
addEventListener('hashchange', fromLink);
fromLink();
(async function loop() {
  // Nym is slow, so nothing else should compete with a wallet step. The page refreshes when the step ends.
  if (!document.hidden && !(hiding && busy.has('wallet'))) await refresh();
  setTimeout(loop, 1500);
})();
