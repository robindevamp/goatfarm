// Goat Farm — seal a ballot (pick a bStock + pick a fate). Free signature, moves no funds.
const L = require("./_lib");

function readJson(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === "object") return resolve(req.body);
    let b = ""; req.on("data", c => b += c); req.on("end", () => { try { resolve(JSON.parse(b || "{}")); } catch { resolve({}); } });
  });
}
function ballotMsg(wallet, stock, fate, bell) {
  return `Goat Farm — seal your ballot\nwallet: ${wallet}\nstock: ${stock}\nfate: ${fate}\nbell: ${bell}`;
}

module.exports = async (req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.method !== "POST") return res.status(200).end(JSON.stringify({ ok: false, error: "POST only" }));
  try {
    const { wallet, stock, fate, sig } = await readJson(req);
    if (!stock || !L.STOCK_BY_T[stock]) return res.status(200).end(JSON.stringify({ ok: false, error: "bad stock" }));
    if (!fate || !L.FATE_KEYS.includes(fate)) return res.status(200).end(JSON.stringify({ ok: false, error: "bad fate" }));
    let w; try { w = L.getAddress(wallet); } catch { return res.status(200).end(JSON.stringify({ ok: false, error: "bad wallet" })); }

    const doc = await L.readDoc();
    if (!doc.ca) return res.status(200).end(JSON.stringify({ ok: false, error: "no token yet" }));
    const sess = L.sessionAt(doc.t0, Date.now());

    // Verify against the exact string the wallet signed. Different wallets return the
    // address in different case (OKX lowercases, MetaMask checksums), so try raw / lower /
    // checksum, and the current or just-rolled bell.
    const candWallets = [String(wallet || ""), L.lc(wallet), w];
    const candBells = [sess.id, sess.id - 1];
    let ok = false;
    for (const cw of candWallets) {
      for (const cb of candBells) {
        try { if (L.lc(L.verifyMessage(ballotMsg(cw, stock, fate, cb), sig)) === L.lc(w)) { ok = true; break; } } catch {}
      }
      if (ok) break;
    }
    if (!ok) return res.status(200).end(JSON.stringify({ ok: false, error: "signature mismatch" }));

    const bal = await L.balanceOf(doc.ca.ca, w).catch(() => 0n);
    if (bal <= 0n) return res.status(200).end(JSON.stringify({ ok: false, error: "hold $GOAT to seal a ballot" }));

    await L.updateDoc(d => {
      d.ballots[w] = { stock, fate, at: Date.now() };
      const tw = d.twab[w] || { a: "0", lb: "0", lt: sess.start, s: sess.id };
      if (tw.s !== sess.id) { tw.a = "0"; tw.lt = Date.now(); tw.lb = bal.toString(); tw.s = sess.id; }
      d.twab[w] = tw;
    });
    res.status(200).end(JSON.stringify({ ok: true, ballot: { stock, fate }, bell: sess.id }));
  } catch (e) {
    res.status(200).end(JSON.stringify({ ok: false, error: String(e).slice(0, 160) }));
  }
};
