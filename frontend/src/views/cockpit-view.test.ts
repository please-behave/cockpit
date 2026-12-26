import { html, type PropertyValues } from 'lit'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiError, repositoryOverview } from '../api/client'
import { KeyedRead } from '../keyed-read'
import { CockpitView, type RefreshState } from './cockpit-view'

class ProbeView extends CockpitView<number> {
  protected override readonly refreshable = true

  protected override async read(signal: AbortSignal) {
    const { repositories } = await repositoryOverview(signal)
    return repositories.length
  }

  protected override heading() {
    return 'Probe'
  }

  protected override content(count?: number) {
    return html`<p id="count">${count}</p>`
  }
}

customElements.define('pb-probe-view', ProbeView)

/** A page with one block that loads apart from it. */
class BlockView extends ProbeView {
  readonly block = new KeyedRead<number>(this)
  readonly signals: AbortSignal[] = []
  answers: (() => Promise<number>)[] = []

  protected override willUpdate(changed: PropertyValues<this>) {
    super.willUpdate(changed)
    this.block.follow('key', (signal) => {
      this.signals.push(signal)
      return this.answers.shift()?.() ?? Promise.reject(new Error('no answer'))
    })
  }

  protected override content() {
    const { state } = this.block
    return html`<p id="count">0</p>
      <p id="block">${state.kind === 'loaded' ? state.value : state.kind}</p>`
  }
}

customElements.define('pb-block-view', BlockView)

const overview = JSON.stringify({
  heartbeat: { completed_at: null, stale: true },
  repositories: [],
})
const answer = () => new Response(overview, { status: 200 })
const fetched = vi.fn<typeof fetch>(async () => answer())
const minutes = (count: number) => count * 60_000

let visibility: 'visible' | 'hidden'

function setVisibility(state: 'visible' | 'hidden') {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

const bypasses = () =>
  fetched.mock.calls.map(
    ([, init]) =>
      new Headers(init?.headers).get('Cache-Control') === 'no-cache',
  )

/** Waiting with faked timers moves them forward, so the tests keep a second of distance to an interval. */
async function mount() {
  const view = new ProbeView()
  document.body.append(view)
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#count')!.textContent).toBe('0'),
  )
  return view
}

beforeEach(() => {
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
    () => visibility,
  )
  fetched.mockClear()
  fetched.mockImplementation(async () => answer())
  vi.stubGlobal('fetch', fetched)
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
})

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

// @verifies REQ-0020.
test('reads again every 5\u00a0minutes by default and stops when it is removed', async () => {
  const view = await mount()
  await vi.advanceTimersByTimeAsync(minutes(5) - 1000)
  expect(fetched).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1000)
  expect(fetched).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(minutes(5))
  expect(fetched).toHaveBeenCalledTimes(3)

  view.remove()
  await vi.advanceTimersByTimeAsync(minutes(60))
  setVisibility('hidden')
  setVisibility('visible')
  expect(fetched).toHaveBeenCalledTimes(3)
})

// @verifies REQ-0020.
test('reads at the stored interval', async () => {
  localStorage.setItem('cockpit-refresh-interval', '10000')
  await mount()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(fetched).toHaveBeenCalledTimes(2)
})

// @verifies REQ-0020.
test.each(['1000', 'often'])(
  'reads every 5\u00a0minutes with the stored value %s',
  async (value) => {
    localStorage.setItem('cockpit-refresh-interval', value)
    await mount()
    await vi.advanceTimersByTimeAsync(minutes(5) - 1000)
    expect(fetched).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetched).toHaveBeenCalledTimes(2)
  },
)

// @verifies REQ-0020.
test('keeps the default and a choice of this view when storage fails', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('denied')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('denied')
  })
  const view = await mount()
  await vi.advanceTimersByTimeAsync(minutes(5))
  expect(fetched).toHaveBeenCalledTimes(2)

  view.setRefreshInterval(10_000)
  await vi.advanceTimersByTimeAsync(10_000)
  expect(fetched).toHaveBeenCalledTimes(3)
})

// @verifies REQ-0020.
test('makes no read while hidden and reads once when it returns after longer than the interval', async () => {
  await mount()
  setVisibility('hidden')
  await vi.advanceTimersByTimeAsync(minutes(17))
  expect(fetched).toHaveBeenCalledTimes(1)

  setVisibility('visible')
  expect(fetched).toHaveBeenCalledTimes(2)
  // The interval starts again with that read.
  await vi.advanceTimersByTimeAsync(minutes(5) - 1000)
  expect(fetched).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1000)
  expect(fetched).toHaveBeenCalledTimes(3)

  setVisibility('hidden')
  await vi.advanceTimersByTimeAsync(minutes(4))
  setVisibility('visible')
  expect(fetched).toHaveBeenCalledTimes(3)
})

// @verifies REQ-0020.
test('reads on request only with Off, also when the tab returns', async () => {
  localStorage.setItem('cockpit-refresh-interval', '0')
  const view = await mount()
  await vi.advanceTimersByTimeAsync(minutes(60))
  setVisibility('hidden')
  await vi.advanceTimersByTimeAsync(minutes(60))
  setVisibility('visible')
  expect(fetched).toHaveBeenCalledTimes(1)

  view.refresh()
  expect(fetched).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(minutes(60))
  expect(fetched).toHaveBeenCalledTimes(2)
})

// @verifies REQ-0020.
test('starts no automatic read while a read is running', async () => {
  await mount()
  let complete!: (response: Response) => void
  fetched.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  )
  await vi.advanceTimersByTimeAsync(minutes(5))
  await vi.advanceTimersByTimeAsync(minutes(10))
  expect(fetched).toHaveBeenCalledTimes(2)

  complete(answer())
  await vi.waitFor(async () => {
    await vi.advanceTimersByTimeAsync(minutes(5))
    expect(fetched).toHaveBeenCalledTimes(3)
  })
})

// @verifies REQ-0020, REQ-0066.
test('bypasses the server cache for the button only, which restarts the interval', async () => {
  const view = await mount()
  await vi.advanceTimersByTimeAsync(minutes(5))
  await vi.advanceTimersByTimeAsync(minutes(3))
  view.refresh()
  await vi.advanceTimersByTimeAsync(minutes(5) - 1000)
  expect(bypasses()).toEqual([false, false, true])
  await vi.advanceTimersByTimeAsync(1000)
  expect(bypasses()).toEqual([false, false, true, false])
})

// @verifies REQ-0020.
test('announces when the running interval started, anew after every read', async () => {
  const starts: (number | undefined)[] = []
  const record = (event: Event) =>
    starts.push((event as CustomEvent<RefreshState>).detail.cycleStart)
  document.addEventListener('refresh-state', record)
  const view = await mount()
  const first = starts.at(-1)!
  await vi.advanceTimersByTimeAsync(minutes(5))
  await vi.waitFor(() => expect(starts.at(-1)).toBeGreaterThan(first))
  const second = starts.at(-1)!
  await vi.advanceTimersByTimeAsync(2000)
  view.refresh()
  await vi.waitFor(() => expect(starts.at(-1)).toBeGreaterThan(second))
  view.setRefreshInterval(0)
  await vi.waitFor(() => expect(starts.at(-1)).toBeUndefined())
  document.removeEventListener('refresh-state', record)
})

const outage = () =>
  new Response('{"code":"ledger_unavailable"}', { status: 503 })

const errorText = (view: ProbeView) =>
  view.shadowRoot!.querySelector('pb-error-state')?.shadowRoot?.textContent

async function mountDuringOutage(view = new ProbeView()) {
  fetched.mockImplementation(async () => outage())
  document.body.append(view)
  await vi.waitFor(() =>
    expect(errorText(view)).toContain('cannot be reached at the moment'),
  )
  return view
}

test('says for every rejected query that the ledger does not accept the address', async () => {
  fetched.mockImplementation(async () =>
    Response.json({ code: 'invalid_query' }, { status: 400 }),
  )
  const view = new ProbeView()
  document.body.append(view)
  await vi.waitFor(() =>
    expect(errorText(view)).toContain(
      'The address asks for something the ledger does not accept.',
    ),
  )
  expect(errorText(view)).toContain('Address not accepted')
  expect(errorText(view)).not.toContain('cursor')
})

// @verifies REQ-0003, REQ-0090.
test('shows the data of a view that opened during an outage once the ledger is back', async () => {
  const view = await mountDuringOutage()
  expect(errorText(view)).toContain('This page tries again by itself.')
  view
    .shadowRoot!.querySelector('pb-error-state')!
    .shadowRoot!.querySelector('button')!
    .focus()

  await vi.advanceTimersByTimeAsync(minutes(5))
  expect(fetched).toHaveBeenCalledTimes(2)
  expect(errorText(view)).toContain('cannot be reached at the moment')

  fetched.mockImplementation(async () => answer())
  setVisibility('hidden')
  await vi.advanceTimersByTimeAsync(minutes(6))
  expect(fetched).toHaveBeenCalledTimes(2)
  setVisibility('visible')
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#count')!.textContent).toBe('0'),
  )
  expect(errorText(view)).toBeUndefined()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.activeElement?.localName).toBe('h1'),
  )
})

// @verifies REQ-0003, REQ-0090.
test('reads nothing after an outage with the interval Off until the viewer retries', async () => {
  localStorage.setItem('cockpit-refresh-interval', '0')
  const view = await mountDuringOutage()
  expect(errorText(view)).not.toContain('tries again by itself')
  fetched.mockImplementation(async () => answer())
  await vi.advanceTimersByTimeAsync(minutes(60))
  setVisibility('hidden')
  await vi.advanceTimersByTimeAsync(minutes(60))
  setVisibility('visible')
  expect(fetched).toHaveBeenCalledTimes(1)

  view
    .shadowRoot!.querySelector('pb-error-state')!
    .shadowRoot!.querySelector('button')!
    .click()
  await vi.waitFor(() =>
    expect(view.shadowRoot!.querySelector('#count')!.textContent).toBe('0'),
  )
})

/** A page of finished evidence, which has no refresh control. */
class FinishedView extends BlockView {
  protected override readonly refreshable = false as true
}

customElements.define('pb-finished-view', FinishedView)

// @verifies REQ-0090.
test('reads on a page without refresh only what an outage kept from it', async () => {
  const view = new FinishedView()
  view.answers = [
    () => Promise.reject(new ApiError('ledger_unavailable')),
    async () => 1,
  ]
  document.body.append(view)
  const block = () => view.shadowRoot!.querySelector('#block')?.textContent
  await vi.waitFor(() => expect(block()).toBe('failed'))
  await vi.advanceTimersByTimeAsync(minutes(5))
  await vi.waitFor(() => expect(block()).toBe('1'))
  await vi.advanceTimersByTimeAsync(minutes(60))
  expect(view.signals).toHaveLength(2)
  expect(fetched).toHaveBeenCalledTimes(1)
})

/** A page that leaves out a part it could not read. */
class PartialView extends FinishedView {
  protected override read(signal: AbortSignal) {
    return super.read(signal).catch(() => -1)
  }
}

customElements.define('pb-partial-view', PartialView)

// @verifies REQ-0090.
test('reads a page again that an outage left incomplete', async () => {
  fetched.mockImplementation(async () => outage())
  const view = new PartialView()
  view.answers = [async () => 1, async () => 2]
  document.body.append(view)
  await vi.waitFor(() => expect(view.signals).toHaveLength(1))
  await vi.advanceTimersByTimeAsync(0)
  fetched.mockImplementation(async () => answer())
  await vi.advanceTimersByTimeAsync(minutes(15))
  expect(fetched).toHaveBeenCalledTimes(2)
})

async function mountBlock(answers: BlockView['answers']) {
  const view = new BlockView()
  view.answers = answers
  document.body.append(view)
  const text = () => view.shadowRoot!.textContent
  const block = () => view.shadowRoot!.querySelector('#block')?.textContent
  await vi.waitFor(() => expect(block()).toBe('1'))
  return { view, block, text }
}

// @verifies REQ-0020.
test('reads a block again with the page and keeps its data until the new one arrives', async () => {
  let arrive: (value: number) => void = () => undefined
  const { view, block } = await mountBlock([
    async () => 1,
    () =>
      new Promise((resolve) => {
        arrive = resolve
      }),
    async () => 3,
  ])
  await vi.advanceTimersByTimeAsync(minutes(5))
  await vi.waitFor(() => expect(view.signals).toHaveLength(2))
  expect(block()).toBe('1')
  arrive(2)
  await vi.waitFor(() => expect(block()).toBe('2'))
  view.refresh()
  await vi.waitFor(() => expect(block()).toBe('3'))
})

// @verifies REQ-0020.
test('keeps the data of a block whose refresh fails and says so', async () => {
  const { view, block, text } = await mountBlock([
    async () => 1,
    () => Promise.reject(new Error('failed')),
    async () => 2,
  ])
  view.refresh()
  await vi.waitFor(() => expect(text()).toContain('could not be refreshed'))
  expect(block()).toBe('1')
  view.refresh()
  await vi.waitFor(() => expect(block()).toBe('2'))
  expect(text()).not.toContain('could not be refreshed')
})
