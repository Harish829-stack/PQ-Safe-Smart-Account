import { byteAt, drawBytes } from './bytes.mjs'
import { askSepolia, command, toVerifierForm, verifierOf } from './sepolia.mjs'
import { connectSnap, findFlask, fromHex, hashOf, isLocal, temporarySigner, toHex, verify } from './signers.mjs'

// GitHub Pages can't forbid other websites to show this page in a frame, so a framed page stops here, with dead buttons.
if (window.top !== window) throw new Error('This page does not work in a frame')

const FIPS_204 = ['FIPS 204', 'https://csrc.nist.gov/pubs/fips/204/final']
const FIPS_205 = ['FIPS 205', 'https://csrc.nist.gov/pubs/fips/205/final']
const ALGORITHMS = [
  {
    name: 'ML-DSA-44',
    hint: 'A good first choice, with moderate sizes.',
    standard: FIPS_204,
    category: 2,
    key: 1312,
    signature: 2420,
  },
  {
    name: 'ML-DSA-65',
    hint: 'Stronger than ML-DSA-44, and larger.',
    standard: FIPS_204,
    category: 3,
    key: 1952,
    signature: 3309,
  },
  {
    name: 'SLH-DSA-SHA2-128s',
    hint: 'Relies only on a hash function. The largest signature.',
    standard: FIPS_205,
    category: 1,
    key: 32,
    signature: 7856,
  },
  {
    name: 'Falcon-512',
    hint: 'The smallest signature. Its standard isn’t final yet.',
    category: 1,
    key: 897,
    signature: 666,
  },
  {
    name: 'Falcon-1024',
    hint: 'The highest category, still compact. Its standard isn’t final yet.',
    category: 5,
    key: 1793,
    signature: 1280,
  },
]
const LARGEST = Math.max(...ALGORITHMS.map(({ signature }) => signature))

const $ = (id) => document.getElementById(id)
const number = (value) => value.toLocaleString('en-US')
const shortAddress = (address) => `${address.slice(0, 10)}…${address.slice(-6)}`
const shorten = (hex) => (hex.length > 40 ? `${hex.slice(0, 18)}…${hex.slice(-8)}` : hex)

/** Whether MetaMask Flask is in this browser. Without it, keys live in this page. */
let hasFlask = false
/** Where the keys live. Undefined until the first key. */
let signer
let keys = []
let selected
/** The last signature, with what it signs and the byte that the visitor changed, if any. */
let signed

function element(name, properties, ...children) {
  const node = Object.assign(document.createElement(name), properties)
  node.append(...children)
  return node
}

/**
 * Gives an element the room of its longest text from the start, so that nothing moves when its text changes. CSS stacks the
 * two names invisibly on the element's own text.
 */
function reserve(node, longest, other = node.textContent) {
  node.classList.add('steady')
  node.dataset.longest = longest
  node.dataset.other = other
  return node
}
/** A line of an answer, with the room for its longest version. */
const line = (className, longest, ...children) =>
  reserve(element('p', { className }, element('span', {}, ...children)), longest, '')

// The page itself

$('algorithm').append(...ALGORITHMS.map(({ name }) => element('option', { value: name }, name)))
const showHint = () => {
  const { hint } = ALGORITHMS.find(({ name }) => name === $('algorithm').value)
  $('algorithm-hint').replaceChildren(element('span', {}, hint))
}
$('algorithm').addEventListener('change', showHint)
showHint()
reserve(
  $('algorithm-hint'),
  ALGORITHMS.map(({ hint }) => hint).reduce((a, b) => (a.length > b.length ? a : b)),
  '',
)
reserve($('use-key'), 'Waiting for MetaMask…')
reserve($('sign-message'), 'Waiting for MetaMask…')
reserve($('get-flask'), 'I have installed it')
reserve($('reload'), 'Get MetaMask Flask')
reserve($('install-again'), 'Waiting for MetaMask…')
reserve($('tamper'), 'Undo the change')
reserve($('copy-signature'), 'Copied')
reserve($('copy-command'), 'Copied')

/** The size of a signature next to the largest one. */
function bar(share) {
  const namespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(namespace, 'svg')
  for (const [name, value] of [
    ['class', 'bar'],
    ['viewBox', '0 0 100 4'],
    ['preserveAspectRatio', 'none'],
    ['aria-hidden', 'true'],
  ])
    svg.setAttribute(name, value)
  for (const width of [100, 100 * share]) {
    const rect = document.createElementNS(namespace, 'rect')
    rect.setAttribute('width', width)
    rect.setAttribute('height', 4)
    svg.append(rect)
  }
  return svg
}
const cell = (label, ...children) => {
  const node = element('td', {}, ...children)
  node.dataset.label = label
  return node
}
$('table').append(
  ...ALGORITHMS.map(({ name, hint, standard, category, key, signature }) =>
    element(
      'tr',
      {},
      element('th', { scope: 'row' }, name, element('span', { className: 'muted' }, hint)),
      cell(
        'Standard',
        ...(standard ? [element('a', { href: standard[1] }, `NIST ${standard[0]}`)] : ['Not final yet']),
      ),
      cell('Strength', `Category ${category}`),
      cell('Public key', `${number(key)} bytes`),
      cell('Signature', `${number(signature)} bytes`, bar(signature / LARGEST)),
    ),
  ),
)

// Steps

const STEPS = ['step-flask', 'step-key', 'step-sign']
/** The next step has a frame. Without Flask that is the first one, but the key can be made right away as well. */
const currentStep = () => (selected ? 2 : hasFlask ? 1 : 0)

function render() {
  const current = currentStep()
  for (const [index, id] of STEPS.entries()) {
    const isDone = index === 0 ? hasFlask : index < current
    $(id).toggleAttribute('data-done', isDone)
    if (index === current) $(id).setAttribute('aria-current', 'step')
    else $(id).removeAttribute('aria-current')
    $(id).querySelector('.step-number').textContent = isDone ? '✓' : index + 1
  }
  $('step-flask').querySelector('.step-done').textContent = hasFlask ? 'Installed' : ''
  $('step-key').querySelector('.step-done').textContent = selected ? `${selected.algorithm} ready` : ''
  $('flask-actions').hidden = hasFlask
  if (hasFlask)
    $('flask-text').textContent = 'MetaMask Flask is in this browser. PQ Signer adds your post-quantum keys to it.'
  $('place').textContent = hasFlask
    ? 'MetaMask adds PQ Signer first if it is missing, then asks you to approve the key.'
    : selected
      ? 'This key lives in this page only, and it’s gone when you reload.'
      : 'Without Flask, a real key is made in this page. It’s gone when you reload.'
  for (const id of ['create-key', 'get-flask']) {
    $(id).classList.toggle('primary', !selected)
    $(id).classList.toggle('secondary', selected !== undefined)
  }
  reserve($('create-key'), 'Create another key', hasFlask ? 'Waiting for MetaMask…' : 'Create the key')
  $('create-key').textContent = selected ? 'Create another key' : 'Create the key'
  $('use-key').hidden = !hasFlask || selected !== undefined
  $('sign-message').disabled = !selected
  $('keys').disabled = !selected
  $('keys').replaceChildren(
    ...(selected ? [] : [element('option', {}, 'Create one first')]),
    ...keys.map(({ keyId, algorithm }) =>
      element('option', { value: keyId, selected: keyId === selected?.keyId }, `${algorithm}, ${keyId.slice(0, 10)}…`),
    ),
  )
  $('hash-note').hidden = !signer?.inSnap
}

/** After a step, the focus moves to the next one, so that a keyboard or screen reader goes on from there. */
function goOn() {
  render()
  $(STEPS[currentStep()]).querySelector('h2').focus({ preventScroll: true })
}

function explain(error) {
  if (error.code === 4001) return 'You declined this in MetaMask, so nothing was created or signed.'
  if (/failed to fetch/i.test(error.message)) {
    return isLocal
      ? 'MetaMask couldn’t load the Snap from this computer. Start it with “pnpm start” in the snap folder, then try again.'
      : 'MetaMask couldn’t get the Snap from npm. Check your internet connection, then try again.'
  }
  if (/not permitted to handle requests|algorithm must be one of/.test(error.message)) {
    return isLocal
      ? 'Your Snap is older than this page. Restart “pnpm start”, then install the Snap again at the bottom of this page.'
      : 'Your Snap doesn’t fit this page. Reload the page, then connect again.'
  }
  return error.message
}

/** Runs an action, and tells whether it worked. Meanwhile its button stays focusable but does nothing, and an error appears next to it. */
async function run(button, waiting, action) {
  if (button.ariaDisabled) return
  const text = button.textContent
  const place = button.closest('.start-action') ?? button
  if (place.nextElementSibling?.matches('.notice')) place.nextElementSibling.remove()
  button.ariaDisabled = 'true'
  button.textContent = waiting
  // Signing here can take a second and blocks the page, so let the button change first.
  await new Promise((resolve) => setTimeout(resolve, 50))
  try {
    await action()
    return true
  } catch (error) {
    place.after(element('p', { className: 'notice error', role: 'alert' }, explain(error)))
    return false
  } finally {
    button.ariaDisabled = null
    button.textContent = text
  }
}

/** Connects PQ Signer in MetaMask Flask, or keeps the keys in this page when there is no Flask. */
async function useSigner() {
  signer ??= hasFlask ? await connectSnap() : temporarySigner()
  keys = await signer.listKeys()
}

findFlask(() => {
  hasFlask = true
  // A key that was made in this page before Flask answered stays there.
  render()
})
$('developer').hidden = !isLocal

// MetaMask shows itself only to pages that load after it was installed.
$('get-flask').addEventListener('click', () => {
  $('get-flask').hidden = true
  $('reload').hidden = false
})
$('reload').addEventListener('click', () => location.reload())

$('create').addEventListener('submit', (event) => {
  event.preventDefault()
  run($('create-key'), hasFlask ? 'Waiting for MetaMask…' : 'Working…', async () => {
    await useSigner()
    const algorithm = $('algorithm').value
    // The Snap wants a different label for each key.
    let count = 1
    while (keys.some((key) => key.label === `${algorithm} key ${count}`)) count++
    selected = await signer.createKey(algorithm, `${algorithm} key ${count}`)
    keys = await signer.listKeys()
    clearSignature()
  }).then((isDone) => isDone && goOn())
})
$('use-key').addEventListener('click', ({ target }) =>
  run(target, 'Waiting for MetaMask…', async () => {
    await useSigner()
    if (!keys.length) throw new Error('PQ Signer has no key yet. Create the first one.')
    selected = keys.at(-1)
  }).then((isDone) => isDone && goOn()),
)
$('keys').addEventListener('change', () => {
  selected = keys.find(({ keyId }) => keyId === $('keys').value)
  clearSignature()
  render()
})
$('install-again').addEventListener('click', ({ target }) =>
  run(target, 'Waiting for MetaMask…', async () => {
    // A refusal leaves no Snap and no keys.
    signer = selected = undefined
    keys = []
    clearSignature()
    signer = await connectSnap(true)
    keys = await signer.listKeys()
    selected = keys.at(-1)
  }).then(render),
)

function showHash() {
  $('hash').value = hashOf($('message').value)
}
$('message').addEventListener('input', showHash)
showHash()

$('sign').addEventListener('submit', (event) => {
  event.preventDefault()
  if (!selected) return
  run($('sign-message'), signer.waiting, async () => {
    const [key, message, hash] = [selected, $('message').value, $('hash').value]
    const signature = fromHex(await signer.signHash(key.keyId, hash))
    signed = { key, message, hash, signature, inSnap: signer.inSnap }
    showSignature(true)
    $('panel').scrollIntoView({ block: 'nearest' })
    $('panel-title').focus({ preventScroll: true })
  })
})

// The signature

function clearSignature() {
  signed = undefined
  question++
  $('panel').dataset.state = 'empty'
  $('tamper-actions').hidden = $('result').hidden = $('live').hidden = true
  $('bytes-text').textContent =
    'It appears here once you have signed, one square for each byte. Then change a bit, and see it refused.'
  drawBytes($('bytes'))
}

/** Checks the signature as it is now, changed or not, and shows what came out. */
function showSignature(isNew = false) {
  const { key, message, hash, signature, inSnap, changed } = signed
  const start = performance.now()
  const isValid = verify(key.algorithm, signature, hash, key.publicKey)
  const time = Math.max(1, Math.round(performance.now() - start))
  const isChanged = changed !== undefined
  const bits = number(signature.length * 8)

  $('panel').dataset.state = 'signed'
  $('verdict').className = `notice ${isValid ? 'success' : 'error'}`
  const broken = ` You changed 1 of ${bits} bits, and the signature no longer counts.`
  $('verdict').replaceChildren(
    line(
      '',
      `Refused.${broken}`,
      element('b', {}, isValid ? 'Valid.' : 'Refused.'),
      isValid
        ? isChanged
          ? ' It should have been refused. Please report this.'
          : ' This key signed exactly this message.'
        : isChanged
          ? broken
          : ' The signature does not fit this message and key.',
    ),
  )
  drawBytes($('bytes'), signature, { changed, animate: isNew })
  $('bytes-text').textContent =
    `${number(signature.length)} bytes, one for each square. Click a square to change a bit.`
  $('tamper-actions').hidden = $('result').hidden = false
  $('tamper').textContent = isChanged ? 'Undo the change' : 'Change one bit'
  $('result').replaceChildren(
    ...Object.entries({
      Message: message,
      Algorithm: key.algorithm,
      'Signed by': inSnap ? 'PQ Signer in MetaMask Flask' : 'A temporary key in this page',
      'Checked by': `This page, in ${number(time)} ms`,
      'Public key': shorten(key.publicKey),
    }).map(([name, value]) => element('div', {}, element('dt', {}, name), element('dd', {}, value))),
  )
  checkOnSepolia(isValid)
}

const MEANS = {
  valid: '0x024ad318 means valid. It is the number of the contract’s own function.',
  refused: 'A valid signature gets 0x024ad318. Everything else is a refusal.',
}
/** What the contract says, in three lines that always have the same room, also while the page still asks. */
const answer = (first, raw = '', meaning = '') =>
  element(
    'div',
    { className: 'answer' },
    line('', 'Refused. The contract 0x00000000…000000 answered at block 00,000,000, in 0,000 ms:', ...[first].flat()),
    line('mono', `0x${'0'.repeat(64)}`, raw),
    line('small', MEANS.valid, meaning),
  )

/** The live contract checks the same bytes. An answer counts only while the signature on the page is still the same. */
let question = 0
async function checkOnSepolia(isValidHere) {
  const id = ++question
  const { key, hash, signature } = signed
  const place = $('live-answer')
  const form = verifierOf(key.algorithm) && toVerifierForm(key.algorithm, signature)
  $('live').hidden = false
  // Only the button's room stays, or everything below would jump.
  $('copy-command').style.visibility = form ? 'visible' : 'hidden'
  $('copy-actions').hidden = !verifierOf(key.algorithm)
  $('live').dataset.answer = 'none'
  if (!form) {
    place.replaceChildren(
      verifierOf(key.algorithm)
        ? answer('This change broke the way that Falcon-512 packs its numbers, so there is nothing left to send.')
        : `Sepolia has no contract that checks ${key.algorithm}, so only this page checked it.`,
    )
    return
  }
  place.replaceChildren(answer('Asking the contract…'))
  try {
    const live = await askSepolia(key.algorithm, { signature: form, hash, publicKey: key.publicKey })
    if (id !== question) return
    const link = (path, text) =>
      element('a', { href: `https://sepolia.etherscan.io/${path}`, target: '_blank', rel: 'noreferrer' }, text)
    $('live').dataset.answer = live.isValid ? 'valid' : 'refused'
    place.replaceChildren(
      answer(
        [
          element('b', {}, live.isValid ? 'Valid.' : 'Refused.'),
          ' The contract ',
          link(`address/${live.address}`, shortAddress(live.address)),
          ' answered at block ',
          link(`block/${live.blockNumber}`, number(live.blockNumber)),
          `, in ${number(live.time)} ms:`,
        ],
        live.raw,
        live.isValid ? MEANS.valid : MEANS.refused,
      ),
    )
    if (live.isValid !== isValidHere)
      place.append(
        element('p', {}, 'This page and the contract disagree. That should never happen, so please report it.'),
      )
  } catch {
    if (id !== question) return
    const again = element('button', { type: 'button', className: 'link-button' }, 'Ask again')
    again.addEventListener('click', () => checkOnSepolia(isValidHere))
    place.replaceChildren(answer(['The Sepolia node gave no answer, so only this page checked the signature. ', again]))
  }
}

/** A byte whose change leaves a signature that Sepolia can be asked about. For Falcon-512, not every byte does. */
function pickByte() {
  const { key, signature } = signed
  for (;;) {
    const index = Math.floor(Math.random() * signature.length)
    if (toVerifierForm(key.algorithm, signature.with(index, signature[index] ^ 1))) return index
  }
}

/** Flips the lowest bit of a byte. Doing it twice, or choosing another byte, restores the first one. */
function change(index) {
  const previous = signed.changed
  if (previous !== undefined) signed.signature[previous] ^= 1
  signed.changed = index === previous ? undefined : index
  if (signed.changed !== undefined) signed.signature[signed.changed] ^= 1
  showSignature()
}

$('tamper').addEventListener('click', () => {
  change(signed.changed ?? pickByte())
})
$('bytes').addEventListener('click', (event) => {
  const index = signed && byteAt($('bytes'), event, signed.signature.length)
  if (index !== undefined) change(index)
})

let width
new ResizeObserver(([{ contentRect }]) => {
  // Drawing sets the height, so only a new width needs a new drawing.
  if (contentRect.width === width) return
  width = contentRect.width
  drawBytes($('bytes'), signed?.signature, { changed: signed?.changed })
}).observe($('bytes'))

// Copying

async function copy(button, value) {
  const text = button.textContent
  await navigator.clipboard.writeText(value)
  button.textContent = 'Copied'
  setTimeout(() => {
    button.textContent = text
  }, 2_000)
}
$('copy-signature').addEventListener('click', ({ target }) => copy(target, toHex(signed.signature)))
$('copy-command').addEventListener('click', ({ target }) => {
  const { key, hash, signature } = signed
  copy(
    target,
    command(key.algorithm, { signature: toVerifierForm(key.algorithm, signature), hash, publicKey: key.publicKey }),
  )
})

render()
clearSignature()
