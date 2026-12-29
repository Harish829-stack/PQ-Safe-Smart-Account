import { DialogType } from '@metamask/snaps-sdk'
import { Banner, Box, Copyable, Heading, Row, Text } from '@metamask/snaps-sdk/jsx'
import { type AlgorithmName, getAlgorithm } from './algorithms'
import type { StoredKey } from './keys'

/** Resolves to true only if the user approves. */
async function confirm(content: ReturnType<typeof Box>): Promise<boolean> {
  return (await snap.request({
    method: 'snap_dialog',
    params: { type: DialogType.Confirmation, content },
  })) as boolean
}

export function confirmNewKey(origin: string, algorithm: AlgorithmName, label: string) {
  const { standard, category } = getAlgorithm(algorithm)
  return confirm(
    <Box>
      <Heading>Create a post-quantum key?</Heading>
      <Row label="Website">
        <Text>{origin}</Text>
      </Row>
      <Row label="Algorithm">
        <Text>{algorithm}</Text>
      </Row>
      <Row label="Standard">
        <Text>{`${standard}, category ${category}`}</Text>
      </Row>
      <Row label="Label">
        <Text>{label}</Text>
      </Row>
      <Text>Your recovery phrase restores this key. The Snap never shows or exports the secret key.</Text>
    </Box>,
  )
}

export function confirmSignature(origin: string, key: StoredKey, hash: string) {
  return confirm(
    <Box>
      <Heading>{`Sign with ${key.algorithm}?`}</Heading>
      <Row label="Website">
        <Text>{origin}</Text>
      </Row>
      <Row label="Key">
        <Text>{key.label}</Text>
      </Row>
      <Text>Key ID</Text>
      <Copyable value={key.keyId} />
      <Text>Hash to sign</Text>
      <Copyable value={hash} />
      <Banner title="The Snap can't see what this approves" severity="warning">
        <Text>
          Sign only if you trust this website, asked for this yourself, and see the same hash there. A matching hash
          alone doesn't show what it approves.
        </Text>
      </Banner>
    </Box>,
  )
}
