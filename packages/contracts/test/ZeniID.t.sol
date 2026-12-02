// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ZeniID} from "../src/ZeniID.sol";
import {IQorePQC} from "../src/IQorePQC.sol";

interface IdVm {
    function prank(address) external;
    function expectRevert() external;
    function expectRevert(bytes4) external;
    function mockCall(address, bytes calldata, bytes calldata) external;
    function warp(uint256) external;
}
contract ZeniIDTest {
    IdVm constant vm = IdVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    ZeniID names = new ZeniID();
    address alice = address(0xa11ce);
    address bob = address(0xb0b);
    bytes key = new bytes(2592);
    bytes proof = new bytes(4627);
    uint256 deadline;
    function register(address who, bytes memory pk) private {
        vm.mockCall(address(0x0a02), abi.encodeCall(IQorePQC.pqcKeyStatus, (who)), abi.encode(true, uint8(1), pk));
    }
    function permit(bytes32 message) private {
        vm.mockCall(address(0x0a01), abi.encodeCall(IQorePQC.pqcVerify, (key, proof, abi.encodePacked(message))), abi.encode(true));
    }
    function setUp() public {
        register(alice, key);
        bytes memory bobKey = new bytes(2592); bobKey[0] = 0x77;
        register(bob, bobKey);
        vm.mockCall(address(0x0a01), abi.encodeWithSelector(IQorePQC.pqcVerify.selector), abi.encode(false));
        deadline = block.timestamp + 120;
    }
    function mint() private {
        permit(names.claimDigest("alice", alice, deadline));
        vm.prank(alice); names.claim("alice", deadline, proof);
    }
    function testClaimAndTransfer() public {
        require(names.resolve("alice") == address(0));
        mint();
        uint256 id = names.tokenIdFor("alice");
        require(names.resolve("alice") == alice && names.supportsInterface(0x80ac58cd));
        vm.expectRevert(); vm.prank(alice); names.claim("alice", deadline, proof);
        permit(names.transferDigest(id, bob, deadline));
        vm.expectRevert(ZeniID.PQAuthorizationRequired.selector); vm.prank(bob); names.transferWithProof(bob, id, deadline, proof);
        vm.expectRevert(ZeniID.InvalidProof.selector); vm.prank(alice); names.transferWithProof(alice, id, deadline, proof);
        vm.prank(alice); names.transferWithProof(bob, id, deadline, proof);
        require(names.resolve("alice") == bob && names.ownerOf(id) == bob && names.nonce(id) == 1);
    }
    function testAllOrdinaryOwnershipEntryPointsDisabled() public {
        mint(); uint256 id = names.tokenIdFor("alice");
        vm.expectRevert(ZeniID.PQAuthorizationRequired.selector); vm.prank(alice); names.approve(bob,id);
        vm.expectRevert(ZeniID.PQAuthorizationRequired.selector); vm.prank(alice); names.setApprovalForAll(bob,true);
        vm.expectRevert(ZeniID.PQAuthorizationRequired.selector); vm.prank(alice); names.transferFrom(alice,bob,id);
        vm.expectRevert(ZeniID.PQAuthorizationRequired.selector); vm.prank(alice); names.safeTransferFrom(alice,bob,id);
        vm.expectRevert(ZeniID.PQAuthorizationRequired.selector); vm.prank(alice); names.safeTransferFrom(alice,bob,id,"");
        require(names.ownerOf(id) == alice);
    }
    function testPinAndNonceAndExpiry() public {
        mint(); uint256 id = names.tokenIdFor("alice");
        permit(names.transferDigest(id, alice, deadline));
        vm.prank(alice); names.transferWithProof(alice, id, deadline, proof);
        vm.expectRevert(ZeniID.InvalidProof.selector); vm.prank(alice); names.transferWithProof(alice, id, deadline, proof);
        permit(names.transferDigest(id, bob, deadline));
        vm.warp(deadline + 1);
        vm.expectRevert(ZeniID.InvalidDeadline.selector); vm.prank(alice); names.transferWithProof(bob, id, deadline, proof);
        bytes memory replacement = new bytes(2592); replacement[0] = 0x55;
        register(alice,replacement);
        vm.expectRevert(ZeniID.InvalidKey.selector); vm.prank(alice); names.transferWithProof(bob, id, deadline + 120, proof);
    }
    function testMintRequiresProofForExactNameAndKey() public {
        permit(names.claimDigest("alice", alice, deadline));
        vm.expectRevert(ZeniID.InvalidProof.selector); vm.prank(alice); names.claim("other", deadline, proof);
        vm.expectRevert(ZeniID.InvalidProof.selector); vm.prank(bob); names.claim("alice", deadline, proof);
        vm.expectRevert(ZeniID.InvalidProof.selector); vm.prank(alice); names.claim("alice", deadline, hex"01");
        vm.expectRevert(ZeniID.InvalidDeadline.selector); vm.prank(alice); names.claim("alice", block.timestamp + 1 days, proof);
    }
    function testRejectsNoncanonicalNames() public {
        vm.expectRevert(); names.tokenIdFor("Alice");
        vm.expectRevert(); names.tokenIdFor("alice.zeni");
        vm.expectRevert(); names.tokenIdFor("xy");
        vm.expectRevert(); names.tokenIdFor("alice-bob");
    }
}
