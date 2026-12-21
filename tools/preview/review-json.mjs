import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const listening = /DevTools listening on (?<address>ws:\/\/\S+)/u
const sheetState = `JSON.stringify({
  ready: document.documentElement?.dataset.reviewReady === 'true',
  error: document.documentElement?.dataset.reviewError,
  json: document.querySelector('#measurements-json')?.textContent,
})`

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

function debuggerAddress(chrome) {
  return new Promise((resolve, reject) => {
    let output = ''
    chrome.stderr.on('data', (chunk) => {
      output += chunk
      const address = listening.exec(output)?.groups?.address
      if (address) {
        resolve(address)
      }
    })
    chrome.once('error', reject)
    chrome.once('exit', () =>
      reject(new Error('The browser ended before it accepted a connection')),
    )
  })
}

async function connect(address) {
  const socket = new WebSocket(address)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  const pending = new Map()
  let lastId = 0
  socket.addEventListener('close', () => {
    for (const call of pending.values()) {
      call.reject(new Error('The browser closed the connection'))
    }
  })
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data)
    const call = pending.get(id)
    if (!call) {
      return
    }
    pending.delete(id)
    if (error) {
      call.reject(new Error(error.message))
    } else {
      call.resolve(result)
    }
  })
  return (method, params, sessionId) =>
    new Promise((resolve, reject) => {
      lastId += 1
      pending.set(lastId, { resolve, reject })
      socket.send(JSON.stringify({ id: lastId, method, params, sessionId }))
    })
}

/** Settle with the call, or fail once the deadline passes while it is still pending. */
export function beforeDeadline(call, deadline, budgetMs) {
  let timer
  const expired = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`The sheet did not finish within ${budgetMs} ms`)),
      Math.max(0, deadline - Date.now()),
    )
  })
  return Promise.race([call, expired]).finally(() => clearTimeout(timer))
}

async function readSheet(send, address, budgetMs, signal) {
  const deadline = Date.now() + budgetMs
  const bounded = (...call) => beforeDeadline(send(...call), deadline, budgetMs)
  const { targetId } = await bounded('Target.createTarget', { url: address })
  const { sessionId } = await bounded('Target.attachToTarget', {
    targetId,
    flatten: true,
  })
  let thrown
  while (Date.now() < deadline) {
    signal?.throwIfAborted()
    const { result, exceptionDetails } = await bounded(
      'Runtime.evaluate',
      { expression: sheetState, returnByValue: true },
      sessionId,
    )
    // The page throws while it navigates; a later poll reads the sheet.
    thrown = exceptionDetails?.exception?.description ?? exceptionDetails?.text
    const measurements =
      exceptionDetails === undefined && sheetResult(JSON.parse(result.value))
    if (measurements) {
      return measurements
    }
    await sleep(250, undefined, { signal })
  }
  const reason = thrown ? `; the page last threw: ${thrown}` : ''
  throw new Error(`The sheet did not finish within ${budgetMs} ms${reason}`)
}

/**
 * Run the sheet in a headless browser, which needs no tab in the foreground. The browser runs in
 * real time: under a virtual time budget timers pass without rendered frames, so layouts that
 * settle in an animation frame were measured in a different state on every run.
 */
export async function runSheet(browser, address, budgetMs, signal) {
  const profile = await mkdtemp(join(tmpdir(), 'cockpit-review-'))
  const chrome = spawn(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const exited = new Promise((resolve) => chrome.once('exit', resolve))
  try {
    const send = await connect(await debuggerAddress(chrome))
    return await readSheet(send, address, budgetMs, signal)
  } finally {
    chrome.kill()
    await exited
    await rm(profile, { recursive: true, force: true, maxRetries: 5 })
  }
}
