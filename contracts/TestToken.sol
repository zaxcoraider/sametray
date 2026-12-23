// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface IReceiver {
    function onConfidentialTransferReceived(address operator, address from, euint64 amount, bytes calldata data)
        external
        returns (ebool);
}

/// @notice LOCAL TESTS ONLY. A tiny stand-in for the official cUSDCMock token.
contract TestToken is ZamaMultiChainConfig {
    mapping(address => euint64) private _balances;

    function faucet(address to, uint64 amount) external {
        _set(to, FHE.add(_balances[to], amount));
    }

    function confidentialBalanceOf(address who) external view returns (euint64) {
        return _balances[who];
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64) {
        require(FHE.isAllowed(amount, msg.sender), "handle not allowed");
        return _move(msg.sender, to, amount);
    }

    function confidentialTransferAndCall(address to, externalEuint64 amount, bytes calldata proof, bytes calldata data)
        external
        returns (euint64 sent)
    {
        sent = _move(msg.sender, to, FHE.fromExternal(amount, proof));
        ebool ok = IReceiver(to).onConfidentialTransferReceived(msg.sender, msg.sender, sent, data);
        euint64 back = FHE.select(ok, FHE.asEuint64(0), sent);
        _move(to, msg.sender, back);
    }

    function _move(address from, address to, euint64 amount) private returns (euint64 sent) {
        sent = FHE.select(FHE.le(amount, _balances[from]), amount, FHE.asEuint64(0));
        _set(from, FHE.sub(_balances[from], sent));
        _set(to, FHE.add(_balances[to], sent));
        FHE.allowTransient(sent, to);
        FHE.allowTransient(sent, from);
    }

    function _set(address who, euint64 value) private {
        _balances[who] = value;
        FHE.allowThis(value);
        FHE.allow(value, who);
    }
}
