"use strict";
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

var farmSteps = function farmSteps(p) {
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
};
