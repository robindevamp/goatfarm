// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/*  ██████   ██████   █████  ████████     ███████  █████  ██████  ███    ███
   ██       ██    ██ ██   ██    ██        ██      ██   ██ ██   ██ ████  ████
   ██   ███ ██    ██ ███████    ██        █████   ███████ ██████  ██ ████ ██
   ██    ██ ██    ██ ██   ██    ██        ██      ██   ██ ██   ██ ██  ██  ██
    ██████   ██████  ██   ██    ██        ██      ██   ██ ██   ██ ██      ██

   $GOAT — Goat Farm token (BNB Chain / PancakeSwap V2)

   • 2% tax on every BUY and SELL (wallet-to-wallet transfers are FREE).
   • 100% of that tax is auto-swapped to BNB and sent on-chain, split:
        90%  ->  TREASURY  0x647c0a0bBAdF839Cfe113C89001631200B5a947A
        10%  ->  DEV       0x33b9468292e3992f0bb7d3E09069489c5DCf3295
   • The split and the two destination wallets are IMMUTABLE — hard-coded in
     this contract and can NEVER be changed by anyone, including the owner.
   • No blacklist. No mint after deploy. No pausing transfers. No max-wallet
     traps. Owner can only: open trading once, (un)exclude an address from the
     fee (for CEX/utility), register extra AMM pairs, tune the swap threshold,
     rescue non-GOAT tokens, and renounce ownership.
*/

interface IERC20 {
    function totalSupply() external view returns (uint256);
    function balanceOf(address a) external view returns (uint256);
    function transfer(address to, uint256 v) external returns (bool);
    function allowance(address o, address s) external view returns (uint256);
    function approve(address s, uint256 v) external returns (bool);
    function transferFrom(address f, address t, uint256 v) external returns (bool);
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
}

interface IFactory { function createPair(address a, address b) external returns (address pair); }

interface IRouter {
    function factory() external pure returns (address);
    function WETH() external pure returns (address);
    function swapExactTokensForETHSupportingFeeOnTransferTokens(
        uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline
    ) external;
}

contract GoatFarm is IERC20 {
    // ─── token metadata ───
    string public constant name     = "Goat Farm";
    string public constant symbol   = "GOAT";
    uint8  public constant decimals = 18;
    uint256 private constant _supply = 1_000_000_000 * 1e18; // 1,000,000,000 GOAT

    // ─── fixed tax config (immutable, cannot be changed) ───
    uint256 public constant TAX_BPS      = 200; // 2.00% on buys & sells
    uint256 public constant DEV_SHARE    = 10;  // 10% of the tax -> dev
    uint256 public constant TREASURY_SHARE = 90; // 90% of the tax -> treasury
    address public constant TREASURY = 0x647c0a0bBAdF839Cfe113C89001631200B5a947A;
    address public constant DEV      = 0x33b9468292e3992f0bb7d3E09069489c5DCf3295;

    // PancakeSwap V2 router (BSC mainnet)
    IRouter public constant router = IRouter(0x10ED43C718714eb63d5aA57B78B54704E256024E);
    address public immutable pair;        // GOAT/WBNB pair

    address public owner;
    bool public tradingOpen;
    bool private _inSwap;
    uint256 public swapThreshold = _supply / 20000; // 0.005% of supply accrued before a swap

    mapping(address => uint256) private _bal;
    mapping(address => mapping(address => uint256)) private _allow;
    mapping(address => bool) public isAmmPair;      // which addresses count as buy/sell
    mapping(address => bool) public feeExempt;      // addresses that pay no fee

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier lockSwap() { _inSwap = true; _; _inSwap = false; }

    event TradingOpened();
    event TaxSent(uint256 bnbToTreasury, uint256 bnbToDev);

    constructor() {
        owner = msg.sender;
        // create the GOAT/WBNB pair on PancakeSwap
        pair = IFactory(router.factory()).createPair(address(this), router.WETH());
        isAmmPair[pair] = true;

        // exempt the people/contracts that shouldn't be taxed
        feeExempt[msg.sender]   = true;
        feeExempt[address(this)]= true;
        feeExempt[TREASURY]     = true;
        feeExempt[DEV]          = true;
        feeExempt[address(router)] = true;

        // all supply to deployer (for adding the initial Pancake liquidity)
        _bal[msg.sender] = _supply;
        emit Transfer(address(0), msg.sender, _supply);
    }

    // ─── ERC20 views ───
    function totalSupply() external pure returns (uint256) { return _supply; }
    function balanceOf(address a) external view returns (uint256) { return _bal[a]; }
    function allowance(address o, address s) external view returns (uint256) { return _allow[o][s]; }

    function approve(address s, uint256 v) external returns (bool) {
        _allow[msg.sender][s] = v; emit Approval(msg.sender, s, v); return true;
    }
    function transfer(address to, uint256 v) external returns (bool) {
        _transfer(msg.sender, to, v); return true;
    }
    function transferFrom(address f, address t, uint256 v) external returns (bool) {
        uint256 a = _allow[f][msg.sender];
        if (a != type(uint256).max) { require(a >= v, "allowance"); _allow[f][msg.sender] = a - v; }
        _transfer(f, t, v); return true;
    }

    // ─── core transfer with buy/sell tax ───
    function _transfer(address from, address to, uint256 amount) internal {
        require(from != address(0) && to != address(0), "zero");
        require(amount > 0, "amount 0");
        require(_bal[from] >= amount, "balance");

        // during an internal swap, or for exempt parties, move tokens untaxed
        if (_inSwap || feeExempt[from] || feeExempt[to]) {
            _raw(from, to, amount);
            return;
        }

        bool isBuy  = isAmmPair[from];
        bool isSell = isAmmPair[to];
        require(tradingOpen || (!isBuy && !isSell), "trading closed");

        // on a sell, first push any accrued tax out as BNB
        if (isSell && _bal[address(this)] >= swapThreshold) {
            _swapBack();
        }

        uint256 fee;
        if (isBuy || isSell) {
            fee = (amount * TAX_BPS) / 10000;
        }
        if (fee > 0) {
            _raw(from, address(this), fee);     // tax accrues in the contract
            amount -= fee;
        }
        _raw(from, to, amount);
    }

    function _raw(address from, address to, uint256 amount) internal {
        _bal[from] -= amount;
        _bal[to]   += amount;
        emit Transfer(from, to, amount);
    }

    // swap accrued GOAT -> BNB, then send 90% treasury / 10% dev
    function _swapBack() internal lockSwap {
        uint256 bal = _bal[address(this)];
        if (bal == 0) return;
        if (bal > swapThreshold * 40) bal = swapThreshold * 40; // cap per-swap price impact

        _allow[address(this)][address(router)] = bal;
        address[] memory path = new address[](2);
        path[0] = address(this);
        path[1] = router.WETH();

        uint256 before = address(this).balance;
        try router.swapExactTokensForETHSupportingFeeOnTransferTokens(bal, 0, path, address(this), block.timestamp) {
            uint256 got = address(this).balance - before;
            if (got > 0) {
                uint256 devCut = (got * DEV_SHARE) / 100;      // 10%
                uint256 treCut = got - devCut;                  // 90%
                (bool a,) = DEV.call{value: devCut}("");
                (bool b,) = TREASURY.call{value: treCut}("");
                a; b;
                emit TaxSent(treCut, devCut);
            }
        } catch { /* never let a failed swap block a trade */ }
    }

    // ─── owner controls (narrow, one-way where it matters) ───
    function openTrading() external onlyOwner { tradingOpen = true; emit TradingOpened(); }
    function setFeeExempt(address a, bool v) external onlyOwner { feeExempt[a] = v; }
    function setAmmPair(address a, bool v) external onlyOwner { require(a != pair, "base pair locked"); isAmmPair[a] = v; }
    function setSwapThreshold(uint256 v) external onlyOwner {
        require(v >= _supply / 1_000_000 && v <= _supply / 200, "out of range"); // 0.0001%..0.5%
        swapThreshold = v;
    }
    function rescueToken(address token, uint256 v) external onlyOwner {
        require(token != address(this), "not GOAT"); // owner can never pull users' GOAT tax
        IERC20(token).transfer(owner, v);
    }
    function renounceOwnership() external onlyOwner { owner = address(0); }

    receive() external payable {}
}
