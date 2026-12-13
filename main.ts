// Token Launch Radar — make.fun bounty entry.
// Runs in a no-network sandbox: Node 22 standard library only.
// Reads /input/snapshot.json (fallback ./snapshot.json), writes
// /output/board.json, /output/dashboard/, /output/screenshots/,
// /output/dossier.json. Deterministic: no clock, no randomness,
// every list sorted before output, so two runs are byte-identical.

import { createHash } from "node:crypto";
import {
  accessSync, copyFileSync, existsSync, mkdirSync, readFileSync,
  readdirSync, statSync, writeFileSync, constants,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- model
// implied_value_usd (airdrop-weighted implied FDV) =
//   TVL x category multiple x launch likelihood x growth factor
//       x chain factor x age factor
// Category multiple: typical FDV/TVL of listed peers in that category.
// Launch likelihood: probability-weighted chance a token/airdrop ever
// happens. CEXs and curators are heavily discounted: exchanges rarely
// airdrop, and curator TVL is other protocols' vault assets (double
// counted), so both would otherwise swamp genuine pre-token protocols.
const CATEGORY_MODEL = {
  "Prediction Market": [3.0, 0.9],
  "Derivatives": [2.5, 0.85],
  "Options": [2.2, 0.8],
  "Options Vault": [1.8, 0.75],
  "Chain": [2.0, 0.7],
  "Synthetics": [1.8, 0.75],
  "Launchpad": [1.6, 0.85],
  "Payments": [1.5, 0.6],
  "CEX": [1.5, 0.03],
  "CeDeFi": [1.2, 0.2],
  "Dexs": [1.2, 0.8],
  "DEX Aggregator": [1.4, 0.8],
  "Bridge": [1.0, 0.65],
  "Cross Chain Bridge": [1.0, 0.65],
  "Canonical Bridge": [0.6, 0.05],
  "RWA": [1.2, 0.7],
  "Gaming": [1.0, 0.75],
  "NFT Marketplace": [1.0, 0.6],
  "Privacy": [1.2, 0.7],
  "AI Agents": [1.6, 0.8],
  "Lending": [0.8, 0.8],
  "Uncollateralized Lending": [1.0, 0.8],
  "CDP": [0.6, 0.55],
  "CDP Manager": [0.7, 0.6],
  "Yield": [0.7, 0.75],
  "Yield Aggregator": [0.7, 0.75],
  "Farm": [0.6, 0.7],
  "Leveraged Farming": [0.7, 0.7],
  "Liquidity Manager": [0.8, 0.75],
  "Liquid Staking": [0.5, 0.65],
  "Liquid Restaking": [0.6, 0.7],
  "Restaking": [0.7, 0.75],
  "Staking Pool": [0.5, 0.6],
  "Collateral Markets": [0.8, 0.8],
  "Onchain Capital Allocator": [0.6, 0.7],
  "Risk Curators": [0.25, 0.45],
  "Basis Trading": [0.8, 0.7],
  "OTC Marketplace": [1.0, 0.6],
  "Insurance": [0.8, 0.65],
  "Indexes": [0.7, 0.65],
  "Services": [0.8, 0.55],
  "Interface": [0.9, 0.6],
  "Trading App": [1.2, 0.7],
  "Crypto Card Issuer": [1.0, 0.55],
};
const DEFAULT_MODEL = [0.8, 0.65];

function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
function round4(x) { return Math.round(x * 10000) / 10000; }

// Known parent-token / no-token-expected discounts, applied on top of
// the category model. Documented judgement calls, kept deliberately short.
const PARENT_DISCOUNT = {
  "ccip": 0.25,        // Chainlink product; LINK already exists
  "bittensor-dtao": 0.3, // Bittensor subnet system; TAO already exists
  "usdd": 0.4,         // stablecoin itself, Tron-ecosystem governance unlikely
  "lightning-network": 0.2, // open infrastructure, no issuer to launch a token
  "robinhood": 0.5,    // listed public company on top of the CEX discount
  "tenet": 0.5,        // bridged-BTC style TVL, not native protocol deposits
};

function valueProtocol(p, asOf) {
  const model = CATEGORY_MODEL[p.category] || DEFAULT_MODEL;
  const multiple = model[0], likelihood = model[1];
  const growth = p.change_7d == null ? 1 : clamp(1 + p.change_7d / 200, 0.85, 1.25);
  const chainCount = Array.isArray(p.chains) ? p.chains.length : 0;
  const chainFactor = 1 + Math.min(chainCount, 20) * 0.01;
  let ageFactor = 1, ageYears = null;
  if (p.listed_at && asOf) {
    const ms = Date.parse(asOf) - Date.parse(p.listed_at);
    if (Number.isFinite(ms)) {
      ageYears = round4(ms / (365.25 * 24 * 3600 * 1000));
      // Young protocols have not proven survival; 2-4y is the sweet
      // spot for a launch; older with still no token decays.
      ageFactor = ageYears < 0.5 ? 0.9 : ageYears < 2 ? 1.0 : ageYears < 4 ? 1.05 : 0.95;
    }
  }
  // FDV/TVL compresses at mega scale: TVL above $1B counts at 35%.
  const effectiveTvl = p.tvl_usd <= 1e9 ? p.tvl_usd
    : 1e9 + (p.tvl_usd - 1e9) * 0.35;
  const scaleFactor = round4(effectiveTvl / p.tvl_usd);
  // A >50% weekly TVL swing usually means incentives, migration or a
  // data spike, not durable deposits: discount it.
  const volatilityFactor = p.change_7d != null && Math.abs(p.change_7d) > 50 ? 0.7 : 1;
  const parentFactor = PARENT_DISCOUNT[p.slug] || 1;
  const implied = Math.max(1000, Math.round(
    effectiveTvl * multiple * likelihood * growth * chainFactor * ageFactor *
    volatilityFactor * parentFactor));
  return {
    implied, multiple, likelihood,
    growth: round4(growth), chainFactor: round4(chainFactor),
    ageFactor, ageYears, scaleFactor, volatilityFactor, parentFactor,
  };
}

// Additions beyond the watchlist must be genuine pre-token protocols,
// not wrapped/staked/bridged products of an already-tokenised parent.
// (Watchlist members are always kept, whatever this heuristic says.)
const EXCLUDE_CATEGORIES = new Set([
  "Canonical Bridge", "Anchor BTC", "Decentralized BTC", "Restaked BTC",
  "Stablecoin Wrapper",
]);
const EXCLUDE_PREFIXES = ["binance-", "coinbase-", "kraken-", "aster-", "okx-", "bybit-"];
const EXCLUDE_PATTERNS = [/wrapped/, /staked/, /bridged/, /pegged/, /(^|-)wbtc($|-)/, /bitcoin$/, /fbtc/, /gtbtc/];
function isExcludedProduct(p) {
  if (EXCLUDE_CATEGORIES.has(p.category)) return true;
  const slug = String(p.slug).toLowerCase();
  if (EXCLUDE_PREFIXES.some((pre) => slug.startsWith(pre))) return true;
  return EXCLUDE_PATTERNS.some((re) => re.test(slug));
}
function hasToken(p) { return Boolean(p.gecko_id) || Boolean(p.symbol); }

// ------------------------------------------------------------ farm plans
// Self-contained (no external references) so the exact same function
// source is embedded into the dashboard for detail views.
function farmSteps(p) {
  const GAS = {
    "Ethereum": 6, "Arbitrum": 0.3, "Base": 0.2, "Optimism": 0.2,
    "Polygon": 0.1, "Solana": 0.02, "Binance": 0.3, "Avalanche": 0.5,
    "Hyperliquid L1": 0.1, "Sui": 0.05, "Aptos": 0.05, "Near": 0.05,
    "zkSync Era": 0.3, "Linea": 0.3, "Scroll": 0.3, "Berachain": 0.2,
    "TON": 0.1, "Bitcoin": 8, "Tron": 1.5, "Sei": 0.05, "Mantle": 0.1,
  };
  const chains = (p.chains && p.chains.length ? p.chains : ["Ethereum"]);
  const chain = chains.slice().sort(function (a, b) {
    return (GAS[a] == null ? 1 : GAS[a]) - (GAS[b] == null ? 1 : GAS[b]) || (a < b ? -1 : 1);
  })[0];
  const gas = GAS[chain] == null ? 1 : GAS[chain];
  const gasTxt = gas < 1 ? "$" + gas.toFixed(2) : "$" + gas.toFixed(0);
  const name = p.name, cat = p.category || "DeFi";
  const setup = "Set up a fresh wallet for " + name + ", fund it on " + chain +
    " with about $30 of gas money (roughly " + gasTxt + " per transaction there), " +
    "and bookmark the official app from its DefiLlama listing only. Cost: $30 float. Time: 20 minutes once.";
  const track = "Track any points, season or quest page weekly and keep a simple log of volume, " +
    "deposits and fees paid so you can stop if costs outrun likely rewards. " +
    "Cost: " + gasTxt + " gas per claim or check-in. Time: 15 minutes per week.";
  const risk = "Risk check before scaling: only use capital you can leave locked for 3-6 months, " +
    "never chase volume with leverage you cannot afford to lose, and re-check that " + name +
    " still has no token each month. Cost: $0. Time: 10 minutes per month.";
  let core;
  if (cat === "Dexs" || cat === "DEX Aggregator" || cat === "Liquidity Manager") {
    core = [
      "Starter tier: swap $100 back and forth across 3-4 major pairs on " + name + " (" + chain +
        "), then add $100 to a stablecoin pool for at least 30 days. Cost: about $200 capital plus " +
        gasTxt + " gas per swap. Time: 30 minutes to set up, then 10 minutes per week.",
      "Regular tier: provide $1,000 of liquidity to a blue-chip pool and route $1,000 of weekly swap " +
        "volume through " + name + " instead of a tokenised DEX. Cost: $1,000 capital, roughly " +
        gasTxt + " gas and 0.05-0.3% swap fees per trade. Time: 1 hour per week.",
      "Whale tier: keep $10,000 in LP positions across two pools, rebalance monthly, and use limit " +
        "orders or aggregator routes if " + name + " offers them. Cost: $10,000 capital plus " +
        gasTxt + " gas per rebalance. Time: 2 hours per month.",
    ];
  } else if (cat === "Lending" || cat === "Uncollateralized Lending" || cat === "CDP" || cat === "CDP Manager") {
    core = [
      "Starter tier: supply $100 of a stablecoin or ETH on " + name + " (" + chain + "), borrow $30 " +
        "against it, and leave both sides open for 60+ days. Cost: $100 capital plus " + gasTxt +
        " gas per transaction. Time: 30 minutes to set up.",
      "Regular tier: supply $1,000, borrow $400, and re-supply the borrowed asset once (a single " +
        "loop) to build borrow volume without liquidation risk. Cost: $1,000 capital and about " +
        gasTxt + " gas per step. Time: 1 hour to set up, 15 minutes per week to monitor health.",
      "Whale tier: run $10,000 supplied with borrows kept under 50% loan-to-value, spread over two " +
        "markets, and repay or top up if health factor nears 1.3. Cost: $10,000 capital plus " +
        gasTxt + " gas per adjustment. Time: 2 hours per month.",
    ];
  } else if (cat === "Derivatives" || cat === "Options" || cat === "Options Vault" || cat === "Synthetics") {
    core = [
      "Starter tier: deposit $100 margin on " + name + " (" + chain + ") and place small, hedged " +
        "trades (for example long and short the same asset) to build volume without directional risk. " +
        "Cost: $100 margin plus trading fees of roughly 0.02-0.05% per trade. Time: 1 hour per week.",
      "Regular tier: trade $1,000 notional per week with leverage capped at 3x, always with a " +
        "stop-loss, aiming for consistent weekly volume rather than one big bet. Cost: $1,000 margin " +
        "and about $1-5 in fees per week. Time: 2 hours per week.",
      "Whale tier: run $10,000 margin, provide liquidity to the vault or market-make both sides if " +
        name + " rewards it, and keep net exposure near zero. Cost: $10,000 margin plus " + gasTxt +
        " gas per deposit. Time: 3 hours per week.",
    ];
  } else if (cat === "Bridge" || cat === "Cross Chain Bridge" || cat === "Canonical Bridge") {
    core = [
      "Starter tier: bridge $100 from " + chain + " to a second supported chain and back once a " +
        "month using " + name + ", keeping receipts of each transfer. Cost: $100 capital plus " +
        gasTxt + " gas and any bridge fee per trip. Time: 20 minutes per round trip.",
      "Regular tier: move $1,000 across at least three different routes or destination chains each " +
        "month so your history is not a single repeated path. Cost: $1,000 capital and roughly " +
        "$2-10 in total fees per month. Time: 1 hour per month.",
      "Whale tier: route $10,000 of genuine transfers (for example rebalancing your own wallets) " +
        "through " + name + " instead of a tokenised bridge. Cost: $10,000 capital plus " + gasTxt +
        " gas per transfer. Time: 30 minutes per transfer.",
    ];
  } else if (cat === "CEX" || cat === "CeDeFi" || cat === "OTC Marketplace") {
    core = [
      "Reality check first: large exchanges rarely airdrop, so treat " + name + " as a low-probability " +
        "points play only. Open and verify an account, enable 2FA, and deposit $100. Cost: $100 " +
        "deposit, no gas. Time: 30 minutes once.",
      "Regular tier: trade $1,000 of spot volume per month and join any official points, learn-to-earn " +
        "or launchpool campaigns, withdrawing profits to self-custody. Cost: $1,000 working capital " +
        "and about 0.1% trading fees. Time: 1 hour per month.",
      "Whale tier: keep no more than $10,000 on " + name + " at any time, use its earn products only " +
        "for short campaigns, and never leave life savings on an exchange. Cost: $10,000 maximum " +
        "exposure. Time: 2 hours per month.",
    ];
  } else if (cat === "Prediction Market") {
    core = [
      "Starter tier: deposit $100 on " + name + " (" + chain + ") and place small $5-10 positions " +
        "in liquid markets you actually have a view on. Cost: $100 capital plus " + gasTxt +
        " gas per deposit. Time: 1 hour per week.",
      "Regular tier: provide $1,000 of liquidity or limit orders on both sides of popular markets " +
        "to earn spread while building volume. Cost: $1,000 capital, fees vary by market. " +
        "Time: 2 hours per week.",
      "Whale tier: run $10,000 across at least five markets, never more than 20% in one outcome, " +
        "and claim winnings promptly. Cost: $10,000 capital plus " + gasTxt + " gas per claim. " +
        "Time: 3 hours per week.",
    ];
  } else if (cat === "Liquid Staking" || cat === "Liquid Restaking" || cat === "Restaking" ||
             cat === "Staking Pool" || cat === "Collateral Markets") {
    core = [
      "Starter tier: stake $100 through " + name + " (" + chain + ") and hold the receipt token " +
        "for at least 90 days instead of unstaking early. Cost: $100 capital plus " + gasTxt +
        " gas. Time: 20 minutes to set up.",
      "Regular tier: stake $1,000 and use the receipt token in one partner protocol (lending or LP) " +
        "if " + name + " lists integrations, doubling your footprint. Cost: $1,000 capital and " +
        gasTxt + " gas per step. Time: 1 hour to set up.",
      "Whale tier: stake $10,000, split across two operators or vaults if available, and review " +
        "slashing and withdrawal terms monthly. Cost: $10,000 capital plus " + gasTxt +
        " gas. Time: 1 hour per month.",
    ];
  } else if (cat === "Risk Curators" || cat === "Onchain Capital Allocator" ||
             cat === "Yield" || cat === "Yield Aggregator" || cat === "Farm" ||
             cat === "Leveraged Farming" || cat === "Basis Trading") {
    core = [
      "Starter tier: deposit $100 into a conservative vault curated or run by " + name + " on " +
        chain + " and leave it for 60+ days. Cost: $100 capital plus " + gasTxt +
        " gas. Time: 20 minutes to set up.",
      "Regular tier: deposit $1,000 across two vaults with different strategies, checking what " +
        "each vault actually holds before depositing. Cost: $1,000 capital and " + gasTxt +
        " gas per deposit. Time: 1 hour to research, 15 minutes per week to monitor.",
      "Whale tier: allocate $10,000, keep at least half in the lowest-risk vault, and exit any " +
        "vault whose strategy or curator changes without notice. Cost: $10,000 capital plus " +
        gasTxt + " gas per move. Time: 2 hours per month.",
    ];
  } else if (cat === "RWA") {
    core = [
      "Starter tier: complete any KYC " + name + " requires, then buy or deposit $100 of its " +
        "tokenised asset on " + chain + ". Cost: $100 capital plus " + gasTxt +
        " gas. Time: 45 minutes including KYC.",
      "Regular tier: hold $1,000 for 6+ months and reinvest any yield distributions instead of " +
        "withdrawing them. Cost: $1,000 capital, fees vary by product. Time: 30 minutes per month.",
      "Whale tier: allocate $10,000 only after reading redemption terms, lock-ups and who holds " +
        "the underlying asset. Cost: $10,000 capital plus " + gasTxt + " gas. Time: 2 hours of research first.",
    ];
  } else {
    core = [
      "Starter tier: use " + name + " (" + chain + ") with $100 in its core product, whatever " +
        "that is for a " + cat + " protocol, and repeat weekly for a month. Cost: $100 capital " +
        "plus " + gasTxt + " gas per use. Time: 30 minutes per week.",
      "Regular tier: scale to $1,000 of genuine usage, try every major feature once, and join " +
        "official quests or testnet campaigns if offered. Cost: $1,000 capital and about " +
        gasTxt + " gas per transaction. Time: 1 hour per week.",
      "Whale tier: run $10,000 through " + name + " only if the product is useful to you without " +
        "a token, so the position makes sense either way. Cost: $10,000 capital plus " + gasTxt +
        " gas. Time: 2 hours per month.",
    ];
  }
  return [setup].concat(core).concat([track, risk]);
}

// ------------------------------------------------------------- dashboard
const INDEX_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Token Launch Radar</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<header class="top">
  <div class="brand"><span class="dot"></span> TOKEN LAUNCH RADAR</div>
  <div class="asof" id="asof"></div>
</header>
<section class="hero">
  <h1>Pre-token protocols, ranked by what a launch could be worth.</h1>
  <p class="sub">Every protocol on the watchlist, valued from snapshot TVL with a
  category multiple, a launch-likelihood discount, and growth, chain and age
  adjustments. Click any row for the full breakdown and a concrete farm plan.</p>
  <div class="stats" id="stats"></div>
</section>
<section class="controls">
  <input id="q" type="search" placeholder="Search name or slug...">
  <select id="cat"><option value="">All categories</option></select>
  <select id="chain"><option value="">All chains</option></select>
  <select id="mintvl">
    <option value="0">Any TVL</option><option value="50000000">TVL over $50M</option>
    <option value="250000000">TVL over $250M</option><option value="1000000000">TVL over $1B</option>
  </select>
  <label class="check"><input type="checkbox" id="watchonly"> Watchlist only</label>
  <select id="sort">
    <option value="rank">Sort: radar rank</option>
    <option value="implied">Sort: implied value</option>
    <option value="tvl">Sort: TVL</option>
    <option value="change">Sort: 7d change</option>
    <option value="name">Sort: name</option>
  </select>
</section>
<main>
  <div class="count" id="count"></div>
  <table id="board">
    <thead><tr>
      <th data-k="rank">#</th><th data-k="name">Protocol</th><th>Category</th>
      <th data-k="tvl" class="num">TVL</th><th data-k="change" class="num">7d</th>
      <th>Chains</th><th data-k="implied" class="num">Implied value</th><th></th>
    </tr></thead>
    <tbody id="rows"></tbody>
  </table>
  <section class="model" id="model"></section>
</main>
<div class="overlay" id="overlay" hidden>
  <div class="sheet" id="sheet"></div>
</div>
<footer>Valuation is a model, not financial advice. Implied value = TVL x category
multiple x launch likelihood x growth x chain x age factors, all derived from the
snapshot. Farm plans assume points/airdrop criteria reward genuine usage.</footer>
<script src="data.js"></script>
<script src="app.js"></script>
</body>
</html>
`;

const STYLE_CSS = `:root{--bg:#0a0f1e;--panel:#121a30;--panel2:#0e1526;--line:#22304f;--ink:#e8edf7;
--mut:#8fa0bd;--acc:#3ddc97;--acc2:#ffb454;--bad:#ff6b7a;--chip:#1a2745}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);
font:15px/1.5 -apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.top{display:flex;justify-content:space-between;align-items:center;padding:14px 28px;
border-bottom:1px solid var(--line);background:var(--panel2);position:sticky;top:0;z-index:5}
.brand{font-weight:800;letter-spacing:.14em;font-size:13px}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--acc);
margin-right:8px;box-shadow:0 0 0 4px rgba(61,220,151,.18)}
.asof{color:var(--mut);font-size:13px}
.hero{padding:34px 28px 8px;max-width:1180px;margin:0 auto}
.hero h1{font-size:34px;line-height:1.15;margin:0 0 10px;max-width:760px}
.sub{color:var(--mut);max-width:760px;margin:0 0 22px}
.stats{display:flex;gap:14px;flex-wrap:wrap;margin-bottom:10px}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:14px;
padding:14px 18px;min-width:160px}
.stat b{display:block;font-size:24px;color:var(--acc)}
.stat span{color:var(--mut);font-size:12px;text-transform:uppercase;letter-spacing:.08em}
.controls{display:flex;gap:10px;flex-wrap:wrap;padding:16px 28px;max-width:1180px;margin:0 auto}
.controls input[type=search],.controls select{background:var(--panel);color:var(--ink);
border:1px solid var(--line);border-radius:10px;padding:9px 12px;font-size:14px}
.controls input[type=search]{min-width:230px;flex:1}
.check{color:var(--mut);display:flex;align-items:center;gap:6px;font-size:14px}
main{max-width:1180px;margin:0 auto;padding:0 28px 30px}
.count{color:var(--mut);font-size:13px;margin:4px 0 10px}
table{width:100%;border-collapse:collapse;background:var(--panel);
border:1px solid var(--line);border-radius:14px;overflow:hidden}
th{text-align:left;font-size:12px;text-transform:uppercase;letter-spacing:.08em;
color:var(--mut);padding:12px 14px;border-bottom:1px solid var(--line);cursor:pointer}
td{padding:11px 14px;border-bottom:1px solid #1a2745;vertical-align:middle}
tbody tr{cursor:pointer}tbody tr:hover{background:#16223e}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.rank{color:var(--acc);font-weight:800}
.pname{font-weight:700}.pslug{color:var(--mut);font-size:12px}
.chip{display:inline-block;background:var(--chip);border:1px solid var(--line);
border-radius:999px;padding:2px 9px;font-size:12px;color:var(--mut);white-space:nowrap}
.watch{color:#0a0f1e;background:var(--acc2);border-color:var(--acc2);font-weight:700}
.pos{color:var(--acc)}.neg{color:var(--bad)}
.bar{height:6px;background:#1a2745;border-radius:3px;margin-top:5px;min-width:110px}
.bar i{display:block;height:6px;border-radius:3px;background:linear-gradient(90deg,var(--acc),#2bb3ff)}
.model{margin-top:34px;background:var(--panel);border:1px solid var(--line);
border-radius:14px;padding:22px}
.model h2{margin:0 0 8px;font-size:20px}.model p{color:var(--mut)}
.model table{border:0}.model td,.model th{padding:7px 10px}
.overlay{position:fixed;inset:0;background:rgba(4,8,18,.72);z-index:10;
display:flex;align-items:flex-start;justify-content:center;padding:36px 16px;overflow:auto}
.sheet{background:var(--panel);border:1px solid var(--line);border-radius:18px;
max-width:760px;width:100%;padding:26px 28px}
.sheet h2{margin:0 0 4px;font-size:26px}.sheet .meta{color:var(--mut);margin-bottom:16px}
.kv{display:grid;grid-template-columns:1fr auto;gap:7px 18px;margin:14px 0;
background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:16px}
.kv b{text-align:right;font-variant-numeric:tabular-nums}
.sheet ol{padding-left:20px}.sheet li{margin:0 0 10px;color:#cdd8ec}
.close{float:right;background:var(--chip);color:var(--ink);border:1px solid var(--line);
border-radius:9px;padding:7px 13px;cursor:pointer}
footer{color:var(--mut);font-size:13px;max-width:1180px;margin:0 auto;padding:0 28px 36px}
@media(max-width:760px){.hero h1{font-size:25px}th:nth-child(6),td:nth-child(6){display:none}}
`;

const APP_JS_HEAD = `"use strict";
var D = window.RADAR_DATA;
function fmt(n){if(n>=1e9)return "$"+(n/1e9).toFixed(2)+"B";if(n>=1e6)return "$"+(n/1e6).toFixed(1)+"M";
if(n>=1e3)return "$"+(n/1e3).toFixed(1)+"K";return "$"+n;}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];});}
var state={q:"",cat:"",chain:"",mintvl:0,watchonly:false,sort:"rank",dir:1};
var maxImplied=Math.max.apply(null,D.rows.map(function(r){return r.implied;}));
document.getElementById("asof").textContent="Snapshot "+D.meta.as_of+" | "+D.meta.source;
var med=D.rows.slice().sort(function(a,b){return a.implied-b.implied;})[Math.floor(D.rows.length/2)].implied;
document.getElementById("stats").innerHTML=
 "<div class='stat'><b>"+D.meta.protocols+"</b><span>protocols scanned</span></div>"+
 "<div class='stat'><b>"+D.meta.watchlist+"</b><span>watchlist covered</span></div>"+
 "<div class='stat'><b>"+D.rows.length+"</b><span>board rows</span></div>"+
 "<div class='stat'><b>"+fmt(med)+"</b><span>median implied value</span></div>"+
 "<div class='stat'><b>"+fmt(D.rows[0].implied)+"</b><span>top: "+esc(D.rows[0].name)+"</span></div>";
function fill(id,vals){var el=document.getElementById(id);
vals.forEach(function(v){var o=document.createElement("option");o.value=v;o.textContent=v;el.appendChild(o);});}
fill("cat",Array.from(new Set(D.rows.map(function(r){return r.category||"Unknown";}))).sort());
fill("chain",Array.from(new Set(D.rows.flatMap(function(r){return r.chains;}))).sort());
function visible(){var rows=D.rows.filter(function(r){
 if(state.watchonly&&!r.watch)return false;
 if(state.cat&&(r.category||"Unknown")!==state.cat)return false;
 if(state.chain&&r.chains.indexOf(state.chain)<0)return false;
 if(r.tvl<state.mintvl)return false;
 if(state.q&&(r.name+" "+r.slug).toLowerCase().indexOf(state.q)<0)return false;
 return true;});
 var k=state.sort;
 rows.sort(function(a,b){var x,y;
  if(k==="name"){x=a.name.toLowerCase();y=b.name.toLowerCase();return (x<y?-1:x>y?1:0)*state.dir;}
  if(k==="change"){x=a.change==null?-999:a.change;y=b.change==null?-999:b.change;}
  else if(k==="tvl"){x=a.tvl;y=b.tvl;}
  else if(k==="implied"){x=a.implied;y=b.implied;}
  else{x=a.rank;y=b.rank;}
  return (x-y)*state.dir;});
 return rows;}
function render(){var rows=visible();
 document.getElementById("count").textContent="Showing "+rows.length+" of "+D.rows.length+
  " protocols - click a row for valuation breakdown and farm plan";
 document.getElementById("rows").innerHTML=rows.map(function(r){
  var ch=r.change==null?"-":(r.change>=0?"+":"")+r.change.toFixed(1)+"%";
  var cls=r.change==null?"":(r.change>=0?"pos":"neg");
  return "<tr data-slug='"+esc(r.slug)+"'><td class='rank'>"+r.rank+"</td>"+
  "<td><div class='pname'>"+esc(r.name)+"</div><div class='pslug'>"+esc(r.slug)+"</div></td>"+
  "<td><span class='chip'>"+esc(r.category||"Unknown")+"</span></td>"+
  "<td class='num'>"+fmt(r.tvl)+"</td><td class='num "+cls+"'>"+ch+"</td>"+
  "<td>"+r.chains.length+" chain"+(r.chains.length===1?"":"s")+"</td>"+
  "<td class='num'><b>"+fmt(r.implied)+"</b><div class='bar'><i style='width:"+
  Math.max(2,Math.round(100*r.implied/maxImplied))+"%'></i></div></td>"+
  "<td>"+(r.watch?"<span class='chip watch'>watchlist</span>":"")+"</td></tr>";}).join("");
 Array.prototype.forEach.call(document.querySelectorAll("#rows tr"),function(tr){
  tr.addEventListener("click",function(){detail(tr.getAttribute("data-slug"));});});}
function detail(slug){var r=D.rows.filter(function(x){return x.slug===slug;})[0];if(!r)return;
 var steps=farmSteps({name:r.name,category:r.category,chains:r.chains});
 var kv=[["TVL (snapshot)",fmt(r.tvl)],["Category",r.category||"Unknown"],
  ["Category multiple",r.multiple+"x TVL"],["Launch likelihood",Math.round(r.likelihood*100)+"%"],
  ["7d growth factor",r.growth+"x"],["Chain factor ("+r.chains.length+" chains)",r.chainFactor+"x"],
  ["Age factor",r.ageFactor+"x"],["Scale factor (mega-TVL dampening)",r.scaleFactor+"x"],
  ["Volatility / parent discount",(r.volatilityFactor*r.parentFactor).toFixed(2)+"x"],
  ["Implied value (rank #"+r.rank+")",fmt(r.implied)]];
 document.getElementById("sheet").innerHTML=
  "<button class='close' id='close'>Close</button><h2>#"+r.rank+" "+esc(r.name)+"</h2>"+
  "<div class='meta'>"+esc(r.slug)+" | "+esc(r.category||"Unknown")+" | "+
  esc(r.chains.join(", ")||"chain n/a")+(r.watch?" | watchlist":"")+"</div>"+
  "<p>Implied value = TVL x category multiple x launch likelihood x growth x chain x age. "+
  "The likelihood discount is why huge exchanges and vault curators do not swamp genuine "+
  "pre-token protocols.</p><div class='kv'>"+
  kv.map(function(p){return "<span>"+esc(p[0])+"</span><b>"+esc(p[1])+"</b>";}).join("")+"</div>"+
  "<h3>Farm plan</h3><ol>"+steps.map(function(s){return "<li>"+esc(s)+"</li>";}).join("")+"</ol>";
 document.getElementById("overlay").hidden=false;
 document.getElementById("close").addEventListener("click",function(){
  document.getElementById("overlay").hidden=true;});}
document.getElementById("overlay").addEventListener("click",function(e){
 if(e.target===this)this.hidden=true;});
["q","cat","chain","mintvl","watchonly","sort"].forEach(function(id){
 document.getElementById(id).addEventListener("input",function(e){
  if(id==="q")state.q=e.target.value.trim().toLowerCase();
  else if(id==="mintvl")state.mintvl=Number(e.target.value);
  else if(id==="watchonly")state.watchonly=e.target.checked;
  else if(id==="sort"){state.sort=e.target.value;state.dir=1;}
  else state[id]=e.target.value;
  render();});});
Array.prototype.forEach.call(document.querySelectorAll("th[data-k]"),function(th){
 th.addEventListener("click",function(){var k=th.getAttribute("data-k");
  if(state.sort===k)state.dir=-state.dir;else{state.sort=k;state.dir=k==="rank"||k==="name"?1:-1;}
  document.getElementById("sort").value=k;render();});});
document.getElementById("model").innerHTML="<h2>How the valuation works</h2>"+
 "<p>Implied value = TVL x category multiple x launch likelihood x growth factor "+
 "(7d TVL change, clamped 0.85-1.25x) x chain factor (+1% per chain, max +20%) x age factor "+
 "(young 0.9x, 2-4 years 1.05x, older without a token 0.95x). TVL above $1B counts at 35% "+
  "(FDV/TVL compresses at scale), a weekly TVL swing over 50% is discounted 0.7x as likely "+
  "incentive or data noise, and a short documented list of parent-token products (for example "+
  "CCIP under Chainlink) is discounted further. Multiples reflect typical "+
 "FDV/TVL of listed peers; likelihood discounts categories that rarely airdrop.</p>"+
 "<table><thead><tr><th>Category</th><th class='num'>Multiple</th>"+
 "<th class='num'>Launch likelihood</th></tr></thead><tbody>"+
 D.meta.model.map(function(m){return "<tr><td>"+esc(m[0])+"</td><td class='num'>"+m[1]+
  "x</td><td class='num'>"+Math.round(m[2]*100)+"%</td></tr>";}).join("")+"</tbody></table>";
render();
`;

function buildAppJs() {
  // Embed the exact farmSteps source used for board.json so the
  // dashboard detail view shows identical farm plans.
  return APP_JS_HEAD + "\nvar farmSteps = " + farmSteps.toString() + ";\n";
}

// ------------------------------------------------------------------ main
function pickInput() {
  const candidates = ["/input/snapshot.json", join(HERE, "snapshot.json"),
    join(process.cwd(), "snapshot.json")];
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error("snapshot.json not found in /input, beside main.ts, or cwd");
}
function pickOutput() {
  if (process.env.RADAR_OUTPUT) return process.env.RADAR_OUTPUT;
  try {
    mkdirSync("/output", { recursive: true });
    accessSync("/output", constants.W_OK);
    return "/output";
  } catch {
    return join(HERE, "output");
  }
}
function writeJson(path, obj) {
  writeFileSync(path, JSON.stringify(obj, null, 1) + "\n");
}

function main() {
  const snapshot = JSON.parse(readFileSync(pickInput(), "utf8"));
  const asOf = snapshot.as_of || null;
  const protocols = (snapshot.protocols || []).slice()
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const bySlug = new Map(protocols.map((p) => [p.slug, p]));
  const watchlist = (snapshot.watchlist || []).filter((s) => bySlug.has(s));

  const scored = new Map();
  for (const p of protocols) scored.set(p.slug, valueProtocol(p, asOf));
  const byValue = (a, b) =>
    scored.get(b.slug).implied - scored.get(a.slug).implied ||
    (a.slug < b.slug ? -1 : 1);

  const selected = new Map();
  for (const slug of watchlist) selected.set(slug, bySlug.get(slug));
  const target = Math.min(4000, Math.max(220, watchlist.length));
  const additions = protocols
    .filter((p) => !selected.has(p.slug) && !hasToken(p) && !isExcludedProduct(p))
    .sort(byValue);
  for (const p of additions) {
    if (selected.size >= target) break;
    selected.set(p.slug, p);
  }
  const ranked = Array.from(selected.values()).sort(byValue);

  const rows = ranked.map((p, i) => ({
    slug: p.slug,
    name: p.name || p.slug,
    rank: i + 1,
    implied_value_usd: scored.get(p.slug).implied,
    farm_steps: farmSteps(p),
  }));

  const out = pickOutput();
  const dashDir = join(out, "dashboard");
  const shotDir = join(out, "screenshots");
  mkdirSync(dashDir, { recursive: true });
  mkdirSync(shotDir, { recursive: true });

  writeJson(join(out, "board.json"), { rows });

  const watchSet = new Set(watchlist);
  const data = {
    meta: {
      as_of: asOf, source: snapshot.source || "snapshot",
      protocols: protocols.length, watchlist: watchlist.length,
      model: Object.keys(CATEGORY_MODEL).sort()
        .map((k) => [k, CATEGORY_MODEL[k][0], CATEGORY_MODEL[k][1]]),
    },
    rows: ranked.map((p, i) => {
      const v = scored.get(p.slug);
      return {
        rank: i + 1, slug: p.slug, name: p.name || p.slug,
        category: p.category || null,
        chains: (p.chains || []).slice().sort(),
        tvl: p.tvl_usd, change: p.change_7d == null ? null : round4(p.change_7d),
        implied: v.implied, multiple: v.multiple, likelihood: v.likelihood,
        growth: v.growth, chainFactor: v.chainFactor, ageFactor: v.ageFactor,
        scaleFactor: v.scaleFactor, volatilityFactor: v.volatilityFactor,
        parentFactor: v.parentFactor,
        watch: watchSet.has(p.slug),
      };
    }),
  };
  const appJs = buildAppJs();
  writeFileSync(join(dashDir, "index.html"), INDEX_HTML);
  writeFileSync(join(dashDir, "style.css"), STYLE_CSS);
  writeFileSync(join(dashDir, "app.js"), appJs);
  writeFileSync(join(dashDir, "data.js"),
    "window.RADAR_DATA = " + JSON.stringify(data) + ";\n");

  // Copy screenshots shipped with the entry, if present.
  const shotMeta = [];
  for (const dir of [join(HERE, "screenshots"), join(process.cwd(), "screenshots")]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      if (!name.toLowerCase().endsWith(".png")) continue;
      const src = join(dir, name);
      copyFileSync(src, join(shotDir, name));
      const bytes = readFileSync(src);
      shotMeta.push({
        file: "screenshots/" + name, bytes: statSync(src).size,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
    if (shotMeta.length) break;
  }

  // Dossier: dashboard source (capped at 65,536 bytes) + screenshot
  // metadata. NOTE: regenerate with the kit's buildDossier before
  // submission; this is a faithful stand-in with the same inputs.
  const sourceParts = [
    ["dashboard/index.html", INDEX_HTML],
    ["dashboard/style.css", STYLE_CSS],
    ["dashboard/app.js", appJs],
  ];
  let budget = 65536;
  const sourceFiles = sourceParts.map(([file, text]) => {
    const take = Math.max(0, Math.min(budget, Buffer.byteLength(text)));
    budget -= take;
    return { file, bytes: Buffer.byteLength(text),
      text: Buffer.from(text).subarray(0, take).toString("utf8") };
  });
  writeJson(join(out, "dossier.json"), {
    format: "token-launch-radar/dossier-standin/v1",
    note: "Regenerate with the kit buildDossier before submission.",
    title: "Token Launch Radar",
    summary: "Pre-token protocols ranked by airdrop-weighted implied FDV " +
      "(TVL x category multiple x launch likelihood x growth x chain x age), " +
      "with concrete farm plans and a sortable, filterable offline dashboard.",
    as_of: asOf, board_rows: rows.length, watchlist_covered: watchlist.length,
    top10: rows.slice(0, 10).map((r) => ({
      rank: r.rank, slug: r.slug, name: r.name, implied_value_usd: r.implied_value_usd,
    })),
    dashboard_source: sourceFiles,
    dashboard_source_bytes: sourceParts.reduce((n, [, t]) => n + Buffer.byteLength(t), 0),
    screenshots: shotMeta,
  });

  console.log("board rows=" + rows.length + " watchlist=" + watchlist.length +
    " output=" + out);
}

main();
