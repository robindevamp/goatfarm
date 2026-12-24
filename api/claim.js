// Goat Farm — claim your barn. One signature; the treasury pays the gas.
const L = require("./_lib");
const X = require("./_desk");

function readJson(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === "object") return resolve(req.body);
    let b = ""; req.on("data", c => b += c); req.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({}); } });
  });
}
const claimMsg = (wallet, bucket) => `Goat Farm — claim my barn\nwallet: ${wallet}\nwindow: ${bucket}`;

module.exports = async (req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.method !== "POST") return res.status(200).end(JSON.stringify({ ok: false, error: "POST only" }));
  try {
    const { wallet, sig } = await readJson(req);
    let w; try { w = L.getAddress(wallet); } catch { return res.status(200).end(JSON.stringify({ ok: false, error: "bad wallet" })); }

    // accept a signature for the current OR previous 2-minute window; try the address in
    // raw / lower / checksum case (wallets differ: OKX lowercases, MetaMask checksums)
    const bucket = Math.floor(Date.now() / 120000);
    const candWallets = [String(wallet || ""), L.lc(wallet), w];
    let ok = false;
    for (const cw of candWallets) {
      for (const bk of [bucket, bucket - 1]) {
        try { if (L.lc(L.verifyMessage(claimMsg(cw, bk), sig)) === L.lc(w)) { ok = true; break; } } catch {}
      }
      if (ok) break;
    }
    if (!ok) return res.status(200).end(JSON.stringify({ ok: false, error: "bad signature" }));

    if (!X.live()) return res.status(200).end(JSON.stringify({ ok: false, error: "The Farmhand is still asleep — treasury/token not live yet." }));

    const doc = await L.readDoc();
    const now = Date.now();
    const last = (doc.claimAt || {})[w] || 0;
    if (now - last < 120000) return res.status(200).end(JSON.stringify({ ok: false, error: "one claim every 2 minutes" }));
    const v = doc.vault[w] || {};
    const keys = Object.keys(v).filter(k => L.big(v[k]) > 0n);
    if (!keys.length) return res.status(200).end(JSON.stringify({ ok: false, error: "barn is empty" }));

    const paid = [];
    for (const k of keys) {
      const amt = L.big(v[k]);
      const token = k === "GOAT" ? doc.ca.ca : (L.STOCK_BY_T[k] && L.STOCK_BY_T[k].a);
      if (!token) continue;
      const done = await X.send(token, w, amt);
      if (done) paid.push({ asset: k, amount: v[k] });
    }
    if (!paid.length) return res.status(200).end(JSON.stringify({ ok: false, error: "payout failed, try again" }));

    await L.updateDoc(d => {
      for (const p of paid) { if (d.vault[w]) d.vault[w][p.asset] = "0"; }
      d.claimAt = d.claimAt || {}; d.claimAt[w] = now;
      d.claimsLog = d.claimsLog || []; d.claimsLog.unshift({ w, at: now, assets: paid.map(p => p.asset) });
      d.claimsLog = d.claimsLog.slice(0, 300);
    });
    res.status(200).end(JSON.stringify({ ok: true, paid }));
  } catch (e) {
    res.status(200).end(JSON.stringify({ ok: false, error: String(e).slice(0, 160) }));
  }
};
