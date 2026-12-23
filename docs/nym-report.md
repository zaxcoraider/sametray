# Nym routing report

SameTray hides who used meal aid with Zama. Nym adds a second layer: it hides the visitor's internet address from the services the page calls.

- **Measured:** Dec 23, 2026, on https://sametray.vercel.app, with real BNB Smart Chain testnet transactions.
- **How:** Chromium at phone size on a Mac, not a real phone. Each run is a whole lunch: join, deposit, pay, refund. The visitor used the test wallet made on the page.
- **Result:** 3 of 3 runs finished with Nym's cover traffic and random delays left on.
- **Code:** [`web/wallet/nym.js`](../web/wallet/nym.js), using `@nymproject/mix-fetch` 3.1.2.

## 1. Every connection

After "Hide my internet address first" is on:

| Destination                                                                           | Route  | Reason if direct                                                      |
| ------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------- |
| `sametray.vercel.app`, our server: canteen, orders, refunds                           | Nym    |                                                                       |
| `bsc-testnet-dataseed.bnbchain.org`: reads, and sending signed payments               | Nym    |                                                                       |
| `bsc-prebsc-dataseed.bnbchain.org`: BNB Chain backup                                  | Nym    |                                                                       |
| `bsc-testnet-rpc.publicnode.com`: last backup, not needed in these runs               | Nym    |                                                                       |
| `relayer.testnet.zama.org`: hiding and opening amounts                                | Nym    |                                                                       |
| `ethereum-sepolia-rpc.publicnode.com`: checking Zama's keys                           | Nym    |                                                                       |
| `validator.nymtech.net` and one Nym entry gateway (`wss`, port 9001)                  | Direct | This is the way into Nym                                              |
| The page itself, before Nym starts                                                    | Direct | Nym has to be loaded from somewhere                                   |
| Zama's public key list and key files (relayer and Amazon S3), once, before Nym starts | Direct | Large public files, the same for everyone. They timed out through Nym |
| A visitor's own wallet app, if they choose one                                        | Direct | Wallet apps use their own servers, which a web page can't control     |

Calls through Nym in the three runs, leaving out the address check below: 117, 124 and 133. None failed. The browser's own log, for the page and its background workers, showed no new direct connection after Nym was on.

## 2. Address seen by an outside service

We asked `https://api.ipify.org` for our address through Nym in the page, and directly from the same computer.

| Run | Through Nym       | Direct                  | Different |
| --- | ----------------- | ----------------------- | --------- |
| 1   | `207.244.254.173` | `203.0.113.7` (example) | Yes       |
| 2   | `129.232.173.98`  | `203.0.113.7` (example) | Yes       |
| 3   | `57.131.13.223`   | `203.0.113.7` (example) | Yes       |

The direct address is replaced with an example, because it is a real person's. Our own server saw the same three Nym addresses. We did not look these up in Nym's list of exits.

## 3. What stops a call from skipping Nym

| Check                                                                                            | Result                                           |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Our code replaces `fetch` and refuses `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon` | No call was refused in a normal lunch            |
| A direct call made on purpose from a clean frame, around our code                                | Blocked by the browser's security policy, 3 of 3 |
| Nym stops working                                                                                | The call fails. It never falls back to direct    |

**Limit:** the policy has to allow all `wss:` addresses, because Nym's gateways aren't known in advance. A WebSocket opened around our code would not be blocked by the browser.

## 4. Speed

Middle value of 3 runs each, in seconds, with the range in brackets. Each row is a whole user action with many calls, including the time for BNB Chain and Zama to do their work.

| Action                             | Without Nym         | With Nym               |
| ---------------------------------- | ------------------- | ---------------------- |
| Turn Nym on (once per page)        |                     | 22.9 (16.6 to 27.2)    |
| Join the canteen                   | 6.6 (6.1 to 7.8)    | 9.3 (8.1 to 10.3)      |
| Deposit, set limit, open receipts  | 16.7 (16.4 to 20.5) | 64.2 (47.5 to 71.9)    |
| Pay, until the receipt opens       | 11.9 (9.9 to 11.9)  | 34.7 (27.1 to 36.4)    |
| Refund, until the receipt updates  | 11.7 (7.6 to 11.7)  | 23.9 (18.8 to 26.4)    |
| Whole lunch, from opening the page | 54.1 (49.2 to 55.7) | 181.6 (153.0 to 198.7) |

"Turn Nym on" includes loading Zama's key files and opening a new canteen. The whole lunch with Nym also includes the address and bypass checks above. Runs overlapped: they started 45 seconds apart with Nym and 25 seconds apart without.

**What we learned about speed**, without weakening Nym:

- **Send big uploads one at a time.** Each encrypted amount is a 38 KB upload that takes about 15 seconds through Nym. Our first version sent two at once and repeated them after 20 seconds. A call you give up on keeps going inside Nym, so the repeats blocked the line and 2 of 3 lunches did not finish.
- **Start slow preparation as soon as Nym is on.** Zama's key checks take about 35 seconds through Nym, so they run while the visitor is joining.
- **Open private values together,** not one after another.
- **Stop background refreshes during a wallet step.**

The last three changes, with the deposit now uploaded before the limit, cut a whole lunch from 297.4 to 181.6 seconds (middle value of 3 live runs each).

## What Nym does not hide here

- Wallet addresses, order prices, refund amounts and times are public on BNB Chain.
- Our server still sees what each request asks for and when.
- Nym exits are shared, so this does not give each student their own address.
