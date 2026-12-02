import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('builds a hashed frontend entry and assets', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'cockpit-build-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  execFileSync(
    'npm',
    [
      '--prefix',
      'frontend',
      'run',
      'build',
      '--',
      '--outDir',
      directory,
      '--emptyOutDir',
    ],
    {
      stdio: 'inherit',
    },
  )

  const index = readFileSync(join(directory, 'index.html'), 'utf8')
  const signIn = readFileSync(join(directory, 'sign-in.html'), 'utf8')
  const entry = index.match(/<script[^>]+src="\/assets\/(?<asset>[^"]+)"/u)
    ?.groups?.asset
  assert.ok(entry, 'expected an external entry script')
  const assets = readdirSync(join(directory, 'assets'))
  assert.ok(assets.includes(entry))

  const stylesheet = index.match(
    /rel="stylesheet"[^>]+href="\/assets\/(?<asset>[^"]+)"/u,
  )?.groups?.asset
  assert.ok(assets.includes(stylesheet), 'expected a built stylesheet')
  assert.ok(signIn.includes(`href="/assets/${stylesheet}"`))

  for (const asset of assets) {
    assert.match(asset, /-[\w-]{8,}\.[^.]+$/u)
  }
})
