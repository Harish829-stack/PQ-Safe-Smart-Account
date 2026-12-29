import { byteAt, drawBytes } from './bytes.mjs'
import { connectSnap, findFlask, fromHex, hashOf, isSnapInstalled, temporarySigner, toHex, verify } from './signers.mjs'

// GitHub Pages can't forbid other websites to show this page in a frame, so a framed page stops here, with dead buttons.
if (window.top !== window) throw new Error('This page does not work in a frame')

const HINTS = {
  'ML-DSA-44': 'A good first choice. Final NIST standard.',
  'ML-DSA-65': 'Larger, and one category stronger. Final NIST standard.',
  'SLH-DSA-SHA2-128s': 'Relies only on a hash function. Final NIST standard, largest signature.',
  'Falcon-512': 'The smallest signature. Its standard isn’t final yet.',
  'Falcon-1024': 'The highest security category. Its standard isn’t final yet.',
}

const $ = (id) => document.getElementById(id)
const number = (value) => value.toLocaleString('en-US')
const shorten = (hex) => (hex.length > 40 ? `${hex.slice(0, 18)}…${hex.slice(-8)}` : hex)

/** Where the keys live. Undefined until the visitor has chosen. */
let signer
let keys = []
let selected
let isCreating = false
/** The last signature, with what it signs and the byte that the visitor changed, if any. */
let signed

function element(name, properties, ...children) {
  const node = Object.assign(document.createElement(name), properties)
  node.append(...children)
  return node
}

function choice(group, value, title, hint, checked, hintClass = 'muted') {
  const input = element('input', { type: 'radio', name: group, value, checked })
  return element(
    'label',
    { className: 'choice' },
    input,
    element('span', {}, element('b', {}, title), element('span', { className: hintClass }, hint)),
  )
}

// Steps

const STEPS = ['step-connect', 'step-key', 'step-sign']
const currentStep = () => (!signer ? 0 : !selected || isCreating ? 1 : 2)

function render() {
  const current = currentStep()
  for (const [index, id] of STEPS.entries()) {
    const state = index < current ? 'done' : index === current ? 'current' : 'waiting'
    $(id).dataset.state = state
    $(id).querySelector('.step-state').textContent = { done: 'Done', current: 'Now', waiting: 'Not yet' }[state]
  }
  $('place').textContent = signer?.inSnap
    ? 'PQ Signer in MetaMask Flask.'
    : 'A temporary key in this page. It’s gone when you reload, and MetaMask isn’t involved.'
  $('keep-key').hidden = !selected
  $('keys').replaceChildren(
    $('keys').querySelector('legend'),
    ...keys.map(({ keyId, algorithm }) =>
      choice('key', keyId, algorithm, shorten(keyId), keyId === selected?.keyId, 'muted mono'),
    ),
  )
  $('hash-text').textContent = signer?.inSnap
    ? 'MetaMask will show this hash of your message. Approve only if it’s the same.'
    : 'This hash of your message is what gets signed.'
}

/** After a step, the focus moves to the next one, so that a keyboard or screen reader goes on from there. */
function goOn() {
  render()
  $(STEPS[currentStep()]).querySelector('h3').focus({ preventScroll: true })
}

function explain(error) {
  if (error.code === 4001) return 'You declined this in MetaMask, so nothing was created or signed.'
  if (/failed to fetch/i.test(error.message)) {
    return 'MetaMask couldn’t load the Snap from this computer. Start it with “pnpm start” in the snap folder, then try again.'
  }
  if (/not permitted to handle requests|algorithm must be one of/.test(error.message)) {
    return 'Your Snap is older than this page. Update the code, run “pnpm start”, then install the Snap again at the bottom of this page.'
  }
  return error.message
}

/** Runs an action. Meanwhile its button stays focusable but does nothing, and an error appears next to it. */
async function run(button, waiting, action) {
  if (button.ariaDisabled) return
  const text = button.textContent
  const place = button.closest('.actions') ?? button
  if (place.nextElementSibling?.matches('.notice')) place.nextElementSibling.remove()
  button.ariaDisabled = 'true'
  button.textContent = waiting
  // Signing here can take a second and blocks the page, so let the button change first.
  await new Promise((resolve) => setTimeout(resolve, 50))
  try {
    await action()
  } catch (error) {
    place.after(element('p', { className: 'notice error', role: 'alert' }, explain(error)))
  } finally {
    button.ariaDisabled = null
    button.textContent = text
  }
}

async function useSigner(next) {
  signer = next
  keys = await signer.listKeys()
  selected = keys[0]
  isCreating = false
  goOn()
}

async function showFlask() {
  $('with-flask').hidden = false
  $('without-flask').hidden = true
  const installed = await isSnapInstalled().catch(() => false)
  // On this computer's own copy of the page, "pnpm start" runs already.
  $('start-snap').hidden = installed || location.hostname === 'localhost'
  $('flask-text').textContent = installed
    ? 'PQ Signer is installed in your MetaMask Flask.'
    : $('start-snap').hidden
      ? 'This adds the PQ Signer Snap to your MetaMask Flask.'
      : 'The Snap isn’t published yet, so MetaMask Flask loads it from your own computer. Start it there first:'
}
findFlask(showFlask)

$('connect').addEventListener('click', ({ target }) =>
  run(target, 'Waiting for MetaMask…', async () => useSigner(await connectSnap())),
)
for (const button of document.querySelectorAll('[data-temporary]')) {
  button.addEventListener('click', () => useSigner(temporarySigner()))
}
$('change-place').addEventListener('click', () => {
  signer = selected = undefined
  keys = []
  clearSignature()
  goOn()
})
$('install-again').addEventListener('click', ({ target }) =>
  run(target, 'Waiting for MetaMask…', async () => {
    // A refusal leaves no Snap and no keys.
    signer = selected = undefined
    keys = []
    clearSignature()
    render()
    await useSigner(await connectSnap(true))
  }),
)

$('algorithms-choice').append(
  ...Object.entries(HINTS).map(([name, hint], index) => choice('algorithm', name, name, hint, index === 0)),
)
$('create').addEventListener('submit', (event) => {
  event.preventDefault()
  run($('create-key'), signer.waiting, async () => {
    const algorithm = new FormData(event.target).get('algorithm')
    // The Snap wants a different label for each key.
    let count = 1
    while (keys.some((key) => key.label === `${algorithm} key ${count}`)) count++
    const key = await signer.createKey(algorithm, `${algorithm} key ${count}`)
    keys = await signer.listKeys()
    selected = key
    isCreating = false
    clearSignature()
    goOn()
  })
})
$('another-key').addEventListener('click', () => {
  isCreating = true
  goOn()
})
$('keep-key').addEventListener('click', () => {
  isCreating = false
  goOn()
})
$('keys').addEventListener('change', ({ target }) => {
  selected = keys.find((key) => key.keyId === target.value)
  clearSignature()
})

const showHash = () => {
  $('hash').value = hashOf($('message').value)
}
$('message').addEventListener('input', showHash)
showHash()

$('sign').addEventListener('submit', (event) => {
  event.preventDefault()
  run($('sign-message'), signer.waiting, async () => {
    const [key, message, hash] = [selected, $('message').value, $('hash').value]
    const signature = fromHex(await signer.signHash(key.keyId, hash))
    signed = { key, message, hash, signature, inSnap: signer.inSnap }
    showSignature(true)
    if (matchMedia('(max-width: 56rem)').matches) $('panel').scrollIntoView()
  })
})

// The signature

function clearSignature() {
  signed = undefined
  $('panel').dataset.state = 'empty'
  $('tamper-actions').hidden = $('result').hidden = true
  $('bytes-text').textContent = 'Your signature will appear here, one square for each byte.'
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
  $('verdict').replaceChildren(
    element('b', {}, isValid ? 'Valid.' : 'Refused.'),
    isValid
      ? isChanged
        ? ' It should have been refused. Please report this.'
        : ' This key signed exactly this message.'
      : isChanged
        ? ` You changed 1 of ${bits} bits, and the signature no longer counts.`
        : ' The signature does not fit this message and key.',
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
  change(signed.changed ?? Math.floor(Math.random() * signed.signature.length))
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
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', () => copy(button, $(button.dataset.copy).textContent))
}

render()
clearSignature()
