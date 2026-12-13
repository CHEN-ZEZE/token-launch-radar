# Token Launch Radar

A make.fun "Build the best token launch radar" entry: pre-token protocols
ranked by an airdrop-weighted implied valuation, each with a concrete farm
plan, plus a sortable, filterable, fully offline dashboard.

## Run

```sh
node main.ts
```

Node 22+, standard library only, no network. It reads `/input/snapshot.json`
(falling back to `./snapshot.json` beside `main.ts` for local development)
and writes:

- `board.json` — ranked rows covering the full watchlist plus additional
  pre-token protocols, each with `implied_value_usd` and `farm_steps`
- `dashboard/` — `index.html`, `style.css`, `app.js`, `data.js` (static,
  offline, no external references; sortable, filterable by category, chain,
  search and minimum TVL, with a per-protocol detail view)
- `screenshots/` — copied from the entry's `screenshots/` folder
- `dossier.json` — dashboard source (capped at 65,536 bytes) and screenshot
  metadata. **This is a stand-in: regenerate it with the kit's
  `buildDossier` before submission.**

Output goes to `/output` when writable, otherwise `./output`
(`RADAR_OUTPUT` overrides, for local testing). Output is deterministic:
no clock, no randomness, sorted lists — two runs are byte-identical.

`snapshot.json` in this repo is local dev data generated from DefiLlama
(`tools/make-snapshot.py`), not the grading snapshot. The grader supplies
its own snapshot in the same format.

Screenshots were rendered with PIL (`tools/make-screenshots.py`) from real
board data in the dashboard's palette and layout because no headless
browser was available; re-shoot from a real browser before submission if
possible.

## Valuation model

```
implied_value_usd = effective TVL
                  x category multiple      (typical FDV/TVL of listed peers)
                  x launch likelihood      (will a token/airdrop ever happen?)
                  x growth factor          (7d TVL change, clamped 0.85-1.25x)
                  x chain factor           (+1% per chain, max +20%)
                  x age factor             (young 0.9x, 2-4y 1.05x, older 0.95x)
                  x volatility discount    (0.7x if |7d change| > 50%)
                  x parent-token discount  (short documented list in main.ts)
```

TVL above $1B counts at 35% in effective TVL, because FDV/TVL compresses
at mega scale. The launch-likelihood term does the heavy lifting on
ranking sanity: CEXs (3% likelihood) and risk curators (0.25x multiple,
45% likelihood — their TVL is other protocols' vault assets, double
counted) would otherwise swamp genuine pre-token protocols like prediction
markets, perps, bridges and lending markets, which carry 0.8-3.0x
multiples at 65-90% likelihood. Every factor is shown per protocol in the
dashboard detail view, and the full multiple/likelihood table is printed
at the bottom of the dashboard.

Board selection: every watchlist slug, plus the highest-valued additional
pre-token protocols (no `gecko_id`, no `symbol`; wrapped/staked/bridged
products of tokenised parents excluded) up to 220 rows. Protocols that
already have a token are never added unless the watchlist includes them.

## Farm plans

Category-specific templates (DEX swap/LP, lending supply-borrow loop,
perps volume, bridge routes, yield deposits, prediction-market liquidity,
staking, RWA, and a deliberately sceptical CEX plan), customised with the
protocol name, its cheapest-gas chain, per-chain gas estimates, and
$100 / $1,000 / $10,000 capital tiers with cost and time per step. The
dashboard embeds the exact same `farmSteps` function source used to build
`board.json`, so detail views match the board.

## Before submission (remaining blockers)

1. Regenerate `dossier.json` with the kit's `buildDossier`.
2. Push to a public GitHub repo (or prepare the source bundle) and submit
   the commit; re-shoot screenshots from a real browser if possible.
3. Attach the AI session transcript bundle (required for this bounty).
4. Sign the entry with the linked Solana payout wallet.
5. Sanity-check the board against the live snapshot: watchlist coverage is
   automatic, but eyeball the top 10 for any protocol that launched a
   token after the snapshot date.

## Licence

MIT — see `LICENSE`.
