// TEST ONLY. Hashes the messages of version 3 with viem, which shares no code with the contracts (called through vm.ffi).
//
//   node typed.mjs <message> <chainId> <vault> <the message's values as JSON>  -> the EIP-712 hash
//   node typed.mjs amounts <wei,wei,...>                                       -> abi.encode(string[])

import { encodeAbiParameters, formatEther, hashTypedData } from 'viem'

// Written out here on purpose, and not taken from the signing library or the contracts.
const operation = [
  { name: 'maxFee', type: 'string' },
  { name: 'keyVersion', type: 'uint256' },
  { name: 'userOpHash', type: 'bytes32' },
]
const Call = [
  { name: 'to', type: 'address' },
  { name: 'amount', type: 'string' },
  { name: 'data', type: 'bytes' },
]
const types = {
  Payment: [{ name: 'amount', type: 'string' }, { name: 'to', type: 'address' }, ...operation],
  ContractCall: [...Call, ...operation],
  Batch: [{ name: 'calls', type: 'Call[]' }, ...operation],
  ChangeAlgorithm: [{ name: 'newAlgorithm', type: 'string' }, { name: 'newKeyId', type: 'bytes16' }, ...operation],
  ChangeOwner: [{ name: 'newOwner', type: 'address' }, ...operation],
  BecomeVaultKey: [
    { name: 'algorithm', type: 'string' },
    { name: 'keyId', type: 'bytes16' },
    { name: 'keyVersion', type: 'uint256' },
  ],
  BecomeVaultOwner: [
    { name: 'owner', type: 'address' },
    { name: 'keyVersion', type: 'uint256' },
  ],
}

const [command, first, vault, values] = process.argv.slice(2)
process.stdout.write(
  command === 'amounts'
    ? encodeAbiParameters([{ type: 'string[]' }], [first.split(',').map((wei) => `${formatEther(BigInt(wei))} ETH`)])
    : hashTypedData({
        domain: { name: 'PQ Vault', version: '3', chainId: Number(first), verifyingContract: vault },
        types: { [command]: types[command], ...(command === 'Batch' && { Call }) },
        primaryType: command,
        message: JSON.parse(values),
      }),
)
