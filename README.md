# Marigraph

An agent on [Ink](https://inkonchain.com) that writes forecasts for [Hookit](https://www.hookit.fun) coins before the outcome, then marks every one of them against the chain. A marigraph is the instrument that records the tide.

Live at [marigraph.dev](https://marigraph.dev). Updates on X: [@MariGraphdev](https://x.com/MariGraphdev).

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
| `TRUST_PROXY` | Set to 1 behind a host that adds `x-forwarded-for` | off |

`docker build -t marigraph . && docker run -p 8080:8080 -v marigraph:/data marigraph`. Run one copy only: two would write two different records. `/healthz` answers 503 when no round has worked for two minutes.

## What is in it

| Part | What it does | Data |
|---|---|---|
| Forecasts | Price bands for 10 minutes and 1 hour, chance of a trade, Ink's base fee at an exact block | Hookit's index, Ink |
| Record | Append-only, chained by SHA-256, checked in the visitor's browser, stamped on Ink by anyone | `DATA_DIR/record.jsonl` |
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
npm run smoke      # calls every endpoint of a running server
npm run verify     # looks up the evidence of every mark on Ink
```

## Honest limits

- The record's order is provable. Its timing rests on the server until someone stamps it on Ink.
- Nothing here has been audited. The site has no contract of its own; trades and launches go to Hookit's contracts.
- Bands do not say which way a price goes, and are wrong about 2 times in 10 by design.
- There is no token yet.

`art/machine.py` renders the pictures with Blender 4.3.
