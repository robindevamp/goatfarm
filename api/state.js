// Goat Farm — public state for the UI.
const L = require("./_lib");
const C = require("./_core");
const X = require("./_desk");
const { runTick } = require("./tick");

function pctMap(obj, total) {
  const out = {};
  for (const k of Object.keys(obj)) out[k] = total > 0n ? Number(obj[k] * 10000n / total) / 100 : 0;
  return out;
}

module.exports = async (req, res) => {
  const now = Date.now();
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  try {
    let doc = await L.readDoc();
    // lazy keeper: keep bells live even without an external cron
    if (now - (doc.lastTick || 0) > 20000) {
      try { await runTick(doc, now); await L.writeDoc(doc); } catch (e) { console.error("lazytick", String(e).slice(0, 120)); }
    }

    const token = doc.ca || null;
    const sess = token ? L.sessionAt(doc.t0, now) : { status: "pending", id: 0, start: 0, end: 0, minutes: L.SESSION_MIN };
    const t = token ? C.tally(doc, sess, now) : { stocks: {}, fates: {}, total: 0n, rows: [] };

    const fatesOut = L.FATES.map(f => ({
      ...f,
      pct: t.total > 0n ? Number((t.fates[f.k] || 0n) * 10000n / t.total) / 100 : 0,
      wallets: t.rows.filter(r => r.fate === f.k).length,
    }));
    const stockPct = pctMap(t.stocks, t.total);
    const stockWallets = {};
    for (const r of t.rows) if (r.stock) stockWallets[r.stock] = (stockWallets[r.stock] || 0) + 1;

    const fundBnb = token ? await X.fundBnb().catch(() => 0n) : 0n;
    const mk = doc.markets || { bnbUsd: 0, px: {} };
    // trough pot = treasury's live on-chain $GOAT balance minus barn-owed (Cách B)
    const potRaw = token ? await C.potAvailableRaw(doc, token.ca).catch(() => 0n) : 0n;
    const potGoat = Number(potRaw) / (token ? 10 ** token.decimals : 1e18);

    res.status(200).end(JSON.stringify({
      chainId: L.CHAIN_ID, now, paused: L.PAUSED, live: X.live(), store: L.STORE,
      session: sess,
      token: token ? {
        ca: token.ca, name: token.name, symbol: token.symbol, decimals: token.decimals,
        supply: token.supply, burned: token.burned, price: token.price,
        priceUsd: (token.price.bnb || 0) * (mk.bnbUsd || 0),
        mcUsd: token.supply * (token.price.bnb || 0) * (mk.bnbUsd || 0),
        url: token.url, launchedAt: doc.t0,
      } : null,
      markets: { bnbUsd: mk.bnbUsd, px: mk.px, hist: mk.hist || {}, spark: doc.spark || {} },
      stocks: L.STOCKS,
      fates: fatesOut,
      ballot: { stocks: stockPct, stockWallets, lead: C.pickMax(t.stocks), leadFate: C.pickMax(t.fates) },
      pot: { goat: potGoat, usd: potGoat * ((token && token.price.bnb) || 0) * (mk.bnbUsd || 0) },
      treasury: { wallet: L.FUND, dev: L.DEV, bnb: Number(fundBnb) / 1e18, holdings: doc.treasury || [] },
      stats: doc.stats || {},
      ledger: (doc.ledger || []).slice(0, 40),
      voters: t.rows.length,
    }));
  } catch (e) {
    res.status(200).end(JSON.stringify({ error: String(e).slice(0, 200), paused: L.PAUSED }));
  }
};
