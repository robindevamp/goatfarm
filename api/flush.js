// Force-flush the tax vault (permissionless distribute: 90% treasury / 10% dev) and report.
const L = require("./_lib");
const X = require("./_desk");
const C = require("./_core");
const { Contract } = require("ethers");

module.exports = async (req, res) => {
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  const out = {};
  try {
    const doc = await L.readDoc();
    out.live = X.live();
    let vault = (doc.vaultAddr || process.env.VAULT_ADDR || "").trim();
    if (!vault && doc.ca) vault = await C.findVault(doc.ca.ca).catch(() => null);
    out.vaultSet = !!vault;
    if (!vault) { out.err = "no vault address"; return res.status(200).end(JSON.stringify(out)); }
    try { const p = await X.pendingRevenue(vault); out.pendingBnb = Number(p) / 1e18; } catch (e) { out.pendErr = String(e).slice(0, 120); }
    if (!X.live()) { out.err = "not live (TREASURY_KEY/PAUSED)"; return res.status(200).end(JSON.stringify(out)); }
    try {
      const c = new Contract(vault, ["function distribute()"], X.signer());
      const tx = await c.distribute();
      out.sent = true;
      const r = await tx.wait();
      out.distributed = true;
      out.status = r && r.status;
    } catch (e) { out.distributeErr = String((e && (e.shortMessage || e.info?.error?.message || e.message)) || e).slice(0, 220); }
    doc.vaultAddr = vault; await L.writeDoc(doc);
    out.ok = true;
  } catch (e) { out.fatal = String(e).slice(0, 220); }
  res.status(200).end(JSON.stringify(out));
};
