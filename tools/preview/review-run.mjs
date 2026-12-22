import { spawn } from 'node:child_process'
import { cp, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { installBrowser, runSheet } from './review-json.mjs'

const repository = resolve(import.meta.dirname, '../..')
/** The base revision is measured with the sheet of this checkout, so the numbers compare. */
const sheetFiles = [
  'review.html',
  'review.css',
  'review.mjs',
  'review-metrics.mjs',
  'review-diagnostics.mjs',
  'review-inventory.mjs',
]
const address = /Preview with fixture data at (?<origin>http:\/\/\S+)\//u

function run(command, parameters, cwd, signal) {
  return new Promise((done, fail) => {
    const child = spawn(command, parameters, {
      cwd,
      signal,
      stdio: ['ignore', 2, 2],
    })
    child.once('error', fail)
    child.once('exit', (code) =>
      code === 0
        ? done()
        : fail(new Error(`${command} ${parameters.join(' ')} failed`)),
    )
  })
}

/** Start the preview in its own process group, so that stopping it leaves nothing behind. */
async function withPreview(checkout, signal, work) {
  await run(
    'npm',
    ['--prefix', 'frontend', 'run', 'build', '--', '--mode', 'preview'],
    checkout,
    signal,
  )
  const server = spawn(process.execPath, ['tools/preview/server.mjs'], {
    cwd: checkout,
    detached: true,
    env: { ...process.env, PREVIEW_PORT: '0' },
    stdio: ['ignore', 'pipe', 2],
  })
  const exited = new Promise((done) => server.once('exit', done))
  try {
    const origin = await new Promise((done, fail) => {
      let output = ''
      server.stdout.on('data', (chunk) => {
        output += chunk
        const found = address.exec(output)?.groups?.origin
        if (found) {
          done(found)
        }
      })
      server.once('error', fail)
      server.once('exit', () => fail(new Error('The preview did not start')))
    })
    return await work(origin)
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      process.kill(-server.pid, 'SIGTERM')
      await exited
    }
  }
}

async function withBaseCheckout(reference, signal, work) {
  await run(
    'git',
    ['rev-parse', '--verify', '--quiet', `${reference}^{commit}`],
    repository,
    signal,
  )
  const checkout = await mkdtemp(join(tmpdir(), 'cockpit-review-base-'))
  try {
    await run(
      'sh',
      [
        '-c',
        'git archive "$1" | tar -x -C "$2"',
        'archive',
        reference,
        checkout,
      ],
      repository,
      signal,
    )
    await symlink(
      join(repository, 'frontend/node_modules'),
      join(checkout, 'frontend/node_modules'),
    )
    for (const file of sheetFiles) {
      await cp(
        join(import.meta.dirname, file),
        join(checkout, 'tools/preview', file),
      )
    }
    return await work(checkout)
  } finally {
    await rm(checkout, { recursive: true, force: true })
  }
}

export function sheetAddress(origin, { views, cases, widths, themes }, skip) {
  const query = new URLSearchParams([
    ...views.map((name) => ['view', name]),
    ...cases.map((name) => ['case', name]),
    ...widths.map((width) => ['width', width]),
    ...themes.map((theme) => ['theme', theme]),
    ...(skip ? [['unknown', 'skip']] : []),
  ])
  return `${origin}/preview/review?${query}`
}

/** What changed per view, width and theme; a frame on one side only has no numbers to compare. */
export function differences(before, after) {
  const key = ({ view, width, theme }) => JSON.stringify([view, width, theme])
  const earlier = new Map(before.map((entry) => [key(entry), entry]))
  const changed = []
  for (const entry of after) {
    const { view, width, theme, ...now } = entry
    const previous = earlier.get(key(entry))
    earlier.delete(key(entry))
    if (!previous) {
      changed.push({ view, width, theme, added: true })
      continue
    }
    const metrics = [
      ...new Set([...Object.keys(previous), ...Object.keys(now)]),
    ]
      .filter(
        (metric) =>
          !['view', 'width', 'theme'].includes(metric) &&
          JSON.stringify(previous[metric]) !== JSON.stringify(now[metric]),
      )
      .map((metric) => [
        metric,
        { before: previous[metric], after: now[metric] },
      ])
    if (metrics.length > 0) {
      changed.push({ view, width, theme, changes: Object.fromEntries(metrics) })
    }
  }
  for (const { view, width, theme } of earlier.values()) {
    changed.push({ view, width, theme, removed: true })
  }
  return changed
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      base: { type: 'string' },
      case: { type: 'string', multiple: true, default: [] },
      width: { type: 'string', multiple: true, default: [] },
      theme: { type: 'string', multiple: true, default: [] },
    },
  })
  const selected = {
    views: positionals,
    cases: values.case,
    widths: values.width,
    themes: values.theme,
  }
  const budget = Number(process.env.REVIEW_BUDGET_MS ?? 600_000)
  const interrupted = new AbortController()
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(name, () =>
      interrupted.abort(new Error(`Interrupted by ${name}`)),
    )
  }
  const { signal } = interrupted
  const measure = (checkout, skip) =>
    withPreview(checkout, signal, (origin) =>
      runSheet(sheetAddress(origin, selected, skip), budget, signal),
    )

  await installBrowser(signal)
  const after = await measure(repository, false)
  if (values.base === undefined) {
    return after
  }
  const before = await withBaseCheckout(values.base, signal, (checkout) =>
    measure(checkout, true),
  )
  return {
    base: values.base,
    differences: differences(before.measurements, after.measurements),
    before,
    after,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    process.stdout.write(`${JSON.stringify(await main())}\n`)
  } catch (error) {
    // An aborted child names the interrupting signal as its cause.
    const reason = error.name === 'AbortError' ? error.cause : error
    process.stderr.write(`${reason.message}\n`)
    process.exitCode = 1
  }
}
