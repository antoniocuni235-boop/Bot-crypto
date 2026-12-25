// Auto-compiled from contracts/PhantomOwnerFlashArb.sol via solc 0.9.0+commit.e1c1dafd.Emscripten.clang
export const FLASH_ARB_SOLC_VERSION = "0.9.0+commit.e1c1dafd.Emscripten.clang";
export const FLASH_ARB_SOURCE = "// SPDX-License-Identifier: MIT\npragma solidity >=0.8.20 <0.10.0;\n\ninterface IERC20Minimal {\n    function balanceOf(address account) external view returns (uint256);\n    function approve(address spender, uint256 amount) external returns (bool);\n    function transfer(address to, uint256 amount) external returns (bool);\n}\n\ninterface IMorphoFlash {\n    function flashLoan(address token, uint256 assets, bytes calldata data) external;\n}\n\n/**\n * @title PhantomOwnerFlashArb\n * @notice Contratto proprietario per flash loan 0-fee su Morpho (Robinhood Chain 4663)\n *         con arbitraggio atomico DEX A -> DEX B, guard profitto minimo >= 10 EUR\n *         e restituzione obbligatoria (revert automatico se in perdita).\n */\ncontract PhantomOwnerFlashArb {\n    address public immutable owner;\n    address public immutable morpho;\n    uint256 public minProfitAmount;\n    bool private _inFlashLoan;\n\n    struct ArbParams {\n        address flashAsset;\n        address intermediateToken;\n        address routerA;\n        address routerB;\n        bytes swapACalldata;\n        bytes swapBCalldata;\n        uint256 minProfitOverride;\n    }\n\n    event FlashArbitrageExecuted(\n        address indexed asset,\n        uint256 flashAmount,\n        uint256 netProfitToOwner\n    );\n    event MinProfitUpdated(uint256 newMinProfitAmount);\n\n    error OnlyOwner();\n    error OnlyMorpho();\n    error ZeroAddress();\n    error ReentrancyBlocked();\n    error SwapAFailed();\n    error SwapBFailed();\n    error InsufficientRepaymentOrProfit(uint256 balanceAfter, uint256 requiredTotal);\n\n    modifier onlyOwner() {\n        if (msg.sender != owner) revert OnlyOwner();\n        _;\n    }\n\n    constructor(address _owner, address _morpho, uint256 _minProfitAmount) {\n        if (_owner == address(0) || _morpho == address(0)) revert ZeroAddress();\n        owner = _owner;\n        morpho = _morpho;\n        minProfitAmount = _minProfitAmount;\n    }\n\n    function setMinProfit(uint256 _newMinProfitAmount) external onlyOwner {\n        minProfitAmount = _newMinProfitAmount;\n        emit MinProfitUpdated(_newMinProfitAmount);\n    }\n\n    function executeFlashArb(\n        address flashAsset,\n        uint256 flashAmount,\n        address intermediateToken,\n        address routerA,\n        address routerB,\n        bytes calldata swapACalldata,\n        bytes calldata swapBCalldata,\n        uint256 minProfitOverride\n    ) external onlyOwner {\n        if (_inFlashLoan) revert ReentrancyBlocked();\n        if (\n            flashAsset == address(0) ||\n            intermediateToken == address(0) ||\n            routerA == address(0) ||\n            routerB == address(0)\n        ) revert ZeroAddress();\n\n        _inFlashLoan = true;\n        bytes memory data = abi.encode(\n            ArbParams({\n                flashAsset: flashAsset,\n                intermediateToken: intermediateToken,\n                routerA: routerA,\n                routerB: routerB,\n                swapACalldata: swapACalldata,\n                swapBCalldata: swapBCalldata,\n                minProfitOverride: minProfitOverride\n            })\n        );\n        IMorphoFlash(morpho).flashLoan(flashAsset, flashAmount, data);\n        _inFlashLoan = false;\n    }\n\n    function onMorphoFlashLoan(uint256 assets, bytes calldata data) external {\n        if (msg.sender != morpho) revert OnlyMorpho();\n        ArbParams memory p = abi.decode(data, (ArbParams));\n\n        uint256 balanceBefore = IERC20Minimal(p.flashAsset).balanceOf(address(this));\n        uint256 requiredProfit = p.minProfitOverride > minProfitAmount\n            ? p.minProfitOverride\n            : minProfitAmount;\n\n        // 1. Compra token su DEX A usando i fondi flash loan ricevuti da Morpho\n        _safeApprove(p.flashAsset, p.routerA, assets);\n        (bool okA, ) = p.routerA.call(p.swapACalldata);\n        if (!okA) revert SwapAFailed();\n        _safeApprove(p.flashAsset, p.routerA, 0);\n\n        // 2. Vende token su DEX B nella stessa transazione atomica\n        uint256 acquired = IERC20Minimal(p.intermediateToken).balanceOf(address(this));\n        _safeApprove(p.intermediateToken, p.routerB, acquired);\n        (bool okB, ) = p.routerB.call(p.swapBCalldata);\n        if (!okB) revert SwapBFailed();\n        _safeApprove(p.intermediateToken, p.routerB, 0);\n\n        // 3. Controllo restituzione obbligatoria + guard profitto minimo (>= 10 EUR)\n        uint256 balanceAfter = IERC20Minimal(p.flashAsset).balanceOf(address(this));\n        uint256 requiredTotal = assets + requiredProfit;\n        if (balanceAfter < requiredTotal) {\n            revert InsufficientRepaymentOrProfit(balanceAfter, requiredTotal);\n        }\n\n        // 4. Restituisce esattamente assets (0 fee Morpho) e invia il profitto netto al Phantom owner\n        _safeApprove(p.flashAsset, morpho, assets);\n        uint256 profit = balanceAfter - assets;\n        if (profit > 0 && balanceAfter >= balanceBefore) {\n            _safeTransfer(p.flashAsset, owner, profit);\n        }\n        emit FlashArbitrageExecuted(p.flashAsset, assets, profit);\n    }\n\n    function rescueToken(address token, uint256 amount) external onlyOwner {\n        _safeTransfer(token, owner, amount);\n    }\n\n    function _safeApprove(address token, address spender, uint256 amount) internal {\n        (bool ok, bytes memory ret) = token.call(\n            abi.encodeWithSelector(IERC20Minimal.approve.selector, spender, amount)\n        );\n        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), \"APPROVE_FAIL\");\n    }\n\n    function _safeTransfer(address token, address to, uint256 amount) internal {\n        (bool ok, bytes memory ret) = token.call(\n            abi.encodeWithSelector(IERC20Minimal.transfer.selector, to, amount)\n        );\n        require(ok && (ret.length == 0 || abi.decode(ret, (bool))), \"TRANSFER_FAIL\");\n    }\n}\n";
export const FLASH_ARB_ABI = [
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "_owner",
        "type": "address"
      },
      {
        "internalType": "address",
        "name": "_morpho",
        "type": "address"
      },
      {
        "internalType": "uint256",
        "name": "_minProfitAmount",
        "type": "uint256"
      }
    ],
    "stateMutability": "nonpayable",
    "type": "constructor"
  },
  {
    "inputs": [
      {
        "internalType": "uint256",
        "name": "balanceAfter",
        "type": "uint256"
      },
      {
        "internalType": "uint256",
        "name": "requiredTotal",
        "type": "uint256"
      }
    ],
    "name": "InsufficientRepaymentOrProfit",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "OnlyMorpho",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "OnlyOwner",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "ReentrancyBlocked",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "SwapAFailed",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "SwapBFailed",
    "type": "error"
  },
  {
    "inputs": [],
    "name": "ZeroAddress",
    "type": "error"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "address",
        "name": "asset",
        "type": "address"
      },
      {
        "indexed": false,
        "internalType": "uint256",
        "name": "flashAmount",
        "type": "uint256"
      },
      {
        "indexed": false,
        "internalType": "uint256",
        "name": "netProfitToOwner",
        "type": "uint256"
      }
    ],
    "name": "FlashArbitrageExecuted",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": false,
        "internalType": "uint256",
        "name": "newMinProfitAmount",
        "type": "uint256"
      }
    ],
    "name": "MinProfitUpdated",
    "type": "event"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "flashAsset",
        "type": "address"
      },
      {
        "internalType": "uint256",
        "name": "flashAmount",
        "type": "uint256"
      },
      {
        "internalType": "address",
        "name": "intermediateToken",
        "type": "address"
      },
      {
        "internalType": "address",
        "name": "routerA",
        "type": "address"
      },
      {
        "internalType": "address",
        "name": "routerB",
        "type": "address"
      },
      {
        "internalType": "bytes",
        "name": "swapACalldata",
        "type": "bytes"
      },
      {
        "internalType": "bytes",
        "name": "swapBCalldata",
        "type": "bytes"
      },
      {
        "internalType": "uint256",
        "name": "minProfitOverride",
        "type": "uint256"
      }
    ],
    "name": "executeFlashArb",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "minProfitAmount",
    "outputs": [
      {
        "internalType": "uint256",
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "morpho",
    "outputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint256",
        "name": "assets",
        "type": "uint256"
      },
      {
        "internalType": "bytes",
        "name": "data",
        "type": "bytes"
      }
    ],
    "name": "onMorphoFlashLoan",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "owner",
    "outputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "token",
        "type": "address"
      },
      {
        "internalType": "uint256",
        "name": "amount",
        "type": "uint256"
      }
    ],
    "name": "rescueToken",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "uint256",
        "name": "_newMinProfitAmount",
        "type": "uint256"
      }
    ],
    "name": "setMinProfit",
    "outputs": [],
    "stateMutability": "nonpayable",
    "type": "function"
  }
] as const;
export const FLASH_ARB_BYTECODE = "0x60c060405234801561001057600080fd5b5060405161117338038061117383398101604081905261002f916100a1565b6001600160a01b038316158061004c57506001600160a01b038216155b1561006a5760405163d92e233d60e01b815260040160405180910390fd5b6001600160a01b03928316608052911660a0526000556100dd565b80516001600160a01b038116811461009c57600080fd5b919050565b6000806000606084860312156100b657600080fd5b6100bf84610085565b92506100cd60208501610085565b9150604084015190509250925092565b60805160a05161103a610139600039600081816101300152818161015d015281816104b9015261083b01526000818160c2015281816105090152818161058e015281816105d201528181610606015261068a015261103a6000f3fe608060405234801561001057600080fd5b506004361061007d5760003560e01c80638da5cb5b1161005b5780638da5cb5b146100bd5780639cd3bccb14610101578063cf224d0714610114578063d8fbc8331461012b57600080fd5b806331f570721461008257806333f3d6281461009757806378400f17146100aa575b600080fd5b610095610090366004610b14565b610152565b005b6100956100a5366004610b7c565b610583565b6100956100b8366004610ba6565b6105fb565b6100e47f000000000000000000000000000000000000000000000000000000000000000081565b6040516001600160a01b0390911681526020015b60405180910390f35b61009561010f366004610bbf565b61067f565b61011d60005481565b6040519081526020016100f8565b6100e47f000000000000000000000000000000000000000000000000000000000000000081565b336001600160a01b037f0000000000000000000000000000000000000000000000000000000000000000161461019b57604051637e5f4b6160e01b815260040160405180910390fd5b60006101a982840184610d5b565b80516040516370a0823160e01b81523060048201529192506000916001600160a01b03909116906370a0823190602401602060405180830381865afa1580156101f6573d6000803e3d6000fd5b505050506040513d601f19601f8201168201806040525081019061021a9190610e48565b9050600080548360c001511161023257600054610238565b8260c001515b905061024d83600001518460400151886108bd565b600083604001516001600160a01b0316846080015160405161026f9190610e85565b6000604051808303816000865af19150503d80600081146102ac576040519150601f19603f3d011682016040523d82523d6000602084013e6102b1565b606091505b50509050806102d3576040516354348fc560e11b815260040160405180910390fd5b6102e78460000151856040015160006108bd565b60208401516040516370a0823160e01b81523060048201526000916001600160a01b0316906370a0823190602401602060405180830381865afa158015610332573d6000803e3d6000fd5b505050506040513d601f19601f820116820180604052508101906103569190610e48565b905061036b85602001518660600151836108bd565b600085606001516001600160a01b03168660a0015160405161038d9190610e85565b6000604051808303816000865af19150503d80600081146103ca576040519150601f19603f3d011682016040523d82523d6000602084013e6103cf565b606091505b50509050806103f157604051631831d3ab60e01b815260040160405180910390fd5b6104058660200151876060015160006108bd565b85516040516370a0823160e01b81523060048201526000916001600160a01b0316906370a0823190602401602060405180830381865afa15801561044d573d6000803e3d6000fd5b505050506040513d601f19601f820116820180604052508101906104719190610e48565b9050600061047f868c610eb7565b9050808210156104b157604051635c483d6360e11b815260048101839052602481018290526044015b60405180910390fd5b87516104de907f00000000000000000000000000000000000000000000000000000000000000008d6108bd565b60006104ea8c84610ed0565b90506000811180156104fc5750878310155b1561052e57885161052e907f0000000000000000000000000000000000000000000000000000000000000000836109c7565b8851604080518e8152602081018490526001600160a01b03909216917fcba372b75b5f4c9784945830496c9451bac5df35c3e69ff5e2d33a73e98b7390910160405180910390a2505050505050505050505050565b336001600160a01b037f000000000000000000000000000000000000000000000000000000000000000016146105cc57604051635fc483c560e01b815260040160405180910390fd5b6105f7827f0000000000000000000000000000000000000000000000000000000000000000836109c7565b5050565b336001600160a01b037f0000000000000000000000000000000000000000000000000000000000000000161461064457604051635fc483c560e01b815260040160405180910390fd5b60008190556040518181527f2acc1bd5b3ae4c19ab13da56e1c7e31ac45f79546e0833f8520002eeb41704e99060200160405180910390a150565b336001600160a01b037f000000000000000000000000000000000000000000000000000000000000000016146106c857604051635fc483c560e01b815260040160405180910390fd5b60015460ff16156106ec57604051630e62d69f60e01b815260040160405180910390fd5b6001600160a01b038a16158061070957506001600160a01b038816155b8061071b57506001600160a01b038716155b8061072d57506001600160a01b038616155b1561074b5760405163d92e233d60e01b815260040160405180910390fd5b6001805460ff1916811790556040805160e0810182526001600160a01b03808d1682528a81166020808401919091528a82168385015290891660608301528251601f880182900482028101820190935286835260009260808301918990899081908401838280828437600092019190915250505090825250604080516020601f8801819004810282018101909252868152918101919087908790819084018382808284376000920191909152505050908252506020908101849052604051610814929101610f0f565b60408051601f198184030181529082905263701195a160e11b825291506001600160a01b037f0000000000000000000000000000000000000000000000000000000000000000169063e0232b4290610874908e908e908690600401610fab565b600060405180830381600087803b15801561088e57600080fd5b505af11580156108a2573d6000803e3d6000fd5b50506001805460ff1916905550505050505050505050505050565b604080516001600160a01b038481166024830152604480830185905283518084039091018152606490920183526020820180516001600160e01b031663095ea7b360e01b17905291516000928392908716916109199190610e85565b6000604051808303816000865af19150503d8060008114610956576040519150601f19603f3d011682016040523d82523d6000602084013e61095b565b606091505b50915091508180156109855750805115806109855750808060200190518101906109859190610fdb565b6109c05760405162461bcd60e51b815260206004820152600c60248201526b1054141493d59157d190525360a21b60448201526064016104a8565b5050505050565b604080516001600160a01b038481166024830152604480830185905283518084039091018152606490920183526020820180516001600160e01b031663a9059cbb60e01b1790529151600092839290871691610a239190610e85565b6000604051808303816000865af19150503d8060008114610a60576040519150601f19603f3d011682016040523d82523d6000602084013e610a65565b606091505b5091509150818015610a8f575080511580610a8f575080806020019051810190610a8f9190610fdb565b6109c05760405162461bcd60e51b815260206004820152600d60248201526c1514905394d1915497d1905253609a1b60448201526064016104a8565b60008083601f840112610add57600080fd5b50813567ffffffffffffffff811115610af557600080fd5b602083019150836020828501011115610b0d57600080fd5b9250929050565b600080600060408486031215610b2957600080fd5b83359250602084013567ffffffffffffffff811115610b4757600080fd5b610b5386828701610acb565b9497909650939450505050565b80356001600160a01b0381168114610b7757600080fd5b919050565b60008060408385031215610b8f57600080fd5b610b9883610b60565b946020939093013593505050565b600060208284031215610bb857600080fd5b5035919050565b6000806000806000806000806000806101008b8d031215610bdf57600080fd5b610be88b610b60565b995060208b01359850610bfd60408c01610b60565b9750610c0b60608c01610b60565b9650610c1960808c01610b60565b955060a08b013567ffffffffffffffff811115610c3557600080fd5b610c418d828e01610acb565b90965094505060c08b013567ffffffffffffffff811115610c6157600080fd5b610c6d8d828e01610acb565b9b9e9a9d50989b979a96999598949794969560e090950135949350505050565b634e487b7160e01b600052604160045260246000fd5b60405160e0810167ffffffffffffffff81118282101715610cc657610cc6610c8d565b60405290565b600082601f830112610cdd57600080fd5b813567ffffffffffffffff811115610cf757610cf7610c8d565b604051601f8201601f19908116603f0116810167ffffffffffffffff81118282101715610d2657610d26610c8d565b604052818152838201602001851015610d3e57600080fd5b816020850160208301376000918101602001919091529392505050565b600060208284031215610d6d57600080fd5b813567ffffffffffffffff811115610d8457600080fd5b820160e08185031215610d9657600080fd5b610d9e610ca3565b610da782610b60565b8152610db560208301610b60565b6020820152610dc660408301610b60565b6040820152610dd760608301610b60565b6060820152608082013567ffffffffffffffff811115610df657600080fd5b610e0286828501610ccc565b60808301525060a082013567ffffffffffffffff811115610e2257600080fd5b610e2e86828501610ccc565b60a08301525060c091820135918101919091529392505050565b600060208284031215610e5a57600080fd5b5051919050565b60005b83811015610e7c578181015183820152602001610e64565b50506000910152565b60008251610e97818460208701610e61565b9190910192915050565b634e487b7160e01b600052601160045260246000fd5b80820180821115610eca57610eca610ea1565b92915050565b81810381811115610eca57610eca610ea1565b60008151808452610efb816020860160208601610e61565b601f01601f19169290920160200192915050565b602080825282516001600160a01b039081168383015290830151811660408084019190915283015116606080830191909152820151600090610f5c60808401826001600160a01b03169052565b50608083015160e060a0840152610f77610100840182610ee3565b905060a0840151601f198483030160c0850152610f948282610ee3565b91505060c084015160e08401528091505092915050565b60018060a01b0384168152826020820152606060408201526000610fd26060830184610ee3565b95945050505050565b600060208284031215610fed57600080fd5b81518015158114610ffd57600080fd5b939250505056fea264697066735822122097e1b9d092d4eeb0c688cab3490a2caeee05802bd4d2a483e39e53f12c5497b364736f6c63430009000033";
