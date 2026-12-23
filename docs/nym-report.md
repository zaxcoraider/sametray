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

Calls through Nym in the three runs, leaving out the address check below: 177, 182 and 157. One call to our server got no answer in time and was repeated, also through Nym. The browser's own log, for the page and its background workers, showed no new direct connection after Nym was on.

## 2. Address seen by an outside service

We asked `https://api.ipify.org` for our address through Nym in the page, and directly from the same computer.

| Run | Through Nym      | Direct                  | Different |
| --- | ---------------- | ----------------------- | --------- |
| 1   | `92.112.192.97`  | `203.0.113.7` (example) | Yes       |
| 2   | `152.53.82.11`   | `203.0.113.7` (example) | Yes       |
| 3   | `185.100.84.192` | `203.0.113.7` (example) | Yes       |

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

| Action                            | Without Nym         | With Nym               |
| --------------------------------- | ------------------- | ---------------------- |
| Turn Nym on (once per page)       |                     | 24.9 (24.9 to 26.6)    |
| Join the canteen                  | 6.9 (6.1 to 10.7)   | 12.6 (9.8 to 14.3)     |
| Deposit, set limit, open receipts | 17.0 (16.7 to 17.0) | 117.2 (114.3 to 132.7) |
| Pay, until the receipt opens      | 13.4 (11.9 to 15.2) | 50.5 (48.7 to 57.8)    |
| Refund, until the receipt updates | 11.4 (9.9 to 11.6)  | 36.2 (26.4 to 42.5)    |

"Turn Nym on" includes loading Zama's key files and opening a new canteen. The runs without Nym were one at a time. The runs with Nym started 45 seconds apart and overlapped, so they may be a little slow.

**What we learned:** each encrypted amount is a 38 KB upload that takes about 15 seconds through Nym. Our first version sent two at once and repeated them after 20 seconds. A call you give up on keeps going inside Nym, so the repeats blocked the line and 2 of 3 lunches did not finish. Now big uploads go one at a time with 90 seconds each.

## What Nym does not hide here

- Wallet addresses, order prices, refund amounts and times are public on BNB Chain.
- Our server still sees what each request asks for and when.
- Nym exits are shared, so this does not give each student their own address.
