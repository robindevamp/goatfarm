// Goat Farm — server core (BNB Chain, id 56). Nothing in /api ships to the browser.
// Mechanic = 7DAO (treasury buys a voted bStock, credited to holders' barns)
//          + BrewPact (buyback pot gets one of 5 farm fates), one ballot, 30-min bell.
const { verifyMessage, getAddress } = require("ethers");

const CHAIN_ID = 56;
const RPCS = (process.env.RPC_URLS ||
  "https://bsc-rpc.publicnode.com,https://bsc-dataseed.bnbchain.org,https://bsc-dataseed1.defibit.io,https://bsc.publicnode.com"
).split(",").map(s => s.trim()).filter(Boolean);

// Goat Farm wallets (server-side identity). DEV launches $GOAT on Flap and takes the dev fee share.
const DEV  = "0x33b9468292e3992f0bb7d3e09069489c5dcf3295";
const FUND = "0x647c0a0bbadf839cfe113c89001631200b5a947a"; // treasury: tax in, buys stock, buyback, pays claims
const DEAD = "0x000000000000000000000000000000000000dead";

const OVERRIDE_CA  = (process.env.OFFICIAL_CA || "").trim().toLowerCase();
const PAUSED       = process.env.PAUSED === "1";
const HOLD         = process.env.TREASURY_HOLD === "1"; // receive tax only; no buying/fate
const SESSION_MIN  = Number(process.env.SESSION_MINUTES || 30);
const NS           = process.env.STORE_NS || "goatfarm:v1";
const TREASURY_KEY = process.env.TREASURY_PRIVATE_KEY || "";

// DEXes / infra on BNB
const WBNB      = "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c";
const USDT      = "0x55d398326f99059ff775485246999027b3197955";
const QUOTER    = "0xb048bbc1ee6b733fffcfb9e9cef7375518e25997"; // PancakeSwap V3 QuoterV2
const ROUTER    = "0x13f4ea83d0bd40e75c8222255bc855a974568dd4"; // PancakeSwap V3 SmartRouter
const V2_ROUTER = "0x10ed43c718714eb63d5aa57b78b54704e256024e";

// The five farm fates for the buyback pot (BrewPact's five pacts, farm-skinned).
const FATES = [
  { k: "cull",   label: "Cull",        emoji: "\uD83D\uDD25", blurb: "Burn the whole trough pot of bought-back $GOAT. Supply shrinks for good." },
  { k: "fence",  label: "Fence",       emoji: "\uD83D\uDEA7", blurb: "Pair the pot with reserved BNB as a full-range position, locked at 0x…dEaD forever." },
  { k: "milk",   label: "Milk",        emoji: "\uD83E\uDD5B", blurb: "Pour the whole pot to every wallet that voted Milk, by weight." },
  { k: "graze",  label: "Graze",       emoji: "\uD83C\uDF3E", blurb: "Keep the pot. It grazes into the next bell and keeps growing with every buyback." },
  { k: "golden", label: "Golden Goat", emoji: "\uD83D\uDC10", blurb: "Hand the whole pot to one voter, drawn by weight from the block hash." },
];
const FATE_KEYS = FATES.map(f => f.k);

// bStock universe (from the Flap bStocks catalogue). Farm-skinned in the UI, real tokens underneath.
const STOCKS = [
  { a: "0x5b1910eaad6450e50f816082aa078c41f10c292f", n: "Tesla",                    t: "TSLA"  },
  { a: "0x02fca66c1d1afb4e2a7884261eb00f63598a7436", n: "NVIDIA",                   t: "NVDA"  },
  { a: "0x431a3bee82e2ca41e49895cbece5bb0f76a89b7a", n: "Apple",                    t: "AAPL"  },
  { a: "0x3f53de71c126bdabae20f9cd64848d317f6c3238", n: "Alphabet",                 t: "GOOGL" },
  { a: "0x80106cb3ead06659a5ad19df39d9b4733863b9b0", n: "Microsoft",                t: "MSFT"  },
  { a: "0xe87afb3076aeb0f9b14e368de8145ae6a2826a14", n: "Strategy",                 t: "MSTR"  },
  { a: "0x7138b48df7d98d7e3cc221bfe7192d0a178182d8", n: "S&P 500 ETF",              t: "SPY"   },
  { a: "0x205812cdbed920aff76c6580abd681a46d11efc7", n: "Nasdaq-100 ETF",           t: "QQQ"   },
  { a: "0xbe9d156892e55e7154bcd3cb0fea677f9d3103e1", n: "SpaceX",                   t: "SPCX"  },
  { a: "0x7425889fe94f9d693e8daefe88bcced6acfef4c0", n: "Meta",                     t: "META"  },
  { a: "0x1a4b499833a79a09ad7cf1d42d7dacf71e92eb00", n: "Amazon",                   t: "AMZN"  },
  { a: "0xd6829ea836b6fa224d099d40e54b31262f874631", n: "Netflix",                  t: "NFLX"  },
  { a: "0xab78b89b5bb00236be0b4b20704cbfa04efc711c", n: "TSMC",                     t: "TSM"   },
  { a: "0xe614e2fc6c787035ff51f452e8e826bfd32d5283", n: "Intel",                    t: "INTC"  },
  { a: "0xcdf2f3e0fa43c47a6662a91c9e4a7c5f69762699", n: "Micron",                   t: "MU"    },
  { a: "0x3ee4df61bd4f867e349beae8bfe07bc31b4850fb", n: "SanDisk",                  t: "SNDK"  },
  { a: "0xca750ef65f295bbecd685abf54e82caf297bdb61", n: "SK Hynix",                 t: "SKHY"  },
  { a: "0x16cd4fe7e8880ecc3ba222795229e20489fc2c76", n: "Marvell",                  t: "MRVL"  },
  { a: "0x80f3d493ebce97e343c53d29a137942416b4ffc0", n: "Circle",                   t: "CRCL"  },
  { a: "0xa394dcea3fd3847fd793afbfd163e2e3858b7c65", n: "Robinhood",                t: "HOOD"  },
  { a: "0x3548da95a9effe481e8604664d75e95821e557f5", n: "BitMine",                  t: "BMNR"  },
  { a: "0x4902c5ebc598265ed2212b559b042de8a5eeec3f", n: "BNB Standard Corp",        t: "BNC"   },
  { a: "0x4ef9d3062c7f6eba4aae4990c5036598c6eff4ec", n: "Alibaba",                  t: "BABA"  },
  { a: "0x95b0409679b55c31772daa2fb4bee7b125b77521", n: "PDD Holdings",             t: "PDD"   },
  { a: "0x46ceefda28dd7207059ed19b0acdc026955bb15c", n: "GameStop",                 t: "GME"   },
  { a: "0x96e7d606e229448ef817a7f35fd7394c3e15d00c", n: "AMC Entertainment",        t: "AMC"   },
  { a: "0x5fd86da9b05abe396fe9d02a4a213a7c00556503", n: "Moderna",                  t: "MRNA"  },
  { a: "0xd721c192d612db77621df57a9fab38418033c02e", n: "QNT (bStocks)",            t: "QNT"   },
  { a: "0xbe82f76637dba2c114c41df856c2c51e522e2cb8", n: "iShares MSCI S. Korea",    t: "EWY"   },
  { a: "0xd97d097a89113fa59b76c572e5b2eb647e8eefaf", n: "Semicon Bull 3X ETF",      t: "SOXL"  },
  { a: "0x462b5f13b7c7748279358962925c5de83bb9e598", n: "ProShares UltraPro QQQ",   t: "TQQQ"  },
];
const STOCK_BY_T = Object.fromEntries(STOCKS.map(s => [s.t, s]));

// ───────────────────────── low-level helpers ─────────────────────────
const lc  = a => String(a || "").toLowerCase();
const pad = h => String(h).replace(/^0x/, "").toLowerCase().padStart(64, "0");
const word = (d, i) => d.slice(2 + i * 64, 2 + (i + 1) * 64);
const addrW = w => "0x" + w.slice(24).toLowerCase();
const big = h => { try { return h && h !== "0x" ? BigInt(h) : 0n; } catch { return 0n; } };
const selector = sig => require("ethers").id(sig).slice(0, 10);

let rpcIdx = 0;
async function rpc(method, params) {
  let lastErr;
  for (let k = 0; k < RPCS.length; k++) {
    const url = RPCS[(rpcIdx + k) % RPCS.length];
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message || "rpc error");
      rpcIdx = (rpcIdx + k) % RPCS.length;
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("all rpc failed");
}
const ethCall = (to, data) => rpc("eth_call", [{ to, data }, "latest"]);

// ERC-20 reads
const B_OF = selector("balanceOf(address)");
const TOT  = selector("totalSupply()");
async function balanceOf(token, who) { return big(await ethCall(token, B_OF + pad(who)).catch(() => "0x")); }
async function totalSupply(token)     { return big(await ethCall(token, TOT).catch(() => "0x")); }

// batched balances via eth_call fan-out (small N)
async function balancesOf(token, list) {
  return Promise.all(list.map(w => balanceOf(token, w)));
}

// PancakeSwap V3 QuoterV2.quoteExactInputSingle for price discovery
const Q_SINGLE = selector("quoteExactInputSingle((address,address,uint256,uint24,uint160))");
async function quoteV3(tokenIn, tokenOut, amountIn, fee) {
  const data = Q_SINGLE +
    pad(tokenIn) + pad(tokenOut) + pad("0x" + amountIn.toString(16)) +
    pad("0x" + Number(fee).toString(16)) + pad("0");
  try { const r = await ethCall(QUOTER, data); return big("0x" + word(r, 0)); } catch { return 0n; }
}
async function bnbUsd() {
  // 1 BNB -> USDT (0.01% pool), 18->18 dec
  const out = await quoteV3(WBNB, USDT, 10n ** 18n, 100);
  return Number(out) / 1e18;
}

// ───────────────────────── KV (Vercel KV / Upstash Redis REST) ─────────────────────────
const KV_URL   = process.env.KV_REST_API_URL || "";
const KV_TOKEN = process.env.KV_REST_API_TOKEN || "";
async function kv(cmd) {
  if (!KV_URL || !KV_TOKEN) throw new Error("kv not configured");
  const r = await fetch(KV_URL, {
    method: "POST",
    headers: { authorization: "Bearer " + KV_TOKEN, "content-type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error("kv: " + j.error);
  return j.result;
}
const DOC_KEY = NS + ":doc";
const HAS_KV = !!(KV_URL && KV_TOKEN);

// ───────────────────────── Vercel Blob (fallback store) ─────────────────────────
const BLOB_TOKEN = process.env.BLOB_READ_WRITE_TOKEN || "";
const HAS_BLOB = !!BLOB_TOKEN;
const BLOB_PATH = NS.replace(/:/g, "/") + "/doc.json";
let _blobUrl = null; // cached public url within a warm invocation
async function blobLocate() {
  if (_blobUrl) return _blobUrl;
  const r = await fetch("https://blob.vercel-storage.com?prefix=" + encodeURIComponent(BLOB_PATH) + "&limit=1", {
    headers: { authorization: "Bearer " + BLOB_TOKEN, "x-api-version": "7" },
  });
  if (!r.ok) return null;
  const j = await r.json();
  const b = j.blobs && j.blobs[0];
  _blobUrl = b ? b.url : null;
  return _blobUrl;
}
async function blobRead() {
  const url = await blobLocate();
  if (!url) return null;
  const r = await fetch(url + "?r=" + Date.now(), { cache: "no-store" });
  if (!r.ok) return null;
  return await r.text();
}
async function blobWrite(str) {
  const r = await fetch("https://blob.vercel-storage.com/" + BLOB_PATH, {
    method: "PUT",
    headers: {
      authorization: "Bearer " + BLOB_TOKEN,
      "x-api-version": "7",
      "x-content-type": "application/json",
      "x-add-random-suffix": "0",
      "x-allow-overwrite": "1",
      "x-cache-control-max-age": "0",
    },
    body: str,
  });
  if (!r.ok) throw new Error("blob write " + r.status);
  const j = await r.json();
  if (j && j.url) _blobUrl = j.url;
}

function freshDoc() {
  return {
    v: 1, ca: null, scan: 0, t0: 0,
    ballots: {}, conviction: {}, twab: {},
    vault: {}, pot: "0",
    fills: [], ledger: [], claimsLog: [],
    stats: { boughtBackBnb: "0", stockBnb: "0", burned: "0", poured: "0", rootedBnb: "0", bells: 0 },
    lastTickBal: 0, lastResolve: 0,
  };
}
async function readDoc() {
  try {
    let raw;
    if (HAS_KV) raw = await kv(["GET", DOC_KEY]);
    else if (HAS_BLOB) raw = await blobRead();
    if (!raw) return freshDoc();
    const d = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Object.assign(freshDoc(), d);
  } catch { return freshDoc(); }
}
async function writeDoc(d) {
  const str = JSON.stringify(d);
  if (HAS_KV) await kv(["SET", DOC_KEY, str]);
  else if (HAS_BLOB) await blobWrite(str);
  else throw new Error("no store configured");
}
const STORE = HAS_KV ? "kv" : HAS_BLOB ? "blob" : "none";
// optimistic read-modify-write; mutator returns false to abort
async function updateDoc(fn) {
  for (let i = 0; i < 4; i++) {
    const d = await readDoc();
    const res = fn(d);
    if (res === false) return d;
    try { await writeDoc(d); return d; }
    catch (e) { if (i === 3) throw e; await new Promise(r => setTimeout(r, 60)); }
  }
}

// ───────────────────────── sessions ─────────────────────────
const SESS_MS = SESSION_MIN * 60 * 1000;
function sessionAt(t0, now) {
  if (!t0) return { id: 0, start: now, end: now + SESS_MS, minutes: SESSION_MIN, status: "pending" };
  const id = Math.floor((now - t0) / SESS_MS) + 1;
  const start = t0 + (id - 1) * SESS_MS;
  return { id, start, end: start + SESS_MS, minutes: SESSION_MIN, status: "open" };
}

module.exports = {
  CHAIN_ID, RPCS, DEV, FUND, DEAD, OVERRIDE_CA, PAUSED, HOLD, SESSION_MIN, NS, TREASURY_KEY,
  WBNB, USDT, QUOTER, ROUTER, V2_ROUTER, FATES, FATE_KEYS, STOCKS, STOCK_BY_T,
  lc, pad, word, addrW, big, selector, rpc, ethCall, balanceOf, totalSupply, balancesOf,
  quoteV3, bnbUsd, kv, readDoc, writeDoc, updateDoc, freshDoc, sessionAt, SESS_MS, STORE,
  verifyMessage, getAddress,
};
