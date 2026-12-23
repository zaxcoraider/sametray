# From testnet to real money

What has to happen before SameTray handles a real lunch. Checked December 23, 2026. **Today it is an unaudited testnet prototype.**

## Where things stand

- Zama plans to open its protocol on BNB mainnet in [Q1 2027](https://www.zama.org/post/zama-is-now-multichain-bringing-confidentiality-to-the-bnb-chain-ecosystem). Until then, no app can use it there.
- Zama's Solidity library already has settings for BNB mainnet and picks the network by itself, so our contract needs no change for that. The token address, the app's network settings and the test wallets do.
- Zama's limits contract is already on BNB mainnet with the same limits as testnet, so our size measurements should carry over.

## What we would fix first

From our own review of `SameTray.sol`. None of these are hidden problems in the demo, but each one blocks real money.

| Gap today                                                           | Fix                                                                            |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| The sponsor can't take back unused aid. It stays in the contract    | Let the sponsor withdraw from the aid pool                                     |
| The sponsor is one wallet, fixed forever                            | A multi-signature wallet, and a two-step way to hand over the role             |
| A café can't be removed, and nothing can be paused                  | Remove a café, and pause new orders. Refunds and withdrawals must keep working |
| A student who loses their wallet loses their money                  | Let a student move to a new wallet, with a waiting period                      |
| A student who leaves keeps aid nobody can use                       | Return leftover aid to the pool. The amount must stay hidden                   |
| Each order pays the café separately, which is public and costs more | One payout a day for all orders                                                |
| Our demo server holds the cashier's and sponsor's keys              | Each keeps their own key. The server would only show pages                     |
| Every student needs BNB for network fees                            | The programme pays them. Paying only for students with aid would reveal them   |

Then an outside audit of the contract, followed by a public bug bounty. After any contract change we would rerun the swap test and the "Who had help?" recordings.

## Size

We measured this on BNB testnet with [`scripts/measure-batch.mjs`](../scripts/measure-batch.mjs).

- **One aid update fits 13 students.** With 14, it goes over Zama's limit on steps that depend on each other.
- A school of 300 needs 24 updates each time aid is given. Every update must include students with and without aid.
- Checking the aid pool once per update, instead of once per student, should raise the limit. We haven't tried it.

## Cost

Network fees use our measured gas, 0.05 gwei and $451 per BNB, both read on December 23. Zama's fees come from the [price range in its litepaper](https://docs.zama.org/protocol/zama-protocol-litepaper): $0.001 to $0.10 for each value someone decrypts, cheaper at high volume. Zama can change them, and hasn't published prices for BNB mainnet that we could find.

|                                                      |    Network |                Zama |
| ---------------------------------------------------- | ---------: | ------------------: |
| One lunch: order, pay, café payout (6 values read)   |     $0.027 |     $0.006 to $0.60 |
| The same lunch with a refund (10 values read)        |     $0.038 |      $0.01 to $1.00 |
| A month for 300 students: 6,000 lunches, 3% refunded | about $162 | about $37 to $3,670 |

**At Zama's top price this is too expensive for school lunches.** It only works with a volume price near the bottom of the range. Two changes would help:

- **Read less.** The cashier must read one value, "paid". The student's receipt could open only when they ask for it. That cuts six reads to one for most lunches.
- **One payout a day.** Café payouts are 38% of a lunch's network fee.

Not included: hosting, support, audits, and turning normal money into hidden money and back.

## Who can still see what

On top of the table in the [README](../README.md#who-can-decrypt-what), real money adds:

- **The token's owner.** Zama's token wrapper lets its owner [appoint observers](https://docs.zama.org/protocol/protocol-apps/confidential-tokens/confidential-wrapper) who can decrypt every balance and transfer of that token. They would see deposits and café payouts, and a small deposit can hint that a student has aid. They would not see how a lunch or refund was split, because that stays inside our contract.
- **Zama's key holders.** The key is split between 13 operators and needs a two-thirds majority. If enough of them worked together, they could decrypt everything.
- **The future.** Encrypted records stay public forever. If the encryption is ever broken, old lunches could be read.
- **Whoever links wallets to names.** The programme must know which wallet belongs to which student. That list needs the most protection, and must stay off the network.

The token's owner can also block wallets or pause the token. A programme needs a fallback, so lunch never depends on this app working.

## Rules

We are not lawyers, and each country needs its own advice. The questions we would ask first:

- Is holding money for students a regulated payment service?
- What do privacy laws require, especially for children? Public records can't be deleted.
- Which programmes accept this kind of payment at all? Official school meal and food aid programmes have approved systems, and we don't assume we could replace them.

Zama says apps built on its protocol [don't need an extra licence](https://docs.zama.org/protocol/zama-protocol-litepaper).

## Who would use it first

Not schools. Children's data and official meal programmes make them the hardest place to start.

We would start with **adults, in one small programme that sets its own rules**, such as a university hardship meal fund. One sponsor, one canteen, and people who can agree for themselves. The same contract could later handle other money with rules, such as vouchers, since every one of them has the refund problem.

This is our plan, not a deal. Nobody has agreed to a pilot or to pay for it.

## Steps

Each step starts only when the one before it is finished.

| Step                   | Done when                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| 1. Ask before building | Three programmes tell us how they handle refunds today, and one wants to try this                  |
| 2. Fix the contract    | Every gap above is closed, tested, and the swap test passes again                                  |
| 3. Outside checks      | An audit has no open serious problems, and a privacy expert has tried to find out who has aid      |
| 4. Check the cost      | Zama's real BNB prices keep a lunch under 5 cents in total                                         |
| 5. Small pilot         | 20 adults for 4 weeks on BNB mainnet, with a low cap on the money held and a normal till as backup |
| 6. Decide              | We stop if people don't want it, if it slows down the queue, or if anyone's aid is revealed        |

Our payments reached the cashier in 6 to 10 seconds in testing. A busy queue may need it faster, and the pilot has to answer that.
