import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const repository = resolve(import.meta.dirname, '../..')
const require = createRequire(resolve(repository, 'frontend/package.json'))

/** The browser lives inside the checkout, so no machine needs one of its own. */
const browsersPath = resolve(repository, '.cache/ms-playwright')

const sheetState = () => ({
  ready: document.documentElement.dataset.reviewReady === 'true',
  error: document.documentElement.dataset.reviewError,
  json: document.querySelector('#measurements-json')?.textContent,
})

/**
 * The measurements of a finished sheet, undefined while it runs; a stopped sheet throws its reason.
 * @param {{ ready: boolean, error?: string, json?: string }} state
 */
export function sheetResult({ ready, error, json }) {
  if (error !== undefined) {
    throw new Error(`The sheet stopped: ${error}`)
  }
  return ready && json !== undefined ? JSON.parse(json) : undefined
}

/** Playwright reads where its browsers are when it loads. */
function playwright() {
  process.env.PLAYWRIGHT_BROWSERS_PATH = browsersPath
  return require('playwright-core')
}

/** Download the headless browser that the locked Playwright version names, if it is missing. */
export function installBrowser(signal) {
  const cli = resolve(
    require.resolve('playwright-core/package.json'),
    '../cli.js',
  )
  return new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      [cli, 'install', '--only-shell', 'chromium'],
      {
        env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersPath },
        signal,
        stdio: ['ignore', 2, 2],
      },
    )
    child.once('error', fail)
    child.once('exit', (code) =>
      code === 0
        ? done()
        : fail(new Error('The browser could not be installed')),
    )
  })
}

async function readSheet(page, address, budgetMs) {
  const deadline = Date.now() + budgetMs
  const remaining = () => Math.max(1, deadline - Date.now())
  try {
    await page.goto(address, { timeout: remaining() })
    await page.waitForFunction(
      () => {
        const { reviewReady, reviewError } = document.documentElement.dataset
        return reviewReady === 'true' || reviewError !== undefined
      },
      undefined,
      { polling: 250, timeout: remaining() },
    )
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error(`The sheet did not finish within ${budgetMs} ms`, {
        cause: error,
      })
    }
    throw error
  }
  return sheetResult(await page.evaluate(sheetState))
}

/**
 * Run the sheet in a headless browser, which needs no tab in the foreground. The browser runs in
 * real time: under a virtual time budget timers pass without rendered frames, so layouts that
 * settle in an animation frame were measured in a different state on every run.
 */
export async function runSheet(address, budgetMs, signal) {
  const browser = await playwright().chromium.launch({
    // Scrollbars take width from a layout, as they do for a reader who sees them.
    ignoreDefaultArgs: ['--hide-scrollbars'],
    // The caller handles signals, so that it also stops the preview and removes its files.
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  })
  const close = () => browser.close()
  signal?.addEventListener('abort', close, { once: true })
  try {
    signal?.throwIfAborted()
    const page = await browser.newPage({ viewport: null })
    return await readSheet(page, address, budgetMs)
  } catch (error) {
    signal?.throwIfAborted()
    throw error
  } finally {
    signal?.removeEventListener('abort', close)
    await close()
  }
}
