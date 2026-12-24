# SameTray: the full details

The short version is in the [README](../README.md). This page has everything else.

Live demo: https://sametray.vercel.app ([sponsor screen](https://sametray.vercel.app/sponsor), [proof page](https://sametray.vercel.app/proof))

Built for the BNB Privacy Hackathon with [Zama](https://docs.zama.org/protocol)'s encrypted smart contracts, on BNB Smart Chain Testnet.

> This is a testnet prototype. The students, café and money are pretend, the transactions are real testnet ones, and nobody has audited the code. Don't use it with real money.

## The problem

Some money comes with rules. Meal aid may only be spent on food, so a refund has to send it back to the aid balance, never to the student as cash.

To do that, a normal till has to know how the lunch was paid for. So the refund tells the cashier, and maybe the queue, who is on meal aid.

SameTray follows the rule without telling anyone at the till. The cashier types an amount. The contract works out where each cent goes while the numbers stay encrypted.

## How it works

1. The sponsor funds an aid pool and enrols **every** student the same way. Students without aid get an encrypted zero.
2. The cashier creates an order with a public price.
3. The student pays. Aid is spent first, up to a limit only the student knows, then their own money. If they can't cover it, nothing moves.
4. The cashier learns one thing: paid, or not paid.
5. For a refund, the cashier picks only the amount. The student's own money comes back first, up to what they really spent, and the rest returns to aid.
6. After the refund window, the café collects what is left.

Example: Leo buys a $10 lunch with $8 of aid and $2 of his own. The cashier refunds $5. Leo gets $2 back as his own money and $3 back as aid. The cashier only sees "$5 refunded".

Without the encryption, step 5 would show everyone who gets aid. The privacy is the product.

## Who can decrypt what

|                                                 | Student                | Cashier | Sponsor            | Everyone else |
| ----------------------------------------------- | ---------------------- | ------- | ------------------ | ------------- |
| Was the order paid?                             | Yes                    | Yes     | No                 | No\*          |
| How much of it was aid                          | Yes                    | No      | No\*\*             | No            |
| The student's limit on aid per order            | Yes, their own         | No      | No                 | No            |
| Where a refund went                             | Yes                    | No      | No                 | No            |
| A student's balances                            | Yes, their own         | No      | No                 | No            |
| How much aid each student was given             | Their own balance only | No      | Yes, it chose them | No            |
| Money left in the aid pool                      | No                     | No      | Yes                | No            |
| Prices, refund amounts, times, wallet addresses | Public                 | Public  | Public             | Public        |

These rules are set in [`contracts/SameTray.sol`](../contracts/SameTray.sol) and checked in [`test/SameTray.ts`](../test/SameTray.ts).

\* A later refund or payout suggests that it was.

\*\* The sponsor can't decrypt it, but might work it out. It knows the aid it gave, and prices are public. If aid always paid first, simple subtraction would show who used it. So each student can set an encrypted limit on aid per order, and the sponsor can no longer be sure. A student who sets no limit doesn't have this protection.

### Who holds the keys

- **"My wallet" in the demo:** you join with your own wallet. Your browser hides the amounts before sending them, and opens your receipts with a permit only your wallet can sign. Our server gets your wallet address, prices, refund amounts and order numbers, all of which are public anyway. The code is [`web/wallet/index.js`](../web/wallet/index.js). You still trust this site to send you that code.
- **Vercel:** it shows the pages and passes calls on to our server, so it sees each visitor's internet address and the same details our server gets. It holds no keys.
- **"Make a test wallet here":** for visitors without a wallet app. The key is made and kept in the browser and never sent anywhere. It is for test money only: browser storage isn't a safe place for real money.
- **Maya and Leo:** they are pretend, so you can try the app without a wallet. Our server holds their keys and could open their receipts. Each has a secret limit on aid per lunch, like a wallet student.
- **The cashier and the sponsor:** these are also run by our server. The sponsor's key can't open a student's receipts, but the sponsor does know how much aid it gave.

### Hiding your internet address (optional)

Before connecting a wallet, a visitor can press "Hide my internet address first". The page then sends its own network calls through the [Nym](https://nym.com) mixnet, so the services it uses see one of Nym's shared exits. The code is [`web/wallet/nym.js`](../web/wallet/nym.js).

- **No quiet fallback:** a call that can't go through Nym fails. The page's security policy also makes the browser refuse direct calls.
- **See for yourself:** the page lists every service it called, and how many calls used Nym, went direct, were blocked or failed.
- **Payments too:** with a test wallet made on the page, signed payments go through Nym like everything else. With Nym on, that wallet is always new and is never saved, so it can't be linked to an earlier visit.
- **Not covered:** a wallet app sends payments through its own servers, which see the real address. The page itself and Zama's public key files load before Nym starts.
- **Full protection, slower:** Nym's cover traffic and random delays stay on, which makes it harder to match people by timing. A whole lunch takes about 3 minutes instead of about 1.
- Exits are shared, so this doesn't give each student their own address.
- **Measured:** every connection, the address check, the bypass check and the speeds are in the [Nym routing report](nym-report.md).

## How we tested the privacy

We ran the same lunch and refund twice on BNB testnet, swapping which student had aid, plus a control run. Then we compared everything an outsider can see.

- The public records matched in all 13 comparisons: giving aid, enrolling, depositing, setting the secret limit, paying, refunding and settling.
- Fees matched too, after removing two small effects that don't depend on the student: random encrypted bytes, and the payment's position in its block.

The [proof page](https://sametray.vercel.app/proof) repeats the normal and swapped comparison in your own browser, step by step, reading straight from public BNB servers. The code is [`web/public/check.js`](../web/public/check.js).

### Three tills, compared

`npm run compare` puts the same 200 lunches through three tills, in 100 pairs. Both students in a pair have the same price and refund, and a coin flip decides which one has aid. It takes under a minute and needs no wallet or network.

| Till             | What it is                                                            | Pairs told apart | Aid money paid out as cash |
| ---------------- | --------------------------------------------------------------------- | ---------------- | -------------------------- |
| Tells staff      | A simple model: staff see who has aid, so refunds follow the aid rule | 100 of 100       | $0                         |
| Quiet, cash back | A simple model: staff see nothing, so every refund is cash            | 0 of 100         | $176.10                    |
| SameTray         | The real contract on a local chain                                    | 0 of 100         | $0                         |

- **Why the first till exists:** in a [Scottish Government trial](https://www.gov.scot/publications/free-school-meals-test-change-evaluation-expanded-eligibility-s1-s3-pupils-receipt-scottish-child-payment/pages/5/), tills told staff which pupils got free meals. Other pupils couldn't see it, and the report says this helped reduce stigma. SameTray goes one step further: staff can't see it either. That trial wasn't about refunds. (The report's site blocks visitors from some places.)
- **What we compared for SameTray:** everything the cashier can read, and every public record of the payment and refund. The cashier also tried to open 1,200 private numbers and was refused every time.
- **The first two results follow from how those tills work.** The test shows the choice they force, and that the real contract avoids it.
- **Repeats:** two more runs with other random lunches (`SEED=7` and `SEED=99`) gave 0 of 100 and $0 for SameTray too.
- **Not covered:** network fees, which a local chain can't show properly, and habits over many days. Prices here have nothing to do with who has aid. In real life they might.

The code is [`scripts/compare-tills.ts`](../scripts/compare-tills.ts), and the saved result is [`results/tills.json`](../results/tills.json).

### Who had help?

The [guess page](https://sametray.vercel.app/guess) shows two students with the same lunch and refund, and asks which one had aid. If the public record gives nothing obvious away, people should be right about half the time.

- A coin flip picked who had aid in each of the six pairs. We published a hash of every answer [on the network](https://testnet.bscscan.com/tx/0x94619be1cae98162153b23b03958f85a70215d265d409a923c7e96879de49208) before the lunches happened, and your browser checks it after you guess.
- We keep two totals: guesses, and how many were right.
- You take our word that the locked answer is true, because the amounts are hidden from you too. People guessing isn't a security test either.
- The recordings are in [`results/guess.json`](../results/guess.json), made by `scripts/record-guess.mjs`. `scripts/check-guess.mjs` found no public record or fee that follows the aid. Only the order numbers differ.

| Run     | Contract on BNB Smart Chain Testnet                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Normal  | [`0x81fda7ecd451f4f34a4916acfdbd564a6e26a27e`](https://testnet.bscscan.com/address/0x81fda7ecd451f4f34a4916acfdbd564a6e26a27e) |
| Swapped | [`0x3edc9139ae55456efc9c742c91b060d7566a66f5`](https://testnet.bscscan.com/address/0x3edc9139ae55456efc9c742c91b060d7566a66f5) |
| Control | [`0x9db2c1fd54f50cb59f4b6c4ca2eb8b1c94e45cdb`](https://testnet.bscscan.com/address/0x9db2c1fd54f50cb59f4b6c4ca2eb8b1c94e45cdb) |

All transaction hashes are in [`results/testnet-token.json`](../results/testnet-token.json). Balances are backed by Zama's test token, [cUSDCMock](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78). Each demo visitor gets a fresh contract of their own.

## What it doesn't do

- **It isn't anonymous.** Wallet addresses, prices, refund amounts and times are public.
- **The sponsor knows who it gave aid to.** It might work out whether the aid was used, unless the student sets a secret limit.
- **Moving money in and out is visible.** Turning normal money into hidden money, or back, shows that amount. To avoid giving anything away, every student should hide the same amount. A student who needs aid may not have that much.
- **The token's owner may see deposits.** It can appoint observers who decrypt every balance and transfer of the token, but not how a lunch or refund was split.
- **Habits could give clues.** We tested two students once. What someone buys over many days might reveal more, and no outside expert has attacked this.
- **The sponsor has to be careful.** It must include every student each time it gives aid. Giving it only to those who need it would reveal them.

## What comes next

[`docs/production.md`](production.md) covers what must happen before real money: the gaps we found in our own contract, measured size and cost, who can still see what, and when we would stop.

## Run the tests

You need Node.js 22.23.4 or later. No wallet or test money is needed.

```bash
npm install
npm run compile
npm test
```

## Run the app

The app uses BNB testnet, so it needs throwaway test wallets.

```bash
node scripts/make-wallets.mjs   # saves new test keys in .secrets/, which git ignores
```

Send free test BNB to the `sponsor` address it prints. The app needs at least 0.02 before it opens a canteen. Then run:

```bash
npm run compile
npm start                       # http://localhost:4173
```

The first canteen takes a minute or more to set up.

## What's in here

| Folder       | What it is                                                            |
| ------------ | --------------------------------------------------------------------- |
| `contracts/` | `SameTray.sol`, and a stand-in token for local tests                  |
| `test/`      | Local tests                                                           |
| `web/`       | The server, and the canteen, sponsor and proof screens                |
| `scripts/`   | Canteen setup, testnet experiments and deployment                     |
| `docs/`      | The plan for getting from testnet to real money                       |
| `results/`   | Saved testnet runs. Files marked `v1` or `v2` are from older versions |

## License

[MIT](../LICENSE). The project started from Zama's Hardhat template, whose notice is kept in [`LICENSE-zama-template`](../LICENSE-zama-template).
