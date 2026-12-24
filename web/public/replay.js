// A real lunch from Dec 23, 2026, shown again without waiting for the network.
// The transactions are public. Each student's own numbers were opened with that student's key.
export const STEPS = [
  {
    title: 'Leo orders a $10 lunch.',
    text: 'He has $2 of his own and $8 of meal aid. Aid pays for the food, but it can also show staff who needs help. In a Scottish trial, tills told staff, but not other pupils, who got free meals. Leo wants to keep it private.',
    links: [
      {
        textContent: 'Read the Scottish report',
        href: 'https://www.gov.scot/publications/free-school-meals-test-change-evaluation-expanded-eligibility-s1-s3-pupils-receipt-scottish-child-payment/pages/5/',
      },
    ],
  },
  {
    title: 'Leo pays.',
    text: 'Everyone pays the same way, with or without aid. The till says Paid, but not how. Only Leo’s phone shows that $8 of it was meal aid.',
  },
  {
    title: 'Part of the order is wrong, so the cashier refunds $5.',
    text: 'They know about the refund, but not that $3 of it went back to meal aid. Leo’s phone shows both parts.',
  },
  {
    title: 'Who had help?',
    text: 'Leo did, Maya didn’t. The cashier refunded both and still can’t tell. Press Maya on the student phone to compare.',
  },
];

// What each student had, paid with and got back, in dollars.
const people = {
  student1: { name: 'Maya', id: 1, had: { own: 10, aid: 0 }, from: { own: 10, aid: 0 }, back: { own: 5, aid: 0 } },
  student2: { name: 'Leo', id: 2, had: { own: 2, aid: 8 }, from: { own: 2, aid: 8 }, back: { own: 2, aid: 3 } },
};

export async function load() {
  const r = await fetch('/proof.json');
  if (!r.ok) throw new Error('No recording');
  const { at, normal } = await r.json();
  const at4 = (n) => {
    const done = { waiting: n < 2, refunded: n > 2 ? 5 : 0 };
    const order = (p) => ({
      id: p.id,
      name: p.name,
      price: 10,
      refunded: done.refunded,
      status: done.waiting ? 'waiting' : 'paid',
      from: p.from,
      back: p.back,
      recorded: true,
    });
    const view = (p) => {
      const left = (k) => p.had[k] - (done.waiting ? 0 : p.from[k]) + (done.refunded ? p.back[k] : 0);
      return { name: p.name, own: left('own'), aid: left('aid'), orders: [order(p)] };
    };
    const { student1, student2 } = people;
    return {
      till: { orders: n === 4 ? [order(student2), order(student1)] : [order(student2)] },
      student1: n === 4 ? view(student1) : { name: 'Maya', ...student1.had, orders: [] },
      student2: view(student2),
    };
  };
  return {
    date: new Date(at).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' }),
    steps: STEPS.map((_, i) => at4(i + 1)),
    links: ['student2', 'student1'].flatMap((s) =>
      ['pay', 'refund'].map((k) => ({
        href: 'https://testnet.bscscan.com/tx/' + normal.txs[s][k],
        textContent: `${people[s].name}’s ${k === 'pay' ? 'payment' : 'refund'}`,
      })),
    ),
  };
}
