import { html, type PropertyValues } from 'lit'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { repositoryOverview } from '../api/client'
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
