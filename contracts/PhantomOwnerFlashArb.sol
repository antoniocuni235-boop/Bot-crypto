// SPDX-License-Identifier: MIT
pragma solidity >=0.8.20 <0.10.0;

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IMorphoFlash {
    function flashLoan(address token, uint256 assets, bytes calldata data) external;
}

/**
 * @title PhantomOwnerFlashArb
 * @notice Contratto proprietario per flash loan 0-fee su Morpho (Robinhood Chain 4663)
 *         con arbitraggio atomico DEX A -> DEX B, guard profitto minimo >= 10 EUR
 *         e restituzione obbligatoria (revert automatico se in perdita).
 */
contract PhantomOwnerFlashArb {
    address public immutable owner;
    address public immutable morpho;
    uint256 public minProfitAmount;
    bool private _inFlashLoan;

    struct ArbParams {
        address flashAsset;
        address intermediateToken;
        address routerA;
        address routerB;
        bytes swapACalldata;
        bytes swapBCalldata;
        uint256 minProfitOverride;
    }

    event FlashArbitrageExecuted(
        address indexed asset,
        uint256 flashAmount,
        uint256 netProfitToOwner
    );
    event MinProfitUpdated(uint256 newMinProfitAmount);

    error OnlyOwner();
    error OnlyMorpho();
    error ZeroAddress();
    error ReentrancyBlocked();
    error SwapAFailed();
    error SwapBFailed();
    error InsufficientRepaymentOrProfit(uint256 balanceAfter, uint256 requiredTotal);

    modifier onlyOwner() {
        if (msg.sender != owner) revert OnlyOwner();
        _;
    }

    constructor(address _owner, address _morpho, uint256 _minProfitAmount) {
        if (_owner == address(0) || _morpho == address(0)) revert ZeroAddress();
        owner = _owner;
        morpho = _morpho;
        minProfitAmount = _minProfitAmount;
    }

    function setMinProfit(uint256 _newMinProfitAmount) external onlyOwner {
        minProfitAmount = _newMinProfitAmount;
        emit MinProfitUpdated(_newMinProfitAmount);
    }

    function executeFlashArb(
        address flashAsset,
        uint256 flashAmount,
        address intermediateToken,
        address routerA,
        address routerB,
        bytes calldata swapACalldata,
        bytes calldata swapBCalldata,
        uint256 minProfitOverride
    ) external onlyOwner {
        if (_inFlashLoan) revert ReentrancyBlocked();
        if (
            flashAsset == address(0) ||
            intermediateToken == address(0) ||
            routerA == address(0) ||
            routerB == address(0)
        ) revert ZeroAddress();

        _inFlashLoan = true;
        bytes memory data = abi.encode(
            ArbParams({
                flashAsset: flashAsset,
                intermediateToken: intermediateToken,
                routerA: routerA,
                routerB: routerB,
                swapACalldata: swapACalldata,
                swapBCalldata: swapBCalldata,
                minProfitOverride: minProfitOverride
            })
        );
        IMorphoFlash(morpho).flashLoan(flashAsset, flashAmount, data);
        _inFlashLoan = false;
    }

    function onMorphoFlashLoan(uint256 assets, bytes calldata data) external {
        if (msg.sender != morpho) revert OnlyMorpho();
        ArbParams memory p = abi.decode(data, (ArbParams));

        uint256 balanceBefore = IERC20Minimal(p.flashAsset).balanceOf(address(this));
        uint256 requiredProfit = p.minProfitOverride > minProfitAmount
            ? p.minProfitOverride
            : minProfitAmount;

        // 1. Compra token su DEX A usando i fondi flash loan ricevuti da Morpho
        _safeApprove(p.flashAsset, p.routerA, assets);
        (bool okA, ) = p.routerA.call(p.swapACalldata);
        if (!okA) revert SwapAFailed();
        _safeApprove(p.flashAsset, p.routerA, 0);

        // 2. Vende token su DEX B nella stessa transazione atomica
        uint256 acquired = IERC20Minimal(p.intermediateToken).balanceOf(address(this));
        _safeApprove(p.intermediateToken, p.routerB, acquired);
        (bool okB, ) = p.routerB.call(p.swapBCalldata);
        if (!okB) revert SwapBFailed();
        _safeApprove(p.intermediateToken, p.routerB, 0);

        // 3. Controllo restituzione obbligatoria + guard profitto minimo (>= 10 EUR)
        uint256 balanceAfter = IERC20Minimal(p.flashAsset).balanceOf(address(this));
        uint256 requiredTotal = assets + requiredProfit;
        if (balanceAfter < requiredTotal) {
            revert InsufficientRepaymentOrProfit(balanceAfter, requiredTotal);
        }

        // 4. Restituisce esattamente assets (0 fee Morpho) e invia il profitto netto al Phantom owner
        _safeApprove(p.flashAsset, morpho, assets);
        uint256 profit = balanceAfter - assets;
        if (profit > 0 && balanceAfter >= balanceBefore) {
            _safeTransfer(p.flashAsset, owner, profit);
        }
        emit FlashArbitrageExecuted(p.flashAsset, assets, profit);
    }

    function rescueToken(address token, uint256 amount) external onlyOwner {
        _safeTransfer(token, owner, amount);
    }

    function _safeApprove(address token, address spender, uint256 amount) internal {
        (bool ok, bytes memory ret) = token.call(
            abi.encodeWithSelector(IERC20Minimal.approve.selector, spender, amount)
        );
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "APPROVE_FAIL");
    }

    function _safeTransfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) = token.call(
            abi.encodeWithSelector(IERC20Minimal.transfer.selector, to, amount)
        );
        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), "TRANSFER_FAIL");
    }
}
