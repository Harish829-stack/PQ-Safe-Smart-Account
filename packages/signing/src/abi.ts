import { parseAbi } from 'viem'

// The parts of our contracts that clients use. test/abi.test.ts compares them with the compiled contracts.

export const vaultAbi = parseAbi([
  'struct Call { address target; uint256 value; bytes data; }',
  'struct PackedUserOperation { address sender; uint256 nonce; bytes initCode; bytes callData; bytes32 accountGasLimits; uint256 preVerificationGas; bytes32 gasFees; bytes paymasterAndData; bytes signature; }',
  'function execute(address target, uint256 value, bytes data)',
  'function executeBatch(Call[] calls)',
  'function validateUserOp(PackedUserOperation userOp, bytes32 userOpHash, uint256 missingAccountFunds) returns (uint256 validationData)',
  'function ecdsaOwner() view returns (address)',
  'function pqKeyId() view returns (bytes32)',
  'function pqVerifier() view returns (address)',
  'function entryPoint() view returns (address)',
  'function securityProfile() view returns (string classicalScheme, string postQuantumScheme, string standard, uint8 nistCategory, address pqVerifier_, bytes32 pqKeyId_)',
  'event HybridSignatureVerified(bytes32 indexed userOpHash, bytes32 indexed pqKeyId, address indexed ecdsaSigner, address pqVerifier, bytes32 ecdsaSignatureHash, bytes32 mldsaSignatureHash)',
])

export const factoryAbi = parseAbi([
  'function createVault(address ecdsaOwner, bytes32 pqKeyId, bytes mldsaPublicKey) returns (address vault)',
  'function predictVault(address ecdsaOwner, bytes32 pqKeyId, bytes mldsaPublicKey) view returns (address)',
  'function entryPoint() view returns (address)',
  'function pqVerifier() view returns (address)',
  'event VaultCreated(address indexed vault, address indexed ecdsaOwner, bytes32 indexed pqKeyId, bytes mldsaPublicKey)',
])

export const verifierAbi = parseAbi(['function verify(bytes pk, bytes32 m, bytes signature) view returns (bytes4)'])

// Version 2. Its HybridSignatureVerified event is the one of version 1.

export const vaultV2Abi = parseAbi([
  'function changeAlgorithm(uint8 newAlgorithm, bytes publicKey, bytes newKey, bytes newKeySignature)',
  'function changeHash(uint8 newAlgorithm, bytes32 newKeyId) view returns (bytes32)',
  'function algorithm() view returns (uint8)',
  'function changeCount() view returns (uint64)',
  'function ecdsaOwner() view returns (address)',
  'function pqKeyId() view returns (bytes32)',
  'function pqVerifier() view returns (address)',
  'function entryPoint() view returns (address)',
  'event AlgorithmChanged(uint8 indexed previousAlgorithm, uint8 indexed newAlgorithm, bytes32 indexed newKeyId, bytes publicKey)',
])

export const factoryV2Abi = parseAbi([
  'function createVault(address ecdsaOwner, uint8 algorithm, bytes32 pqKeyId, bytes publicKey) returns (address vault)',
  'function predictVault(address ecdsaOwner, uint8 algorithm, bytes32 pqKeyId, bytes publicKey) view returns (address)',
  'event VaultCreated(address indexed vault, address indexed ecdsaOwner, bytes32 indexed pqKeyId, uint8 algorithm, bytes publicKey)',
])
