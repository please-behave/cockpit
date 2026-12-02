// Fetches the read schemas of the pinned ledger release into vendor/ledger-schemas.
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const pin = /^LEDGER_SCHEMA_VERSION = "(?<version>\d+\.\d+\.\d+)"$/mu.exec(
  readFileSync('mise.toml', 'utf8'),
)
if (pin === null) {
  throw new Error('mise.toml does not pin LEDGER_SCHEMA_VERSION')
}
const url = `https://github.com/please-behave/ledger/releases/download/v${pin.groups.version}/ledger-read-schemas.tar.gz`
const response = await fetch(url)
if (!response.ok) {
  throw new Error(`Cannot fetch ${url}: ${response.status}`)
}

const target = join('vendor', 'ledger-schemas')
const scratch = mkdtempSync(join(tmpdir(), 'ledger-schemas-'))
try {
  const archive = join(scratch, 'schemas.tar.gz')
  writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  execFileSync('tar', ['-xzf', archive, '-C', target])
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
