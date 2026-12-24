// TEMP diagnostic — remove after use.
const L = require("./_lib");
module.exports = async (req, res) => {
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  const out = {};
  try {
    const ethers = require("ethers");
    out.ethersVer = ethers.version;
    out.hasId = typeof ethers.id;
    out.selector = L.selector("quoteExactInputSingle((address,address,uint256,uint24,uint160))");
  } catch (e) { out.selErr = String(e).slice(0, 180); }
  // build calldata exactly like quoteV3 and raw-call it
  try {
    const pad = h => String(h).replace(/^0x/, "").toLowerCase().padStart(64, "0");
    const data = out.selector + pad(L.WBNB) + pad(L.USDT) + pad("0x" + (10n ** 18n).toString(16)) + pad("0x" + (100).toString(16)) + pad("0");
    out.calldataLen = data.length;
    const r = await fetch(L.RPCS[0], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: L.QUOTER, data }, "latest"] }) });
    const j = await r.json();
    out.rawQuote = j.error ? ("ERR " + JSON.stringify(j.error).slice(0, 180)) : (j.result ? j.result.slice(0, 80) : "no-result");
  } catch (e) { out.rawQuoteErr = String(e).slice(0, 180); }
  try { out.bnbUsd = await L.bnbUsd(); } catch (e) { out.bnbUsdErr = String(e).slice(0, 180); }
  res.status(200).end(JSON.stringify(out));
};
