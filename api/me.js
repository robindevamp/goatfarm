// Goat Farm — a single farmer's view: balance, ballot, conviction, barn (vault), claims.
const L = require("./_lib");
const C = require("./_core");
const X = require("./_desk");

module.exports = async (req, res) => {
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  const now = Date.now();
  try {
    const q = req.query || {};
    let w; try { w = L.getAddress(q.a || q.wallet); } catch { return res.status(200).end(JSON.stringify({ error: "bad wallet" })); }
    const doc = await L.readDoc();
    const token = doc.ca;
    const sess = token ? L.sessionAt(doc.t0, now) : { id: 0, start: 0, end: 0 };
    const bal = token ? await L.balanceOf(token.ca, w).catch(() => 0n) : 0n;
    const streak = (doc.conviction[w] || {}).streak || 0;
    const wt = token ? C.weightOf(doc, w, sess, now) : 0n;
    const mk = doc.markets || { bnbUsd: 0, px: {} };

    // barn / vault → claimable assets
    const v = doc.vault[w] || {};
    const barn = []; let usd = 0;
    for (const k of Object.keys(v)) {
      const amt = L.big(v[k]); if (amt <= 0n) continue;
      if (k === "GOAT") {
        const n = Number(amt) / (token ? 10 ** token.decimals : 1e18);
        const val = n * ((token && token.price.bnb) || 0) * (mk.bnbUsd || 0);
        barn.push({ asset: "GOAT", amount: n, value: val }); usd += val;
      } else {
        const s = L.STOCK_BY_T[k]; const n = Number(amt) / 1e18;
        const px = (mk.px[k] && mk.px[k].usd) || 0; const val = n * px;
        barn.push({ asset: k, name: s ? s.n : k, amount: n, value: val }); usd += val;
      }
    }

    res.status(200).end(JSON.stringify({
      wallet: w,
      balance: token ? Number(bal) / 10 ** token.decimals : 0,
      ballot: doc.ballots[w] || null,
      streak, mult: X.MULT(streak),
      weight: Number(wt),
      barn, claimableUsd: usd,
      claims: (doc.claimsLog || []).filter(c => L.lc(c.w) === L.lc(w)).slice(0, 20),
      live: X.live(),
    }));
  } catch (e) {
    res.status(200).end(JSON.stringify({ error: String(e).slice(0, 160) }));
  }
};
