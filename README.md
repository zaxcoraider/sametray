# SameTray

**A cashier can refund your lunch without finding out you had help paying for it.**

[Live demo](https://sametray.vercel.app) · [Recorded lunch](https://sametray.vercel.app/#recorded) · [Guess who had help](https://sametray.vercel.app/guess) · [Proof page](https://sametray.vercel.app/proof) · [Contract](https://testnet.bscscan.com/address/0x81fda7ecd451f4f34a4916acfdbd564a6e26a27e)

## Proof

**100 pairs of lunches, three tills.** Same price and refund in each pair, but one student had meal aid.

| Till                         | Showed the cashier who had aid | Aid money paid out as cash |
| ---------------------------- | ------------------------------ | -------------------------- |
| Tells staff who has aid      | 100 of 100 pairs               | $0                         |
| Stays quiet, refunds in cash | 0 of 100                       | $176.10                    |
| **SameTray**                 | **0 of 100**                   | **$0**                     |

This is a local simulation. The first two tills are simple models we wrote, and SameTray is the real contract. Run it yourself with `npm run compare`, or read [how it works](docs/DETAILS.md#three-tills-compared).

- **Same lunch, with and without meal aid: the public records matched in 13 of 13 comparisons.** Fees matched too, after removing two small effects that don't depend on the student.
- **Check it yourself:** the [proof page](https://sametray.vercel.app/proof) compares 7 steps in your browser, straight from BNB's public servers.

In the live demo and on the proof page, the students, café and money are pretend. The transactions are real, on BNB Smart Chain **Testnet**.

## What it looks like

![Two refunded lunches look the same on the till. Only Leo's phone shows the meal aid.](docs/images/refund.png)

A recording of two real testnet lunches from December 23, 2026. On the till, both orders look the same. Only Leo's phone shows the aid.

| Can you tell who had help?                                            | Every public step, compared (first 3 of 7 shown)                               |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| ![Two students with the same lunch and refund](docs/images/guess.png) | ![Proof page: all 7 steps look the same, first 3 shown](docs/images/proof.png) |

## What it does

- **The cashier** types one refund amount and sees only "paid" and "refunded".
- **The student** gets their own money back first. The rest returns to meal aid, so the aid rule is kept.
- **The sponsor** can give aid without showing the public who got it.
- **Everyone else** sees the price and the refund, not how the lunch was paid for.

## Try it in 60 seconds

No wallet or sign-up.

**Fastest:** press **Watch a recorded lunch** on the [canteen](https://sametray.vercel.app). It takes four steps, with no waiting, and links to the real transactions.

**Live:**

1. Open the [canteen](https://sametray.vercel.app). **Leo** is already chosen, so press **Create order**.
2. On the student phone, press **Pay $10.00**.
3. On the till, press **Refund** to give back $7.
4. Compare the two sides. The till says "$7.00 refunded". Leo's phone says $2 of his own money and $5 of meal aid.

Payments and refunds usually take about 10 seconds each. They depend on Zama's test network, which can be slower.

## How it uses Zama

- **What it does here:** balances, aid and the refund split stay encrypted, even while the contract calculates with them. Only the student can open their split. See [`pay` and `refund`](contracts/SameTray.sol#L159-L206).
- **What breaks without it:** anyone could read who gets meal aid from the public record. The app would have no point.
- **Hiding amounts isn't enough.** The contract also has to send each refund to the right place without seeing the numbers.

## How it uses Nym

- **What it does here:** under **My wallet**, "Hide my internet address first" sends the page's calls through Nym, including payments from a test wallet made on the page. See [`nym.js`](web/wallet/nym.js).
- **What breaks without it:** the services the page calls could link a lunch to your internet address.
- **Measured:** 3 of 3 full lunches finished through Nym, in about 3 minutes each instead of 1. Every connection and exception is in the [routing report](docs/nym-report.md).

## How it works

1. The sponsor gives every student an encrypted amount of aid. For some it is zero, and nobody else can tell.
2. The student pays. Aid is used first, up to a secret limit they can set.
3. The cashier learns one thing: paid or not paid.
4. For a refund, the contract returns the student's own money first and the rest to aid.
5. After the refund time, the café collects what is left.

## Honest limits

- **Not anonymous:** wallet addresses, prices, refund amounts and times are public.
- **The sponsor knows who it gave aid to.** Without the secret limit, it could work out when aid was used. Our server also holds the keys of the pretend students. With **My wallet**, you hold your own.
- **A testnet prototype.** No outside expert has checked it, and no school or café uses it.

## Run it yourself

You need Node.js 22.23.4 or later. The tests need no wallet or test money.

```bash
npm install
npm run compile
npm test
npm run compare
```

To run the whole app, see [the full details](docs/DETAILS.md#run-the-app). They also cover [who can decrypt what](docs/DETAILS.md#who-can-decrypt-what) and [how we tested the privacy](docs/DETAILS.md#how-we-tested-the-privacy). The path to real money is in [production.md](docs/production.md).

[MIT license](LICENSE). Started from [Zama's Hardhat template](LICENSE-zama-template).
