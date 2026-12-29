import { DialogType } from '@metamask/snaps-sdk'
import { Banner, Box, Copyable, Divider, Heading, Row, Text } from '@metamask/snaps-sdk/jsx'
import { type AlgorithmName, getAlgorithm } from './algorithms'
import type { StoredKey } from './keys'
import type { CheckedMessage } from './typed-data'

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

const NETWORKS: Record<string, string> = { '1': 'Ethereum Mainnet', '11155111': 'Sepolia' }

/** "newKeyId" becomes "New key id". */
const toWords = (name: string) => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Shows every value of the message, so the user approves what they read. Long values get a line of their own. */
export function confirmMessage(origin: string, key: StoredKey, message: CheckedMessage) {
  return confirm(
    <Box>
      <Heading>{toWords(message.action)}</Heading>
      {message.fields.map(({ name, value }) =>
        value.length <= 32 ? (
          <Row label={toWords(name)}>
            <Text>{value}</Text>
          </Row>
        ) : (
          <Box>
            <Text>{toWords(name)}</Text>
            <Copyable value={value} />
          </Box>
        ),
      )}
      <Divider />
      <Row label="Website">
        <Text>{origin}</Text>
      </Row>
      <Row label="For">
        <Text>{message.app}</Text>
      </Row>
      <Row label="Network">
        <Text>{NETWORKS[message.chainId] ?? `Chain ${message.chainId}`}</Text>
      </Row>
      <Text>Contract</Text>
      <Copyable value={message.contract} />
      <Row label="Sign with">
        <Text>{`${key.label} (${key.algorithm})`}</Text>
      </Row>
      <Text>Key ID</Text>
      <Copyable value={key.keyId} />
    </Box>,
  )
}
