import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const marker =
  /<script type="application\/json" id="measurements-json">(?<json>.*?)<\/script>/su

/** Read the measurements the sheet published into the dumped page. */
export function extractMeasurements(html) {
  const json = marker.exec(html)?.groups?.json
  if (json === undefined) {
    throw new Error('The sheet did not finish: no measurements in the page')
  }
  return JSON.parse(json)
}

/** Run the sheet in a headless browser, which needs no tab in the foreground. */
export async function runSheet(browser, address, budgetMs) {
  const { stdout } = await promisify(execFile)(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      `--virtual-time-budget=${budgetMs}`,
      '--dump-dom',
      address,
    ],
    { maxBuffer: 256 * 1024 * 1024 },
  )
  return extractMeasurements(stdout)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const browser = process.env.CHROME
  if (!browser) {
    throw new Error('Set CHROME to a Chrome or Chromium executable')
  }
  const port = process.env.PREVIEW_PORT ?? '8090'
  const query = new URLSearchParams(
    process.argv.slice(2).map((view) => ['view', view]),
  )
  const address = `http://127.0.0.1:${port}/preview/review?${query}`
  const budget = Number(process.env.REVIEW_BUDGET_MS ?? 600_000)
  const measurements = await runSheet(browser, address, budget)
  process.stdout.write(`${JSON.stringify(measurements)}\n`)
}
