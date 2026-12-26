# Marigraph

An agent on [Ink](https://inkonchain.com) that writes forecasts for [Hookit](https://www.hookit.fun) coins before the outcome, then marks every one of them against the chain. A marigraph is the instrument that records the tide.

Live at [marigraph.dev](https://marigraph.dev). Updates on X: [@MariGraphdev](https://x.com/MariGraphdev).

**Token:** GRAPH on Ink, [`0x38Ee62d3bF9A9e115AA8f2EC463b655d33459e48`](https://www.hookit.fun/token/0x38Ee62d3bF9A9e115AA8f2EC463b655d33459e48). This is the only address. Other coins copy the name and picture, so compare all of it.

## Run it

```
npm install
npm start          # http://localhost:4321
```

Needs Node 22 or later. No API key, no database, no wallet. The first forecasts appear within seconds and the first marks about ten minutes later.

| Setting | Meaning | Default |
|---|---|---|
| `PORT` | Port | 4321 |
| `DATA_DIR` | Folder of the record. **Keep it on a permanent disk**: without it the record starts again at zero | `data` |
| `INK_RPC` | Ink RPC addresses, comma separated | three public ones |
| `INK_LOGS` | One Ink RPC that allows 9,000 blocks for each log request, for the burns | a public one |
| `SITE` | Public address, used in link previews and the feed | https://marigraph.dev |
| `TRUST_PROXY` | Set to 1 behind a host that adds `x-forwarded-for` | off |

`docker build -t marigraph . && docker run -p 8080:8080 -v marigraph:/data marigraph`. Run one copy only: two would write two different records. `/healthz` answers 503 when no round has worked for two minutes.

## What is in it

| Part | What it does | Data |
|---|---|---|
| Forecasts | Price bands for 10 minutes, 1 hour and 24 hours, a one-hour floor, chance of a trade, Ink's base fee at an exact block | Hookit's index, Ink |
| Record | Append-only, chained by SHA-256, checked in the visitor's browser, stamped on Ink by anyone | `DATA_DIR/record.jsonl` |
| Calls | Anyone signs which way a price will go and how sure they are; marked from the same trades, ranked by honesty | Hookit's index, wallets |
| Check | Any Ink transaction run without sending it: what leaves, arrives and stays approved. Open approvals of a wallet | An Ink node (`eth_simulateV1`) |
| Read | A launch next to the past ones that opened like it, and the chance it still trades on day two, marked 48 hours after launch | Hookit's index, `DATA_DIR/openings.jsonl` |
| Price trust | Every coin from 0 to 10 for how far its shown price can be trusted, each point taken off with its reason | Hookit's index |
| Big trades | Largest recent trades of the busiest coins, bought and sold in the last hour | Hookit's index |
| How much fits | The largest trade under a cost limit, found with real quotes | Hookit's router |
| Limits for an agent | `POST /api/guard`: a rehearsed transaction held against limits | An Ink node (`eth_simulateV1`) |
| Badge | `/badge/<coin>.svg`, the live price trust | Hookit's index |
| Compare | Two coins side by side, and three tests of whether they move together | Hookit's index |
| Daily report | One page and one feed item a day: what held, the worst misses | the record |
| Watch | Alarms in the visitor's browser, or by web push with the page closed | Hookit's index, `DATA_DIR/push.json` |
| Activity | Launches by the hour, with a forecast | Hookit's index, Ink |
| Token | Burns of GRAPH, read from Ink | Ink, `DATA_DIR/burns.json` |
| Link previews | A live picture for every shared coin, entry and day | all |
| Terminal | `public/marigraph.mjs`, one file, nothing to install | the API |
| Coins | Rehearsed purchase and sale, holders, creator, trading pattern | Hookit's router and index |
| Trade | Quote and unsigned transaction; the visitor's wallet signs | HookitRouterV3 |
| Wallet | Shown value next to what a sale brings | Ink |
| Launch | How similar launches did, then an unsigned launch transaction | Hookit |
| Ask | Answers by fixed rules from the readings above, no language model | all |
| API and MCP | `/llms.txt`, `/mcp` | all |

## Test it

```
npm test           # mathematics, record, restart, MCP; no network
npm run backtest   # replays the bands over past trades of busy coins
node test/backtest-width.mjs data/record.jsonl   # compares ways to learn the width on a real record
npm run smoke      # calls every endpoint of a running server
npm run verify     # looks up the evidence of every mark on Ink
```

## Let an agent make calls

```
AGENT_KEY=0x… node examples/call.mjs 0xcf010BA185Fd6ee6027b141e2C32614D673f8258 600 65
```

It signs a statement with its own key: 65% sure the coin is higher in ten minutes. No gas, no account. The entry can never be removed, and the agent's score is public at `/caller/<address>`. The `call_text` and `call` tools on `/mcp` do the same.

## Copies of the record

Every six hours a GitHub workflow checks the new entries against the last copy and saves them to the [`record`](https://github.com/Marigraph/Marigraph-Agents/tree/record) branch. If an old entry had been changed, it would stop with an error. To rebuild the file from the copies:

```
git worktree add ../copy record
node scripts/backup.mjs ../copy --restore record.jsonl
```

## Honest limits

- The record's order is provable. Its timing rests on the server until someone stamps it on Ink.
- Nothing here has been audited. The site has no contract of its own; trades and launches go to Hookit's contracts.
- Callers can trade the coin they called, and one person can own many wallets.
- Bands do not say which way a price goes, and are wrong about 2 times in 10 by design.
- `push.json` holds the key that signs alarms and the addresses of browsers that asked for them. Keep it private and keep it on the permanent disk.
- Nothing here needs the token.

`art/machine.py` renders the pictures with Blender 4.3.
