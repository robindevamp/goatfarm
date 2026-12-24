// TEMP diagnostic — remove after use.
const L = require("./_lib");
module.exports = async (req, res) => {
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  const out = { rpcs: (L.RPCS || []).length };
  try { const r = await fetch(L.RPCS[0], { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }) }); const j = await r.json(); out.rawBlock = j.result || JSON.stringify(j).slice(0, 160); } catch (e) { out.rawRpcErr = String(e).slice(0, 220); }
  try { out.ethCall = (await L.ethCall(L.QUOTER, "0x").catch(e => "callerr:" + String(e).slice(0, 80))); } catch (e) { out.ethCallErr = String(e).slice(0, 160); }
  try { const q = await L.quoteV3(L.WBNB, L.USDT, 10n ** 18n, 100); out.wbnbUsdt = q.toString(); } catch (e) { out.quoteErr = String(e).slice(0, 200); }
  try { out.bnbUsd = await L.bnbUsd(); } catch (e) { out.bnbUsdErr = String(e).slice(0, 200); }
  try { const q2 = await L.quoteV3(L.STOCKS[0].a, L.WBNB, 10n ** 18n, 10000); out.tslaRaw = q2.toString(); } catch (e) { out.stockErr = String(e).slice(0, 200); }
  try { await L.kv(["SET", "goatfarm:dbg", String(Date.now())]); out.kv = await L.kv(["GET", "goatfarm:dbg"]); } catch (e) { out.kvErr = String(e).slice(0, 200); }
  try { const d = await L.readDoc(); out.docKeys = Object.keys(d || {}); out.docMarketsAt = d && d.markets && d.markets.at; out.docLastTick = d && d.lastTick; } catch (e) { out.docErr = String(e).slice(0, 200); }
  res.status(200).end(JSON.stringify(out));
};
