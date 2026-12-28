import { parseAbi } from 'viem'

// The parts of our contracts that clients use. test/abi.test.ts compares them with the compiled contracts.

export const vaultAbi = parseAbi([
  'struct Call { address target; uint256 value; bytes data; }',
  'function execute(address target, uint256 value, bytes data)',
  'function executeBatch(Call[] calls)',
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
