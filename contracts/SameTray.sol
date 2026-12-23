// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @dev The two token functions SameTray needs (ERC-7984 confidential token).
interface IConfidentialToken {
    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred);
}

/// @title SameTray
/// @notice A cashier can refund an order without learning how much of it was paid with meal aid.
/// @dev TESTNET PROTOTYPE, not audited. Every balance is backed by a confidential token held here.
///      Aid is spent first, up to a limit only the student knows. Refunds return personal money first, up to what was really spent.
///      Money arrives through `confidentialTransferAndCall`, so deposit amounts are encrypted.
contract SameTray is ZamaMultiChainConfig {
    struct Order {
        address cafe;
        address student;
        uint64 price;
        uint64 refunded;
        uint64 submittedAt;
        bool settled;
        ebool paid;
        euint64 personalLeft;
        euint64 aidLeft;
    }

    address public immutable sponsor;
    IConfidentialToken public immutable token;
    uint64 public immutable refundWindow;
    euint64 private _pool;
    mapping(address => bool) public isCafe;
    mapping(address => bool) public isEnrolled;
    mapping(address => euint64) private _personal;
    mapping(address => euint64) private _aid;
    mapping(address => euint64) private _aidLimit;
    mapping(uint256 => Order) private _orders;
    uint256 public orderCount;

    event CafeAdded(address indexed cafe);
    event Enrolled(address indexed student);
    event AidGranted(address indexed student);
    event AidLimitSet(address indexed student);
    event Deposited(address indexed from);
    event Withdrawn(address indexed student);
    event Settled(uint256 indexed orderId);
    event OrderCreated(uint256 indexed orderId, address indexed cafe, address indexed student, uint64 price);
    event PaymentSubmitted(uint256 indexed orderId);
    event Refunded(uint256 indexed orderId, uint64 amount);

    error NotSponsor();
    error NotCafe();
    error NotOrderCafe();
    error NotOrderStudent();
    error NotEnrolled();
    error AlreadyEnrolled();
    error AlreadySubmitted();
    error NotSubmitted();
    error BadAmount();
    error NotToken();
    error TooEarly();
    error AlreadySettled();

    constructor(IConfidentialToken token_, uint64 refundWindow_) {
        sponsor = msg.sender;
        token = token_;
        refundWindow = refundWindow_;
        _setPool(FHE.asEuint64(0));
    }

    /// @notice Called by the token. Sponsor money goes to the aid pool, student money to their balance.
    function onConfidentialTransferReceived(address, address from, euint64 amount, bytes calldata)
        external
        returns (ebool accepted)
    {
        if (msg.sender != address(token)) revert NotToken();
        if (from == sponsor) {
            _setPool(FHE.add(_pool, amount));
        } else {
            if (!isEnrolled[from]) revert NotEnrolled();
            _setPersonal(from, FHE.add(_personal[from], amount));
        }
        emit Deposited(from);
        accepted = FHE.asEbool(true);
        FHE.allowTransient(accepted, msg.sender);
    }

    function addCafe(address cafe) external {
        if (msg.sender != sponsor) revert NotSponsor();
        isCafe[cafe] = true;
        emit CafeAdded(cafe);
    }

    /// @notice Every student is enrolled the same way. Students without aid get an encrypted zero.
    /// @dev Aid comes out of the pool. If the pool is too small, the student gets zero.
    function enroll(address student, externalEuint64 aid, bytes calldata proof) external {
        if (msg.sender != sponsor) revert NotSponsor();
        if (isEnrolled[student]) revert AlreadyEnrolled();
        isEnrolled[student] = true;
        _setAid(student, _takeFromPool(FHE.fromExternal(aid, proof)));
        _setPersonal(student, FHE.asEuint64(0));
        emit Enrolled(student);
    }

    /// @notice Adds aid later, for example weekly. Include every student, with an encrypted zero for
    ///         those without aid. Granting only to aided students would reveal them.
    /// @dev One transaction, so a failure can never leave some students updated and others not.
    function grantAid(address[] calldata students, externalEuint64[] calldata aid, bytes calldata proof) external {
        if (msg.sender != sponsor) revert NotSponsor();
        if (students.length == 0 || students.length != aid.length) revert BadAmount();
        for (uint256 i = 0; i < students.length; i++) {
            address student = students[i];
            if (!isEnrolled[student]) revert NotEnrolled();
            _setAid(student, FHE.add(_aid[student], _takeFromPool(FHE.fromExternal(aid[i], proof))));
            emit AidGranted(student);
        }
    }

    /// @notice Students can take back personal money. Aid can never be withdrawn.
    function withdraw(externalEuint64 amount, bytes calldata proof) external {
        if (!isEnrolled[msg.sender]) revert NotEnrolled();
        euint64 asked = FHE.fromExternal(amount, proof);
        euint64 personal = _personal[msg.sender];
        euint64 out = FHE.select(FHE.le(asked, personal), asked, FHE.asEuint64(0));
        _setPersonal(msg.sender, FHE.sub(personal, out));
        FHE.allowTransient(out, address(token));
        token.confidentialTransfer(msg.sender, out);
        emit Withdrawn(msg.sender);
    }

    /// @notice The student secretly picks the most aid one order may use.
    /// @dev Without this, a sponsor could work out the split: it knows the aid it gave, prices are
    ///      public, and aid is spent first. That a limit was set is public, the amount is not.
    ///      "No limit" is just a very large number, so it looks the same as any other choice.
    function setAidLimit(externalEuint64 limit, bytes calldata proof) external {
        if (!isEnrolled[msg.sender]) revert NotEnrolled();
        euint64 value = FHE.fromExternal(limit, proof);
        _aidLimit[msg.sender] = value;
        FHE.allowThis(value);
        FHE.allow(value, msg.sender);
        emit AidLimitSet(msg.sender);
    }

    function createOrder(address student, uint64 price) external returns (uint256 orderId) {
        if (!isCafe[msg.sender]) revert NotCafe();
        if (!isEnrolled[student]) revert NotEnrolled();
        if (price == 0) revert BadAmount();
        orderId = ++orderCount;
        Order storage o = _orders[orderId];
        o.cafe = msg.sender;
        o.student = student;
        o.price = price;
        emit OrderCreated(orderId, msg.sender, student, price);
    }

    /// @notice Pays with aid first, up to the student's limit, then personal money. If the total is too low, nothing moves.
    function pay(uint256 orderId) external {
        Order storage o = _orders[orderId];
        if (msg.sender != o.student) revert NotOrderStudent();
        if (o.submittedAt != 0) revert AlreadySubmitted();
        o.submittedAt = uint64(block.timestamp);

        euint64 aid = _aid[msg.sender];
        euint64 personal = _personal[msg.sender];
        euint64 zero = FHE.asEuint64(0);

        euint64 fromAid = FHE.min(aid, o.price);
        euint64 limit = _aidLimit[msg.sender];
        if (FHE.isInitialized(limit)) fromAid = FHE.min(fromAid, limit);
        euint64 fromPersonal = FHE.sub(o.price, fromAid);
        ebool ok = FHE.le(fromPersonal, personal);
        fromAid = FHE.select(ok, fromAid, zero);
        fromPersonal = FHE.select(ok, fromPersonal, zero);

        _setAid(msg.sender, FHE.sub(aid, fromAid));
        _setPersonal(msg.sender, FHE.sub(personal, fromPersonal));

        o.paid = ok;
        FHE.allowThis(ok);
        FHE.allow(ok, o.cafe);
        FHE.allow(ok, msg.sender);
        _setSplit(o, fromPersonal, fromAid);
        emit PaymentSubmitted(orderId);
    }

    /// @notice The café picks only the amount. The contract picks where it goes, without revealing it.
    function refund(uint256 orderId, uint64 amount) external {
        Order storage o = _orders[orderId];
        if (msg.sender != o.cafe) revert NotOrderCafe();
        if (o.submittedAt == 0) revert NotSubmitted();
        if (o.settled) revert AlreadySettled();
        if (amount == 0 || amount > o.price - o.refunded) revert BadAmount();
        o.refunded += amount;

        // An order that was never really paid refunds an encrypted zero.
        euint64 due = FHE.select(o.paid, FHE.asEuint64(amount), FHE.asEuint64(0));
        euint64 toPersonal = FHE.min(due, o.personalLeft);
        euint64 toAid = FHE.sub(due, toPersonal);

        _setPersonal(o.student, FHE.add(_personal[o.student], toPersonal));
        _setAid(o.student, FHE.add(_aid[o.student], toAid));
        _setSplit(o, FHE.sub(o.personalLeft, toPersonal), FHE.sub(o.aidLeft, toAid));
        emit Refunded(orderId, amount);
    }

    /// @notice After the refund window, the café takes what is left. An unpaid order pays out zero.
    function settle(uint256 orderId) external {
        Order storage o = _orders[orderId];
        if (msg.sender != o.cafe) revert NotOrderCafe();
        if (o.submittedAt == 0) revert NotSubmitted();
        if (o.settled) revert AlreadySettled();
        if (block.timestamp < uint256(o.submittedAt) + refundWindow) revert TooEarly();
        o.settled = true;
        euint64 due = FHE.select(o.paid, FHE.asEuint64(o.price - o.refunded), FHE.asEuint64(0));
        FHE.allowTransient(due, address(token));
        token.confidentialTransfer(msg.sender, due);
        emit Settled(orderId);
    }

    /// @notice Returns encrypted handles. Only the student can decrypt them.
    function balancesOf(address student) external view returns (euint64 personal, euint64 aid) {
        return (_personal[student], _aid[student]);
    }

    /// @notice The student's own limit on aid per order. Only the student can decrypt it.
    function aidLimitOf(address student) external view returns (euint64) {
        return _aidLimit[student];
    }

    /// @notice Aid money not given out yet. Only the sponsor can decrypt it.
    function aidPool() external view returns (euint64) {
        return _pool;
    }

    /// @notice `paid` can be decrypted by the café and student, the split only by the student.
    function getOrder(uint256 orderId)
        external
        view
        returns (
            address cafe,
            address student,
            uint64 price,
            uint64 refunded,
            uint64 submittedAt,
            bool settled,
            ebool paid,
            euint64 personalLeft,
            euint64 aidLeft
        )
    {
        Order storage o = _orders[orderId];
        return (o.cafe, o.student, o.price, o.refunded, o.submittedAt, o.settled, o.paid, o.personalLeft, o.aidLeft);
    }

    function _takeFromPool(euint64 asked) private returns (euint64 granted) {
        granted = FHE.select(FHE.le(asked, _pool), asked, FHE.asEuint64(0));
        _setPool(FHE.sub(_pool, granted));
    }

    /// @dev The sponsor may read the pool. It moves only when the sponsor funds it or gives aid,
    ///      never on a payment or refund, so it says nothing about what a student spends.
    function _setPool(euint64 value) private {
        _pool = value;
        FHE.allowThis(value);
        FHE.allow(value, sponsor);
    }

    function _setPersonal(address student, euint64 value) private {
        _personal[student] = value;
        FHE.allowThis(value);
        FHE.allow(value, student);
    }

    function _setAid(address student, euint64 value) private {
        _aid[student] = value;
        FHE.allowThis(value);
        FHE.allow(value, student);
    }

    function _setSplit(Order storage o, euint64 personalLeft, euint64 aidLeft) private {
        o.personalLeft = personalLeft;
        o.aidLeft = aidLeft;
        FHE.allowThis(personalLeft);
        FHE.allow(personalLeft, o.student);
        FHE.allowThis(aidLeft);
        FHE.allow(aidLeft, o.student);
    }
}
