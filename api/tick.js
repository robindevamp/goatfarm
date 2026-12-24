// Goat Farm — the keeper. Advances bells, samples balances for time-weighted voting,
// resolves finished bells (buys stock + buyback + applies the winning fate). Idempotent.
const L = require("./_lib");
const C = require("./_core");
const X = require("./_desk");

async function refreshMarkets(doc, now) {
  if (doc.markets && now - (doc.markets.at || 0) < 45000) return;
  const bnb = await L.bnbUsd().catch(() => 0);
  const prev = (doc.markets && doc.markets.px) || {};
  const px = Object.assign({}, prev);
  // one-time history reset when the pricing method changes, so sparklines/% stay consistent
  let hist = (doc.markets && doc.markets.hist) || {};
  if (doc.marketsV !== 3) { hist = {}; for (const k of Object.keys(px)) delete px[k]; doc.marketsV = 3; }
  if (bnb > 0) {
    // price every bStock each refresh, in small batches to avoid RPC rate limits;
    // keep a short price history for sparklines
    const fees = [10000, 2500, 500, 100];
    const AMT = 10n ** 15n; // 0.001 token — near-spot price, avoids slippage on thin pools
    for (let i = 0; i < L.STOCKS.length; i += 6) {
      const batch = L.STOCKS.slice(i, i + 6);
      await Promise.all(batch.map(async s => {
        // take the BEST (deepest) pool across fee tiers to avoid dust pools; USDT → USD directly, WBNB fallback
        let usd = 0;
        for (const f of fees) { const o = await L.quoteV3(s.a, L.USDT, AMT, f).catch(() => 0n); const v = Number(o) / Number(AMT); if (v > usd) usd = v; }
        if (usd < 0.01 && bnb > 0) {
          let b = 0;
          for (const f of fees) { const o = await L.quoteV3(s.a, L.WBNB, AMT, f).catch(() => 0n); const v = Number(o) / Number(AMT); if (v > b) b = v; }
          if (b > 0) usd = b * bnb;
        }
        if (usd > 0.001) {
          px[s.t] = { bnb: bnb > 0 ? usd / bnb : 0, usd };
          const arr = hist[s.t] || [];
          arr.push(Math.round(usd * 1e4) / 1e4);
          hist[s.t] = arr.slice(-40);
        }
      }));
    }
  }
  doc.markets = { at: now, bnbUsd: bnb, px, hist };
}

// Real market sparklines: pull each bStock's 1-day price history from CoinGecko
// (by BSC contract address). Refresh a few per tick, cache ~30 min, to respect rate limits.
async function refreshCharts(doc, now) {
  doc.spark = doc.spark || {};
  const TTL = 30 * 60 * 1000;
  const stale = L.STOCKS.filter(s => { const e = doc.spark[s.t]; return !e || (now - (e.at || 0)) > TTL; });
  if (!stale.length) return;
  const batch = stale.slice(0, 4);
  await Promise.all(batch.map(async s => {
    try {
      const u = `https://api.coingecko.com/api/v3/coins/binance-smart-chain/contract/${s.a}/market_chart?vs_currency=usd&days=1`;
      const r = await fetch(u, { headers: { accept: "application/json" } });
      if (!r.ok) return;
      const j = await r.json();
      const prices = (j && j.prices) || [];
      if (prices.length < 4) return;
      const N = 32, step = (prices.length - 1) / (N - 1), pts = [];
      for (let i = 0; i < N; i++) { const v = prices[Math.round(i * step)][1]; if (isFinite(v)) pts.push(Math.round(v * 1e4) / 1e4); }
      if (pts.length >= 4) doc.spark[s.t] = { at: now, pts };
    } catch {}
  }));
}

async function runTick(doc, now) {
  const ca = await C.findToken(doc).catch(() => null);
  if (ca) { doc.ca = ca; if (!doc.t0) doc.t0 = now; }
  if (doc.ca) {
    // refresh token facts
    const info = await C.tokenInfo(doc.ca.ca).catch(() => null);
    if (info) { info.dev = L.DEV; info.launchedAt = doc.t0; doc.ca = info; }
    const sess = L.sessionAt(doc.t0, now);
    const endedId = sess.id - 1;
    if (endedId >= 1 && (doc.lastResolve || 0) < endedId) {
      const endedSess = { id: endedId, start: doc.t0 + (endedId - 1) * L.SESS_MS, end: doc.t0 + endedId * L.SESS_MS, minutes: L.SESSION_MIN, status: "closed" };
      await C.resolve(doc, doc.ca, endedSess, now).catch(e => console.error("resolve", String(e).slice(0, 150)));
    }
    await C.sampleTwab(doc, doc.ca.ca, sess, now).catch(() => {});
    // auto-flush the tax vault → 90% treasury / 10% dev (permissionless; FUND pays gas)
    if (!doc.vaultAddr) { const v = (process.env.VAULT_ADDR || "").trim() || await C.findVault(doc.ca.ca).catch(() => null); if (v) doc.vaultAddr = v; }
    if (doc.vaultAddr && X.live() && now - (doc.flushAt || 0) > 90000) {
      doc.flushAt = now;
      const pend = await X.pendingRevenue(doc.vaultAddr).catch(() => 0n);
      if (pend > 2n * 10n ** 15n) await X.distribute(doc.vaultAddr).catch(() => {}); // > 0.002 BNB
    }
  }
  await refreshMarkets(doc, now).catch(() => {});
  await refreshCharts(doc, now).catch(() => {});
  doc.lastTick = now;
}

module.exports = async (req, res) => {
  const now = Date.now();
  try {
    const doc = await L.readDoc();
    await runTick(doc, now);
    await L.writeDoc(doc);
    res.setHeader("content-type", "application/json");
    res.status(200).end(JSON.stringify({ ok: true, now, session: doc.ca ? L.sessionAt(doc.t0, now) : null, live: X.live(), token: !!doc.ca }));
  } catch (e) {
    res.status(200).end(JSON.stringify({ ok: false, error: String(e).slice(0, 200) }));
  }
};
module.exports.runTick = runTick;
