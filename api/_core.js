// Goat Farm — engine. Token detection, time-weighted voting, tally, and bell resolution.
const L = require("./_lib");
const X = require("./_desk");

// ───────────────────────── token ─────────────────────────
const NAME = L.selector("name()"), SYM = L.selector("symbol()"), DEC = L.selector("decimals()");
function decodeStr(hex) {
  try {
    if (!hex || hex === "0x") return "";
    // dynamic string: [offset][len][data]
    const len = Number(L.big("0x" + L.word(hex, 1)));
    const raw = hex.slice(2 + 2 * 64, 2 + 2 * 64 + len * 2);
    return Buffer.from(raw, "hex").toString("utf8");
  } catch { return ""; }
}
async function tokenInfo(ca) {
  const [nm, sy, de, sup] = await Promise.all([
    L.ethCall(ca, NAME).catch(() => "0x"),
    L.ethCall(ca, SYM).catch(() => "0x"),
    L.ethCall(ca, DEC).catch(() => "0x"),
    L.totalSupply(ca).catch(() => 0n),
  ]);
  const decimals = Number(L.big(de)) || 18;
  const dead = await L.balanceOf(ca, L.DEAD).catch(() => 0n);
  // price: prefer a live quote from Dexscreener (covers the Flap bonding curve AND
  // Pancake after migration); fall back to an on-chain Pancake V3 quote.
  let priceBnb = 0, venue = "flap-curve";
  try {
    const j = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + ca).then(r => r.json());
    const pairs = (j && j.pairs) || [];
    const p = pairs.find(x => x.baseToken && L.lc(x.baseToken.address) === L.lc(ca)) || pairs[0];
    if (p && p.priceNative && Number(p.priceNative) > 0) { priceBnb = Number(p.priceNative); venue = p.dexId || "dex"; }
  } catch {}
  if (priceBnb <= 0) {
    const one = 10n ** BigInt(decimals);
    for (const fee of [10000, 2500, 500, 100]) {
      const out = await L.quoteV3(ca, L.WBNB, one, fee).catch(() => 0n);
      if (out > 0n) { priceBnb = Number(out) / 1e18; venue = "pancake-v3"; break; }
    }
  }
  return {
    ca, name: decodeStr(nm) || "GOAT", symbol: decodeStr(sy) || "GOAT", decimals,
    supply: Number(sup) / 10 ** decimals, burned: Number(dead) / 10 ** decimals,
    price: { bnb: priceBnb, venue }, url: "https://flap.sh/bnb/" + ca,
  };
}

// The GoatFarm tax-vault factory. Any token launched from it (via Flap "Launch from
// Factory") gets a vault here, and the vault stores the token as taxToken() — so we can
// auto-discover the official $GOAT CA with no manual step.
const FACTORY = "0x3637a35fd5c15946e84b29960c796d6e6cf76713";
const TAX_SEL = L.selector("taxToken()");

// List contracts our factory has deployed (its vaults), newest first.
async function factoryCreations() {
  const key = (process.env.BSCSCAN_API_KEY || process.env.ETHERSCAN_API_KEY || "").trim();
  const addrs = [];
  const pushCreates = arr => { for (const t of arr) if (t.type === "create" && t.contractAddress) addrs.push(t.contractAddress); };
  // Keyless first: public BSC Blockscout
  try {
    const j = await fetch(`https://bsc.blockscout.com/api/v2/addresses/${FACTORY}/internal-transactions`, { headers: { accept: "application/json" } }).then(r => r.json());
    for (const t of ((j && j.items) || [])) { const c = t.created_contract && (t.created_contract.hash || t.created_contract.address); if (c) addrs.push(c); }
  } catch {}
  // Reliable with a free BscScan key
  if (!addrs.length && key) {
    try {
      const j = await fetch(`https://api.bscscan.com/api?module=account&action=txlistinternal&address=${FACTORY}&sort=desc&page=1&offset=100&apikey=${key}`).then(r => r.json());
      if (j && j.status === "1" && Array.isArray(j.result)) pushCreates(j.result);
    } catch {}
    if (!addrs.length) {
      try {
        const j = await fetch(`https://api.etherscan.io/v2/api?chainid=56&module=account&action=txlistinternal&address=${FACTORY}&sort=desc&page=1&offset=100&apikey=${key}`).then(r => r.json());
        if (j && j.status === "1" && Array.isArray(j.result)) pushCreates(j.result);
      } catch {}
    }
  }
  return addrs;
}

// Auto-detect the launched $GOAT: newest factory vault whose taxToken() is a real token.
async function detectCA() {
  const creations = await factoryCreations().catch(() => []);
  for (const vault of creations) {
    const out = await L.ethCall(vault, TAX_SEL).catch(() => null);
    if (!out || out.length < 66) continue;
    if (L.big("0x" + out.slice(2, 66)) === 0n) continue; // beacon/impl → no token
    return "0x" + out.slice(-40);
  }
  return null;
}

// Total $GOAT already owed to voters' barns (held in the treasury until claimed).
function owedGoat(doc) {
  let s = 0n;
  const v = doc.vault || {};
  for (const w of Object.keys(v)) s += L.big((v[w] || {}).GOAT || "0");
  return s;
}
// The live trough pot = treasury's on-chain $GOAT balance minus barn-owed. Raw (wei).
async function potAvailableRaw(doc, caAddr) {
  const bal = await L.balanceOf(caAddr, L.FUND).catch(() => 0n);
  const owed = owedGoat(doc);
  return bal > owed ? bal - owed : 0n;
}

// Find our factory's vault for a given token (to flush its tax to the treasury).
async function findVault(ca) {
  const creations = await factoryCreations().catch(() => []);
  for (const v of creations) {
    const out = await L.ethCall(v, TAX_SEL).catch(() => null);
    if (out && out.length >= 66 && L.lc("0x" + out.slice(-40)) === L.lc(ca)) return v;
  }
  return null;
}

async function findToken(doc) {
  // 1) manual override (OFFICIAL_CA env) always wins
  if (L.OVERRIDE_CA) {
    if (doc.ca && L.lc(doc.ca.ca) === L.OVERRIDE_CA) return doc.ca;
    const info = await tokenInfo(L.OVERRIDE_CA).catch(() => null);
    if (info) { info.dev = L.DEV; return info; }
  }
  // 2) already locked onto a token
  if (doc.ca && doc.ca.ca) return doc.ca;
  // 3) auto-discover from the factory (throttled to ~30s between scans)
  const now = Date.now();
  if (now - (doc.scanAt || 0) < 30000) return null;
  doc.scanAt = now;
  const ca = await detectCA().catch(() => null);
  if (!ca) return null;
  const info = await tokenInfo(ca).catch(() => null);
  if (!info) return null;
  info.dev = L.DEV;
  return info;
}

// ───────────────────────── voting weight (time-weighted × conviction) ─────────────────────────
function avgBal(doc, w, sess, now) {
  const tw = doc.twab[w];
  if (tw && tw.s === sess.id && now > sess.start) {
    const area = L.big(tw.a) + L.big(tw.lb) * BigInt(Math.max(0, now - (tw.lt || sess.start)));
    const span = BigInt(Math.max(1, now - sess.start));
    return area / span;
  }
  return tw ? L.big(tw.lb) : 0n;
}
function weightOf(doc, w, sess, now) {
  const base = avgBal(doc, w, sess, now);
  const streak = (doc.conviction[w] || {}).streak || 0;
  // scale by 1000x multiplier (×1.0..×2.0) to keep integer math
  return base * BigInt(Math.round(X.MULT(streak) * 1000)) / 1000n;
}
function tally(doc, sess, now) {
  const skip = new Set([L.lc(L.FUND), L.lc(L.DEV), L.DEAD]);
  const stocks = {}, fates = {}; let total = 0n; const rows = [];
  for (const w of Object.keys(doc.ballots)) {
    if (skip.has(L.lc(w))) continue;
    const b = doc.ballots[w]; const wt = weightOf(doc, w, sess, now);
    if (wt <= 0n) continue;
    total += wt; rows.push({ w, stock: b.stock, fate: b.fate, wt });
    if (b.stock) stocks[b.stock] = (stocks[b.stock] || 0n) + wt;
    if (b.fate)  fates[b.fate]  = (fates[b.fate]  || 0n) + wt;
  }
  return { stocks, fates, total, rows };
}
function pickMax(obj) {
  let best = null, bw = -1n;
  for (const k of Object.keys(obj)) if (obj[k] > bw) { bw = obj[k]; best = k; }
  return best;
}

// ───────────────────────── tick: sample balances for TWAB ─────────────────────────
async function sampleTwab(doc, ca, sess, now) {
  const voters = Object.keys(doc.ballots);
  if (!voters.length) return;
  const bals = await L.balancesOf(ca, voters).catch(() => null);
  if (!bals) return;
  voters.forEach((w, i) => {
    const bal = bals[i] || 0n;
    const tw = doc.twab[w] || { a: "0", lb: "0", lt: sess.start, s: sess.id };
    if (tw.s !== sess.id) { tw.a = "0"; tw.lt = sess.start; tw.lb = bal.toString(); tw.s = sess.id; }
    else {
      const add = L.big(tw.lb) * BigInt(Math.max(0, now - (tw.lt || sess.start)));
      tw.a = (L.big(tw.a) + add).toString(); tw.lt = now; tw.lb = bal.toString();
    }
    doc.twab[w] = tw;
  });
}

// ───────────────────────── resolve a finished bell ─────────────────────────
async function resolve(doc, ca, endedSess, now) {
  const t = tally(doc, endedSess, endedSess.end);
  const winStock = pickMax(t.stocks);
  const winFate  = pickMax(t.fates) || "graze";
  const bell = {
    id: endedSess.id, at: endedSess.end, winStock, winFate,
    pot: "0", stockBnb: "0", voters: t.rows.length, burned: "0", poured: "0",
  };

  if (X.live() && !L.HOLD && ca && winStock) {
    const dec = ca.decimals;
    const reserve = L.big("0x2386f26fc10000"); // 0.01 BNB gas reserve
    const bal = await X.fundBnb();
    const budget = bal > reserve ? bal - reserve : 0n;
    const stockBudget = budget * 60n / 100n;
    const buybackBudget = budget - stockBudget;

    // Part A — buy the winning bStock, credit to its voters by weight
    const stk = L.STOCK_BY_T[winStock];
    if (stk && stockBudget > 0n) {
      const got = await X.buyWithBnb(stk.a, stockBudget);
      if (got && got > 0n) {
        bell.stockBnb = stockBudget.toString();
        const sw = t.rows.filter(r => r.stock === winStock);
        const sum = sw.reduce((a, r) => a + r.wt, 0n) || 1n;
        for (const r of sw) {
          const share = got * r.wt / sum;
          doc.vault[r.w] = doc.vault[r.w] || {};
          doc.vault[r.w][winStock] = (L.big(doc.vault[r.w][winStock] || "0") + share).toString();
        }
      }
    }

    // Part B — buyback GOAT into the treasury, then apply the winning fate to the
    // AVAILABLE pot = treasury's live on-chain $GOAT balance minus what is already owed
    // to voters' barns (so manual seeding and buybacks both count, barns stay protected).
    if (buybackBudget > 0n) await X.buyWithBnb(ca.ca, buybackBudget);
    let pot = await potAvailableRaw(doc, ca.ca);
    bell.pot = pot.toString();
    if (pot > 0n) {
      if (winFate === "cull") {
        if (await X.burn(ca.ca, pot)) { doc.stats.burned = (L.big(doc.stats.burned) + pot).toString(); bell.burned = pot.toString(); pot = 0n; }
      } else if (winFate === "milk") {
        const mw = t.rows.filter(r => r.fate === "milk"); const sum = mw.reduce((a, r) => a + r.wt, 0n);
        if (sum > 0n) {
          for (const r of mw) {
            const share = pot * r.wt / sum;
            doc.vault[r.w] = doc.vault[r.w] || {};
            doc.vault[r.w].GOAT = (L.big(doc.vault[r.w].GOAT || "0") + share).toString();
          }
          doc.stats.poured = (L.big(doc.stats.poured) + pot).toString(); bell.poured = pot.toString(); pot = 0n;
        }
      } else if (winFate === "golden") {
        const entries = t.rows.map(r => [r.w, r.wt]);
        const winner = await X.weightedPick(entries);
        if (winner) {
          doc.vault[winner] = doc.vault[winner] || {};
          doc.vault[winner].GOAT = (L.big(doc.vault[winner].GOAT || "0") + pot).toString();
          doc.stats.poured = (L.big(doc.stats.poured) + pot).toString(); bell.poured = pot.toString(); bell.goldenWinner = winner; pot = 0n;
        }
      } else if (winFate === "fence") {
        // simplified: lock the pot to dEaD (liquidity rooting refined post-launch)
        if (await X.burn(ca.ca, pot)) { doc.stats.rootedBnb = doc.stats.rootedBnb; bell.rooted = pot.toString(); pot = 0n; }
      } // graze: keep pot
    }
    doc.pot = pot.toString();
    doc.stats.boughtBackBnb = (L.big(doc.stats.boughtBackBnb) + buybackBudget).toString();
    doc.stats.stockBnb = (L.big(doc.stats.stockBnb) + L.big(bell.stockBnb)).toString();
    doc.stats.bells = (doc.stats.bells || 0) + 1;
  }

  // conviction streaks: voters with weight carry a streak, others reset
  for (const r of t.rows) {
    const c = doc.conviction[r.w] || { streak: 0 };
    c.streak = Math.min(X.STREAK_CAP, (c.streak || 0) + 1); c.lastSession = endedSess.id;
    doc.conviction[r.w] = c;
  }
  for (const w of Object.keys(doc.conviction)) {
    if (!t.rows.find(r => r.w === w) && doc.conviction[w].lastSession !== endedSess.id) doc.conviction[w].streak = 0;
  }

  doc.ledger = doc.ledger || []; doc.ledger.unshift(bell); doc.ledger = doc.ledger.slice(0, 200);
  doc.ballots = {}; // fresh ballots next bell (conviction + vault persist)
  doc.lastResolve = endedSess.id;
}

module.exports = { tokenInfo, findToken, findVault, potAvailableRaw, owedGoat, tally, pickMax, weightOf, avgBal, sampleTwab, resolve };
