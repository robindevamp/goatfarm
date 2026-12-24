// Goat Farm — the Farmhand. On-chain treasury actions, signed by TREASURY_PRIVATE_KEY (the FUND wallet).
// Everything here is a no-op (returns null) unless the key is present, so the app runs read-only pre-launch.
const { JsonRpcProvider, Wallet, Contract, parseEther } = require("ethers");
const L = require("./_lib");

const STREAK_CAP = 10;                       // conviction streak cap
const MULT = s => 1 + 0.1 * Math.min(STREAK_CAP, s || 0); // ×1.0 … ×2.0

function provider() { return new JsonRpcProvider(L.RPCS[0], L.CHAIN_ID, { staticNetwork: true }); }
function signer()   { return L.TREASURY_KEY ? new Wallet(L.TREASURY_KEY, provider()) : null; }
const live = () => !!L.TREASURY_KEY && !L.PAUSED;

const ERC20 = [
  "function balanceOf(address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "function allowance(address,address) view returns (uint256)",
  "function decimals() view returns (uint8)",
];
const ROUTER_ABI = [
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)",
];
const WBNB_ABI = ["function deposit() payable", "function approve(address,uint256) returns (bool)"];
const FEE_TIERS = [10000, 2500, 500, 100];

// Buy `token` using `bnbWei` of native BNB from the FUND wallet. Returns tokens received (bigint) or null.
async function buyWithBnb(token, bnbWei) {
  if (!live() || bnbWei <= 0n) return null;
  const s = signer();
  try {
    const wbnb = new Contract(L.WBNB, WBNB_ABI, s);
    await (await wbnb.deposit({ value: bnbWei })).wait();
    await (await wbnb.approve(L.ROUTER, bnbWei)).wait().catch(() => {});
    const router = new Contract(L.ROUTER, ROUTER_ABI, s);
    const erc = new Contract(token, ERC20, s);
    const before = await erc.balanceOf(L.FUND);
    let done = false;
    for (const fee of FEE_TIERS) {
      const q = await L.quoteV3(L.WBNB, token, bnbWei, fee);
      if (q <= 0n) continue;
      try {
        await (await router.exactInputSingle({
          tokenIn: L.WBNB, tokenOut: token, fee, recipient: L.FUND,
          amountIn: bnbWei, amountOutMinimum: 0, sqrtPriceLimitX96: 0,
        })).wait();
        done = true; break;
      } catch { /* try next tier */ }
    }
    if (!done) return null;
    const after = await erc.balanceOf(L.FUND);
    return after - before;
  } catch (e) { console.error("buyWithBnb", String(e).slice(0, 120)); return null; }
}

// Transfer ERC-20 from FUND to `to`. Returns true/false.
async function send(token, to, amt) {
  if (!live() || amt <= 0n) return false;
  try {
    const erc = new Contract(token, ERC20, signer());
    await (await erc.transfer(to, amt)).wait();
    return true;
  } catch (e) { console.error("send", String(e).slice(0, 120)); return false; }
}
const burn = (token, amt) => send(token, L.DEAD, amt);

// Deterministic weighted pick from the latest block hash (for Golden Goat).
async function weightedPick(entries) { // entries: [[addr, weightBigInt], ...]
  const total = entries.reduce((a, [, w]) => a + w, 0n);
  if (total <= 0n) return null;
  let seed;
  try {
    const bn = await L.rpc("eth_blockNumber", []);
    const blk = await L.rpc("eth_getBlockByNumber", [bn, false]);
    seed = BigInt(blk.hash);
  } catch { seed = BigInt(Date.now()); }
  let r = seed % total, acc = 0n;
  for (const [a, w] of entries) { acc += w; if (r < acc) return a; }
  return entries[entries.length - 1][0];
}

async function fundBnb() { try { return L.big(await L.rpc("eth_getBalance", [L.FUND, "latest"])); } catch { return 0n; } }

// Tax vault — pending (undistributed) revenue, and the permissionless flush that splits it
// 90% → treasury / 10% → dev on-chain. The caller (us, via FUND) only pays gas.
async function pendingRevenue(vault) {
  try { const c = new Contract(vault, ["function pendingRevenue() view returns (uint256)"], provider()); return await c.pendingRevenue(); } catch { return 0n; }
}
async function distribute(vault) {
  if (!live() || !vault) return false;
  try { const c = new Contract(vault, ["function distribute()"], signer()); await (await c.distribute()).wait(); return true; }
  catch (e) { console.error("distribute", String(e).slice(0, 120)); return false; }
}

module.exports = { STREAK_CAP, MULT, provider, signer, live, buyWithBnb, send, burn, weightedPick, fundBnb, pendingRevenue, distribute };
