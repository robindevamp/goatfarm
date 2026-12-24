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
  const hist = (doc.markets && doc.markets.hist) || {};
  if (bnb > 0) {
    // price every bStock each refresh; keep a small price history for sparklines
    await Promise.all(L.STOCKS.map(async s => {
      const out = await L.quoteV3(s.a, L.WBNB, 10n ** 18n, 10000).catch(() => 0n)
              || await L.quoteV3(s.a, L.WBNB, 10n ** 18n, 2500).catch(() => 0n);
      const b = Number(out) / 1e18;
      if (b > 0) {
        const usd = b * bnb;
        px[s.t] = { bnb: b, usd };
        const arr = hist[s.t] || [];
        arr.push(Math.round(usd * 1e4) / 1e4);
        hist[s.t] = arr.slice(-40);
      }
    }));
  }
  doc.markets = { at: now, bnbUsd: bnb, px, hist };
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
  }
  await refreshMarkets(doc, now).catch(() => {});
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
