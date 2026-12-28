// Checks every npm dependency against the GitHub Advisory Database, and fails on an advisory that nobody has triaged.
// The reasons are in docs/DEPENDENCIES.md.
//
// Usage: pnpm run audit:deps
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** High and critical advisories that were read and accepted, by the package that brings them in. */
const TRIAGED = {
  // Pimlico's bundler. It runs only in our tests, or on the machine of somebody who starts it. The app never loads it.
  'contracts>@pimlico/alto': [
    'GHSA-45rx-2jwx-cxfr',
    'GHSA-667r-xxjv-c9mm',
    'GHSA-9q9j-q6p8-xq58',
    'GHSA-c96f-x56v-gq3h',
    'GHSA-hwr6-493r-vm6h',
    'GHSA-jx2c-rxcm-jvmq',
    'GHSA-mrhx-c7xc-m3w5',
    'GHSA-p68q-wchp-6fh7',
  ],
  // The WebSocket client of ethers, in ZKNox's key script. Browsers use their own, and the script opens no connection.
  'vendor/ETHDILITHIUM/js>ethers>ws': ['GHSA-37g9-w4hg-h9qr', 'GHSA-96hv-2xvq-fx4p'],
} satisfies Record<string, string[]>

interface Finding {
  id: string
  severity: string
  path: string
}

function json(command: string, args: string[], cwd: string) {
  // Both tools exit with 1 when they find something, so the exit code says nothing about whether they worked.
  const { stdout, stderr } = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  try {
    return JSON.parse(stdout)
  } catch {
    throw new Error(`${command} ${args.join(' ')} gave no report:\n${stderr || stdout}`)
  }
}

function pnpmFindings(): Finding[] {
  const { advisories } = json('pnpm', ['audit', '--json'], ROOT) as {
    advisories?: Record<string, { github_advisory_id: string; severity: string; findings: { paths: string[] }[] }>
  }
  if (!advisories) throw new Error('pnpm audit gave no report. Is the npm registry reachable?')
  return Object.values(advisories).flatMap(({ github_advisory_id: id, severity, findings }) =>
    findings.flatMap(({ paths }) => paths.map((path) => ({ id, severity, path }))),
  )
}

/** ZKNox's key script has its own lockfile. */
function zknoxFindings(): Finding[] {
  const { vulnerabilities } = json('npm', ['audit', '--json'], `${ROOT}vendor/ETHDILITHIUM/js`) as {
    vulnerabilities?: Record<string, { via: (string | { url: string; severity: string })[] }>
  }
  if (!vulnerabilities) throw new Error('npm audit gave no report. Is the npm registry reachable?')
  return Object.entries(vulnerabilities).flatMap(([name, { via }]) =>
    via
      .filter((source) => typeof source !== 'string') // a string only points to another entry of this list
      .map(({ url, severity }) => ({
        id: url.split('/').at(-1) ?? url,
        severity,
        path: `vendor/ETHDILITHIUM/js>${name === 'ws' ? 'ethers>ws' : name}`,
      })),
  )
}

const findings = [...pnpmFindings(), ...zknoxFindings()]
const isSerious = ({ severity }: Finding) => severity === 'high' || severity === 'critical'
const sourceOf = ({ path }: Finding) => Object.keys(TRIAGED).find((source) => `${path}>`.startsWith(`${source}>`))

// Outside the two sources above, nothing is accepted, whatever its severity.
const open = findings.filter((finding) => {
  const source = sourceOf(finding)
  if (!source) return true
  return isSerious(finding) && !TRIAGED[source as keyof typeof TRIAGED].includes(finding.id)
})
const unused = Object.values(TRIAGED)
  .flat()
  .filter((id) => !findings.some((finding) => finding.id === id))

const ids = (list: Finding[]) => new Set(list.map(({ id }) => id)).size
console.log(`${ids(findings)} advisories, ${ids(findings.filter(isSerious))} of them high or critical.`)
for (const { id, severity, path } of open) console.error(`NOT TRIAGED  ${severity}  ${id}  ${path}`)
if (unused.length > 0) console.warn(`No longer reported, so remove them from the list: ${unused.join(', ')}`)
if (open.length > 0) process.exit(1)
console.log('All of them are triaged in docs/DEPENDENCIES.md.')
