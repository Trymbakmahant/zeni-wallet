// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IQorePQC} from "./IQorePQC.sol";

/// @notice Diana payment names. A name always resolves to its current NFT owner.
contract ZeniID is ERC721 {
    error InvalidLabel();
    error PQAuthorizationRequired();
    error InvalidKey();
    error InvalidProof();
    error InvalidDeadline();
    bytes32 private constant CLAIM = keccak256("ZeniID.claim.v1");
    bytes32 private constant MOVE = keccak256("ZeniID.transfer.v1");
    mapping(uint256 => uint256) public nonce;
    mapping(uint256 => bytes32) public guardianHash;
    event NameClaimed(string label, uint256 indexed tokenId, address indexed recipient);

    constructor() ERC721("Zeni ID", "ZENIID") {}

    function tokenIdFor(string calldata label) public pure returns (uint256) {
        bytes calldata text = bytes(label);
        if (text.length < 3 || text.length > 20) revert InvalidLabel();
        for (uint256 i; i < text.length; ++i) {
            bytes1 c = text[i];
            if (!(c >= "a" && c <= "z") && !(c >= "0" && c <= "9")) revert InvalidLabel();
        }
        return uint256(keccak256(text));
    }

    function registeredKey(address account) private view returns (bytes memory key) {
        (bool present, uint8 algorithm, bytes memory pubkey) = IQorePQC(address(0x0a02)).pqcKeyStatus(account);
        if (account == address(0) || !present || algorithm != 1 || pubkey.length != 2592) revert InvalidKey();
        return pubkey;
    }

    function digest(bytes32 action, uint256 id, address from, address to, bytes32 nextKey, uint256 deadline)
        private view returns (bytes32)
    {
        return keccak256(abi.encode(action, block.chainid, address(this), id, from, to, nextKey, nonce[id], deadline));
    }

    function claimDigest(string calldata label, address account, uint256 deadline) external view returns (bytes32) {
        return digest(CLAIM, tokenIdFor(label), address(0), account, keccak256(registeredKey(account)), deadline);
    }

    function transferDigest(uint256 id, address to, uint256 deadline) external view returns (bytes32) {
        return digest(MOVE, id, ownerOf(id), to, keccak256(registeredKey(to)), deadline);
    }

    function verify(bytes memory key, bytes32 message, uint256 deadline, bytes calldata proof) private view {
        if (deadline < block.timestamp || deadline > block.timestamp + 1 hours) revert InvalidDeadline();
        if (proof.length != 4627 || !IQorePQC(address(0x0a01)).pqcVerify(key, proof, abi.encodePacked(message))) revert InvalidProof();
    }

    function claim(string calldata label, uint256 deadline, bytes calldata proof) external {
        uint256 id = tokenIdFor(label);
        bytes memory key = registeredKey(msg.sender);
        bytes32 nextKey = keccak256(key);
        verify(key, digest(CLAIM, id, address(0), msg.sender, nextKey, deadline), deadline, proof);
        guardianHash[id] = nextKey;
        _safeMint(msg.sender, id);
        emit NameClaimed(label, id, msg.sender);
    }

    function transferWithProof(address to, uint256 id, uint256 deadline, bytes calldata proof) external {
        if (ownerOf(id) != msg.sender) revert PQAuthorizationRequired();
        bytes memory key = registeredKey(msg.sender);
        if (keccak256(key) != guardianHash[id]) revert InvalidKey();
        bytes32 nextKey = keccak256(registeredKey(to));
        verify(key, digest(MOVE, id, msg.sender, to, nextKey, deadline), deadline, proof);
        ++nonce[id];
        guardianHash[id] = nextKey;
        _safeTransfer(msg.sender, to, id);
    }

    function approve(address, uint256) public pure override { revert PQAuthorizationRequired(); }
    function setApprovalForAll(address, bool) public pure override { revert PQAuthorizationRequired(); }
    function transferFrom(address, address, uint256) public pure override { revert PQAuthorizationRequired(); }
    // OpenZeppelin's three-argument safeTransferFrom dispatches to this overload.
    function safeTransferFrom(address, address, uint256, bytes memory) public pure override { revert PQAuthorizationRequired(); }

    function resolve(string calldata label) external view returns (address) {
        return _ownerOf(tokenIdFor(label));
    }
}
