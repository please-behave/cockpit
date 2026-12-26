import { expect, test, vi } from 'vitest'
import { routeFor, routePatterns } from '../../frontend/src/views/router'
import {
  fixtureTargets,
  repositoryPage,
  respond,
  reviewTargets,
} from './fixtures.mjs'
import { viewManifest } from './review-cases.mjs'
import {
  inventory,
  omittedVolumeEntries,
  volumeSampleSize,
} from './review-inventory.mjs'
import { monitor, trackReads } from './review-diagnostics.mjs'
import {
  measureFrame,
  publishMeasurements,
  runMeasurements,
  selectCases,
  selection,
  settledMeasurement,
  showConsole,
  withMeasurementFrame,
} from './review.mjs'
import { sheetResult } from './review-json.mjs'
import { differences, sheetAddress } from './review-run.mjs'
import {
  failures,
  fullyVisible,
  measure,
  queryDeep,
  spansLines,
} from './review-metrics.mjs'

const rect = (top: number, bottom: number, width = 100) =>
  new DOMRect(0, top, width, bottom - top)

test('the navigation review uses a populated evidence list with Evidence current', () => {
  const route = routeFor(reviewTargets.navigation)
  expect(route.view).toBe('deployments')
  const deployments = respond(fixtureTargets.deployments)
  expect(deployments?.status).toBe(200)
  expect(deployments?.body).toEqual(
    expect.arrayContaining([expect.any(Object)]),
  )
  expect(viewManifest).toContainEqual(
    expect.objectContaining({
      path: reviewTargets.navigation,
      selector: 'nav pb-nav-tab',
    }),
  )
})

const monitoringOnlyTargets = [
  reviewTargets.repositoryUnpoliced,
  reviewTargets.repositoryYoungHistory,
  reviewTargets.repositoryUnclassified,
  reviewTargets.repositoryLenient,
  reviewTargets.repositoryException,
  reviewTargets.repositoryIgnored,
  reviewTargets.repositoryIgnoredToFix,
  reviewTargets.repositoryIgnoredInOrder,
  reviewTargets.repositoryWaived,
  reviewTargets.repositoryWaiverExpired,
  reviewTargets.repositoryUnverified,
  reviewTargets.repositoryWaiverSoon,
  reviewTargets.repositoryStageSoon,
  reviewTargets.repositoryStageLater,
  reviewTargets.repositoryPolicyMet,
  reviewTargets.repositoryPending,
  reviewTargets.repositoryNeverIntegrated,
  reviewTargets.repositoryArchived,
  reviewTargets.repositoryDeleted,
  reviewTargets.repositoryUnknown,
  reviewTargets.repositoryUnpolicedAdministered,
  reviewTargets.repositorySomeSections,
  reviewTargets.repositoryHistoryPaged,
]

function servesPattern(
  pattern: string | RegExp,
  path: string,
  selector: string,
) {
  const pathname = path.split('?')[0] ?? ''
  return (
    (typeof pattern === 'string'
      ? pathname === pattern
      : pattern.test(pathname)) &&
    selector !== 'pb-error-state' &&
    routeFor(path).view !== 'not-found'
  )
}

/** The release page at /releases/<organization>/<name>/<tag> reads its release by repository and version. */
function releaseRead(path: string) {
  const route = routeFor(path)
  if (route.view !== 'release') {
    return
  }
  const repository = `${route.host ?? 'github.com'}/${route.organization}/${route.name}`
  return `/v1/releases/detail?${new URLSearchParams({ repository, version: route.version })}`
}

test('the manifest covers every router pattern with a working fixture address', () => {
  const routes: string[] = viewManifest.map(
    ({ path }: { path: string }) => path,
  )
  expect(new Set(routes).size).toBe(routes.length)
  for (const [name, pattern] of Object.entries(routePatterns)) {
    expect(
      viewManifest.some(
        ({ path, selector }: { path: string; selector: string }) =>
          servesPattern(pattern, path, selector),
      ),
      name,
    ).toBe(true)
  }
  expect(
    viewManifest.some(
      ({ path, root }: { path: string; root: string }) =>
        root === 'pb-not-found' && routeFor(path).view === 'not-found',
    ),
  ).toBe(true)
  const entries: { path: string; selector: string }[] = viewManifest
  const answerFor = (selector: string, error: number) =>
    selector === 'pb-error-state' ? error : 200
  const withView = (views: string[]) =>
    entries.filter(({ path }) => views.includes(routeFor(path).view))
  for (const { path, selector } of withView(['repositories'])) {
    const { searchParams } = new URL(path, 'http://preview.invalid')
    // The view translates its assignment filter into the ledger's parameters.
    searchParams.delete('assignment')
    searchParams.delete('outcome')
    expect(
      respond(`/v1/repositories/overview?${searchParams}`)?.status,
      path,
    ).toBe(answerFor(selector, 503))
  }
  for (const { path, selector } of withView([
    'detail',
    'release',
    'rule',
    'rule-set',
  ])) {
    // The rule page answers an identifier the ledger does not know with a verdict.
    const unregistered = `/v1${path}` === reviewTargets.ruleMissing
    // The run page at /runs/<id> reads the attestation of that identifier.
    const route = routeFor(path)
    // The filters of the Rule Set page are not part of what it reads.
    const read =
      route.view === 'rule-set'
        ? `/v1/rule-sets/detail?${route.search}`
        : (releaseRead(path) ??
          `/v1${path.replace(/^\/runs\//u, '/attestations/')}`)
    expect(respond(read)?.status, path).toBe(
      unregistered ? 404 : answerFor(selector, 404),
    )
  }
  const listed = (
    respond('/v1/repositories/overview?include_archived=true')!.body as {
      repositories: { repository: string }[]
    }
  ).repositories.map(({ repository }) => repository)
  const repositoryViews = entries.flatMap(({ path }) => {
    const route = routeFor(path)
    if (route.view !== 'repository') {
      return []
    }
    const named = `/${route.organization}/${route.name}`
    const repository =
      route.host === undefined
        ? listed.find((candidate) => candidate.endsWith(named))
        : `${route.host}${named}`
    return [{ path, repository: repository ?? named }]
  })
  for (const { path, repository } of repositoryViews) {
    const query = new URLSearchParams({ repository })
    const releases = respond(`/v1/releases?${query}`)
    const deployments = respond(`/v1/deployments?${query}`)
    expect(releases?.status, path).toBe(200)
    expect(deployments?.status, path).toBe(200)
    const primary = path === repositoryPage(reviewTargets.repository)
    expect(primary ? releases?.body : undefined, path).not.toEqual([])
    expect(primary ? deployments?.body : undefined, path).not.toEqual([])
    const monitoringOnly = monitoringOnlyTargets
      .map(repositoryPage)
      .includes(path)
    expect(
      monitoringOnly ? undefined : respond(`/v1/attestations?${query}`)?.body,
      path,
    ).not.toEqual([])
  }
})

test('inventories two forms of the same classification and finds a repeated popup by hovering', async () => {
  const fixture = document.createElement('div')
  fixture.innerHTML = `
    <pb-badge tone="check" style="border-radius: 3px; font-weight: 600">check</pb-badge>
    <pb-badge tone="check" style="border-radius: 12px; font-weight: 600">check</pb-badge>
    <pb-tooltip external-trigger><button>Same label</button></pb-tooltip>`
  document.body.append(fixture)
  const tooltip = fixture.querySelector('pb-tooltip')!
  const shadow = tooltip.attachShadow({ mode: 'open' })
  shadow.innerHTML =
    '<div><slot></slot><span popover="manual" aria-hidden="true" hidden>Same label</span></div>'
  const popup = shadow.querySelector<HTMLElement>('[popover]')!
  const focus = vi.spyOn(tooltip.querySelector('button')!, 'focus')
  const hover = vi.fn(() => {
    window.setTimeout(() => {
      popup.hidden = false
    }, 100)
  })
  shadow.firstElementChild!.addEventListener('pointerenter', hover)
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    rect(0, 25),
  ] as unknown as DOMRectList)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  try {
    const { groups, probed } = await inventory(document)
    expect(probed).toBe(1)
    expect(focus).toHaveBeenCalledOnce()
    expect(hover).toHaveBeenCalledOnce()
    expect(
      groups
        .filter((group) => group.category === 'Classifications')
        .map((group) => group.name),
    ).toEqual([
      expect.stringContaining('check · radius 3px'),
      expect.stringContaining('check · radius 12px'),
    ])
    expect(groups).toContainEqual({
      category: 'Repeated popups',
      name: 'Cockpit popup',
      example: 'Same label',
      count: 1,
    })
  } finally {
    vi.restoreAllMocks()
    fixture.remove()
  }
})

test('counts only entries that fit completely between the viewport edges', () => {
  expect(fullyVisible(rect(0, 900), 0, 900)).toBe(true)
  expect(fullyVisible(rect(890, 910), 0, 900)).toBe(false)
  expect(fullyVisible(rect(-5, 11), 0, 900)).toBe(false)
  expect(fullyVisible(rect(0, 0), 0, 900)).toBe(false)
  expect(fullyVisible(rect(21, 100.001), 20, 100)).toBe(true)
})

test('inventories repository links with and without an organization prefix', async () => {
  const fixture = document.createElement('div')
  fixture.innerHTML = `
    <span class="repository-reference"><span class="repository-prefix">acme/</span><a href="/repositories/acme/one" style="border-radius: 3px">one</a></span>
    <span class="repository-reference"><a href="/repositories/acme/two" style="border-radius: 12px">two</a></span>`
  document.body.append(fixture)
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    rect(0, 25),
  ] as unknown as DOMRectList)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  try {
    const { groups } = await inventory(document)
    expect(
      groups
        .filter((group) => group.category === 'Object references')
        .map((group) => group.example),
    ).toEqual(['acme/one', 'two'])
  } finally {
    vi.restoreAllMocks()
    fixture.remove()
  }
})

test('distinguishes a second line from mixed font sizes and zero-width fragments', () => {
  expect(spansLines([rect(3, 15), rect(1, 17), rect(20, 30, 0)])).toBe(false)
  expect(spansLines([rect(3, 15), rect(16, 26)])).toBe(true)
  expect(spansLines([])).toBe(false)
})

test('measures nested scroll overflow through shadow roots and accounts for vertical clipping', () => {
  const page = document.implementation.createHTMLDocument()
  const root = page.createElement('div')
  const shadow = root.attachShadow({ mode: 'open' })
  const scroll = page.createElement('div')
  const first = page.createElement('div')
  const second = page.createElement('div')
  page.body.append(root)
  shadow.append(scroll)
  scroll.append(first, second)
  first.textContent = 'Wrapped text'
  second.textContent = 'Clipped text'
  const truncated = page.createElement('div')
  shadow.append(truncated)
  Object.defineProperties(truncated, {
    clientWidth: { value: 20 },
    scrollWidth: { value: 1000 },
  })
  Object.defineProperties(page.documentElement, {
    clientHeight: { value: 900 },
    clientWidth: { value: 320 },
    scrollWidth: { value: 324 },
    scrollHeight: { value: 2310 },
  })
  Object.defineProperties(scroll, {
    clientTop: { value: 2 },
    clientHeight: { value: 50 },
    clientWidth: { value: 320 },
    scrollWidth: { value: 610 },
  })
  Object.defineProperty(page, 'defaultView', { value: window })
  vi.spyOn(scroll, 'getBoundingClientRect').mockReturnValue(rect(20, 75))
  vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(rect(22, 63))
  vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(rect(63, 90))
  const overflowXOf = (element: Element) => {
    if (element === scroll) {
      return 'auto'
    }
    return element === truncated ? 'hidden' : 'visible'
  }
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (element) =>
      ({
        display: 'block',
        visibility: 'visible',
        position: 'static',
        overflowY: element === scroll ? 'auto' : 'visible',
        overflowX: overflowXOf(element),
      }) as CSSStyleDeclaration,
  )
  const createRange = page.createRange.bind(page)
  vi.spyOn(page, 'createRange').mockImplementation(() => {
    const range = createRange()
    Object.defineProperty(range, 'getClientRects', {
      value: () =>
        range.startContainer === first.firstChild
          ? [rect(24, 39), rect(43, 58)]
          : [rect(64, 79)],
    })
    return range
  })

  try {
    const entries = queryDeep(root, 'div > div')
    expect(entries).toEqual([first, second])
    expect(measure(page, entries)).toEqual({
      visible: 1,
      header: 0,
      toolbar: 0,
      headline: null,
      height: 2310,
      wrapped: 1,
      pageOverflow: 4,
      regionScroll: 290,
      brokenValues: [],
      verdictGaps: 0,
      sharedRows: [],
      emptyBesideTiles: 0,
      tables: [],
    })
    scroll.remove()
    expect(measure(page, [])).toMatchObject({
      pageOverflow: 4,
      regionScroll: 0,
    })
  } finally {
    vi.restoreAllMocks()
  }
})

// Verifies REQ-0035.
test('updates progress as each frame settles and while the remaining frame runs', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  try {
    const remaining = Promise.withResolvers<boolean>()
    const update = vi.fn()
    const result = runMeasurements(
      [
        { title: 'Slow frame', run: () => remaining.promise },
        { title: 'Fast frame', run: async () => true },
      ],
      update,
    )
    expect(update).toHaveBeenLastCalledWith(
      0,
      2,
      ['Slow frame', 'Fast frame'],
      0,
    )
    await vi.advanceTimersByTimeAsync(1000)
    expect(update.mock.calls).toContainEqual([1, 2, ['Slow frame'], 0])
    expect(update).toHaveBeenLastCalledWith(1, 2, ['Slow frame'], 1)
    remaining.resolve(false)
    await expect(result).resolves.toBe(1)
    expect(update).toHaveBeenLastCalledWith(2, 2, [], 1)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

// Verifies REQ-0035.
test.each([true, false])(
  'releases the measurement frame after work (success %s)',
  async (success) => {
    const parent = document.createElement('div')
    const frame = document.createElement('iframe')
    const result = withMeasurementFrame(parent, frame, async () => {
      expect(frame.parentElement).toBe(parent)
      if (!success) {
        throw new Error('Measurement failed')
      }
      return 42
    })
    frame.dispatchEvent(new Event('load'))
    const outcome = await result.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    )
    expect(outcome).toEqual(
      success ? { value: 42 } : { error: new Error('Measurement failed') },
    )
    expect(parent.childElementCount).toBe(0)
  },
)

// Verifies REQ-0035.
test('volume inventory skips styles and controls in omitted rows and samples across the list', async () => {
  const fixture = document.createElement('div')
  document.body.append(fixture)
  const rows = Array.from({ length: 75 }, (_, index) => {
    const row = fixture.appendChild(document.createElement('div'))
    row.appendChild(document.createElement('button')).textContent =
      `Row ${index}`
    return row
  })
  fixture.prepend(document.createElement('button'))
  expect(omittedVolumeEntries(rows.slice(0, 3)).size).toBe(0)
  const omitted: Set<Element> = omittedVolumeEntries(rows)
  expect(omitted.size).toBe(rows.length - volumeSampleSize)
  expect(omitted.has(rows[0]!)).toBe(false)
  expect(omitted.has(rows.at(-1)!)).toBe(false)

  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    rect(0, 25),
  ] as unknown as DOMRectList)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const originalStyle = window.getComputedStyle.bind(window)
  const style = vi
    .spyOn(window, 'getComputedStyle')
    .mockImplementation(originalStyle)
  try {
    expect((await inventory(document, omitted)).probed).toBe(
      volumeSampleSize + 1,
    )
    for (const row of omitted) {
      expect(style).not.toHaveBeenCalledWith(row)
      expect(style).not.toHaveBeenCalledWith(row.firstElementChild)
    }
  } finally {
    vi.restoreAllMocks()
    fixture.remove()
  }
})

// Verifies REQ-0035.
test('only labels the deliberate fixture responses as expected', () => {
  const identity = '?source=github.com%2Fplease-behave%2Frules&path='
  const expected = [
    ['/v1/attestations?preview=error', 'Attestation list error'],
    [
      '/v1/releases/latest?limit=100&preview=error',
      'Tab counts and Go to index, not shown on failure',
    ],
    [
      '/v1/deployments?limit=100&preview=error',
      'Tab counts, not shown on failure',
    ],
    ['/v1/rules?limit=100&preview=error', 'Go to index, not shown on failure'],
    [`/v1/rules/detail${identity}checks%2Fmissing&id=missing`, 'Missing rule'],
    [
      `/v1/rule-sets/detail${identity}sets%2Fmissing&id=unregistered-set`,
      'Unregistered Rule Set',
    ],
  ] as const
  for (const [url, reason] of expected) {
    expect(respond(url)?.expectedError).toBe(reason)
  }
  expect(
    respond(`/v1/rules/detail${identity}checks%2Ftypo&id=missing`)
      ?.expectedError,
  ).toBeUndefined()
  expect(respond('/v1/releases?preview=error')?.expectedError).toBeUndefined()
})

// Verifies REQ-0035.
test('distinguishes a marked HTTP failure from other console messages', async () => {
  const view = new EventTarget()
  const summary = document.createElement('p')
  const messages = document.createElement('ul')
  const record = showConsole(summary, messages)
  const report = vi.fn((message, expected) =>
    record('Fixture', { message, expected }),
  )
  const warn = vi.fn()
  const origin = 'http://preview.test'
  const expectedHeaders = new Headers({
    'X-Preview-Expected-Error': 'Missing rule',
  })
  const fetch = vi
    .fn()
    .mockResolvedValueOnce({
      ok: false,
      status: 404,
      url: `${origin}/v1/rules/detail`,
      headers: expectedHeaders,
    })
    .mockResolvedValueOnce({
      ok: false,
      status: 404,
      url: `${origin}/v1/unknown`,
      headers: new Headers(),
    })
    .mockResolvedValueOnce({
      ok: false,
      status: 404,
      url: 'http://elsewhere.test/object',
      headers: expectedHeaders,
    })
  const fixture = Object.assign(view, {
    fetch,
    location: { origin },
    console: { warn },
  })
  monitor(fixture, report)

  await fixture.fetch('/v1/rules/detail')
  await fixture.fetch('/v1/unknown')
  await fixture.fetch('http://elsewhere.test/object')
  fixture.console.warn('Unexpected warning')
  fixture.dispatchEvent(
    new ErrorEvent('error', { message: 'Unexpected runtime error' }),
  )
  expect(warn).toHaveBeenCalledWith('Unexpected warning')
  expect(report.mock.calls).toEqual([
    ['HTTP 404 /v1/rules/detail', 'Missing rule'],
    ['HTTP 404 /v1/unknown', undefined],
    ['HTTP 404 /object', undefined],
    ['warn Unexpected warning'],
    ['Unexpected runtime error'],
  ])
  expect(summary.textContent).toBe(
    'Unexpected console messages (4) · Expected fixture errors (1)',
  )
  expect(messages.firstElementChild?.textContent).toContain(
    'Expected fixture error (Missing rule)',
  )
  expect(messages.lastElementChild?.textContent).toContain(
    'Unexpected runtime error',
  )
})

// Verifies REQ-0035.
test('measures column widths, columns below their minimum and the tallest row of a data table in its shadow root', () => {
  const page = document.implementation.createHTMLDocument()
  const host = page.createElement('pb-data-table')
  page.body.append(host)
  host.attachShadow({ mode: 'open' }).innerHTML =
    '<table><caption> Rules </caption><thead><tr><th data-minimum="96">A</th><th data-minimum="96">B</th></tr></thead><tbody><tr id="a"><td>1</td></tr><tr id="b"><td>2</td></tr></tbody></table>'
  const shadow = host.shadowRoot!
  const sizes: Record<string, DOMRect> = {
    A: rect(0, 10, 120.456),
    B: rect(0, 10, 80),
    a: rect(0, 31.5),
    b: rect(0, 48.333),
  }
  for (const element of shadow.querySelectorAll('th, tr')) {
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(
      sizes[element.id || element.textContent!]!,
    )
  }
  Object.defineProperty(page, 'defaultView', { value: window })
  expect(measure(page, []).tables).toEqual([
    {
      label: 'Rules',
      columns: [120.46, 80],
      belowMinimum: 1,
      textOutsideCell: 0,
      maxRowHeight: 48.33,
      rows: { overflowing: 0, pushedDown: 0 },
      dividers: { count: 0, unreachable: 0 },
    },
  ])
})

// Verifies REQ-0035.
test('measures where a cell starts from its rendered content, also inside a shadow host', () => {
  const page = document.implementation.createHTMLDocument()
  Object.defineProperty(page, 'defaultView', { value: window })
  const host = page.createElement('pb-data-table')
  page.body.append(host)
  host.attachShadow({ mode: 'open' }).innerHTML =
    '<table><caption>Runs</caption><tbody><tr><td id="time"><pb-time></pb-time></td><td id="plain">None</td></tr></tbody></table>'
  const shadow = host.shadowRoot!
  const row = shadow.querySelector('tr')!
  const timeCell = shadow.getElementById('time')!
  const plain = shadow.getElementById('plain')!
  const time = timeCell.querySelector('pb-time')!
  time.attachShadow({ mode: 'open' }).innerHTML = '<a>23 Nov 2026, 13:00:00</a>'
  const inner = time.shadowRoot!
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(rect(0, 57))
  vi.spyOn(timeCell, 'getBoundingClientRect').mockReturnValue(rect(0, 57))
  vi.spyOn(plain, 'getBoundingClientRect').mockReturnValue(rect(0, 57))
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    () =>
      ({
        lineHeight: '19.6px',
        fontSize: '14px',
        paddingTop: '6px',
        overflowX: 'visible',
        overflowY: 'visible',
        display: 'block',
        visibility: 'visible',
      }) as CSSStyleDeclaration,
  )
  const createRange = page.createRange.bind(page)
  vi.spyOn(page, 'createRange').mockImplementation(() => {
    const range = createRange()
    Object.defineProperty(range, 'getClientRects', {
      value: () => {
        if (range.startContainer === inner) {
          return [rect(7, 24), rect(31, 48)]
        }
        // The line box of the inline host sits at the baseline of the link's last line.
        return range.startContainer === timeCell
          ? [rect(31, 48)]
          : [rect(7, 24)]
      },
    })
    return range
  })
  try {
    expect(measure(page, []).tables[0]!.rows).toEqual({
      overflowing: 0,
      pushedDown: 0,
    })
  } finally {
    vi.restoreAllMocks()
  }
})

// Verifies REQ-0035.
test('counts cells whose visible text reaches past their edge, but not text that the cell or an element inside clips', () => {
  const page = document.implementation.createHTMLDocument()
  Object.defineProperty(page, 'defaultView', { value: window })
  const host = page.createElement('pb-data-table')
  page.body.append(host)
  host.attachShadow({ mode: 'open' }).innerHTML =
    '<table><caption>Exemptions</caption><tbody><tr><td id="wide">github.com/acme/widget</td><td id="cut"><span>a long value cut with an ellipsis</span></td><td id="own">a value the cell cuts itself</td></tr></tbody></table>'
  const shadow = host.shadowRoot!
  const wide = shadow.getElementById('wide')!
  const cut = shadow.getElementById('cut')!
  const clipping = cut.querySelector('span')!
  const own = shadow.getElementById('own')!
  vi.spyOn(own, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(200, 0, 100, 20),
  )
  vi.spyOn(wide, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 100, 20),
  )
  vi.spyOn(cut, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(100, 0, 100, 20),
  )
  vi.spyOn(clipping, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(108, 0, 84, 20),
  )
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (element) =>
      ({
        overflowX: [clipping, own].includes(element as HTMLElement)
          ? 'hidden'
          : 'visible',
        overflowY: 'visible',
        display: 'block',
        visibility: 'visible',
      }) as CSSStyleDeclaration,
  )
  const createRange = page.createRange.bind(page)
  vi.spyOn(page, 'createRange').mockImplementation(() => {
    const range = createRange()
    Object.defineProperty(range, 'getClientRects', {
      value: () =>
        ({
          [String(wide.firstChild?.textContent)]: [new DOMRect(8, 0, 140, 20)],
          [String(own.firstChild?.textContent)]: [new DOMRect(208, 0, 300, 20)],
        })[String(range.startContainer.textContent)] ?? [
          new DOMRect(108, 0, 260, 20),
        ],
    })
    return range
  })
  try {
    const [table] = measure(page, []).tables
    expect(table).toMatchObject({ label: 'Exemptions', textOutsideCell: 1 })
    expect(
      failures([
        { view: 'Statement', width: 320, theme: 'light', tables: [table] },
      ]).map(({ reason }) => reason),
    ).toContain(
      '1 cells with text reaching past their edge in table Exemptions',
    )
  } finally {
    vi.restoreAllMocks()
  }
})

// Verifies REQ-0035.
test('reports dividers that answer a pointer on only one side of their line', () => {
  const page = document.implementation.createHTMLDocument()
  const host = page.createElement('pb-data-table')
  page.body.append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  shadow.innerHTML =
    '<table><thead><tr><th>A<pb-column-divider></pb-column-divider></th><th>B<pb-column-divider></pb-column-divider></th></tr></thead></table>'
  const [clipped, whole] = [
    ...shadow.querySelectorAll<HTMLElement>('pb-column-divider'),
  ]
  vi.spyOn(clipped!, 'getBoundingClientRect').mockReturnValue(rect(0, 100, 10))
  vi.spyOn(whole!, 'getBoundingClientRect').mockReturnValue(rect(200, 300, 10))
  const neighbour = page.createElement('td')
  Object.defineProperty(shadow, 'elementFromPoint', {
    value: (x: number, y: number) => {
      if (y > 100) {
        return whole
      }
      return x > 5 ? neighbour : clipped
    },
  })
  Object.defineProperty(page, 'defaultView', { value: window })
  expect(measure(page, []).tables[0]?.dividers).toEqual({
    count: 2,
    unreachable: 1,
  })
})

// Verifies REQ-0035.
test('reports a number, a date, a date in full, a versioned name and digits that a line break splits', () => {
  const page = document.implementation.createHTMLDocument()
  const paragraph = page.createElement('p')
  paragraph.textContent =
    'Ready: 7 ready, until 2027-01-01 and Safety check · 1.2 and 9\u00a0not\u00a0ready, since 20\u00a0November\u00a02026 and 12,345 runs on test-002 and v2 hosts'
  const closed = page.createElement('p')
  closed.textContent = 'in a closed disclosure: 7 hidden'
  closed.checkVisibility = () => false
  page.body.append(paragraph, closed)
  Object.defineProperty(page, 'defaultView', { value: window })
  const rects = (...tops: number[]) =>
    tops.map((top) => ({ top, height: 20 }) as DOMRect)
  const split = new Set([
    '7 ready',
    '2027-01-01',
    'check · 1.2',
    '20\u00a0November\u00a02026',
    '12,345',
    '7 hidden',
    '002 and',
    '2 hosts',
  ])
  const original = Range.prototype.getClientRects
  Range.prototype.getClientRects = function (this: Range) {
    return (split.has(this.toString())
      ? rects(10, 30)
      : rects(10)) as unknown as DOMRectList
  }
  try {
    expect(measure(page, []).brokenValues).toEqual([
      '7 ready',
      '2027-01-01',
      '20\u00a0November\u00a02026',
      'check · 1.2',
      '12,345',
    ])
  } finally {
    Range.prototype.getClientRects = original
  }
})

// Verifies REQ-0035.
test('publishes the measurements as JSON and flips the ready marker', () => {
  const report = showConsole(
    document.createElement('p'),
    document.createElement('ul'),
  )
  report('Frame', { message: 'boom', expected: undefined })
  report('Frame', { message: 'HTTP 404', expected: 'fixture' })
  const jobs = [
    { result: { view: 'Home', width: 320, theme: 'light', visible: 3 } },
    { result: { view: 'Home', width: 320, theme: 'dark', error: 'late' } },
  ]
  expect(document.documentElement.dataset.reviewReady).toBeUndefined()
  publishMeasurements(document, jobs, 1, report.counts())
  expect(document.documentElement.dataset.reviewReady).toBe('true')
  const script = document.querySelector('#measurements-json')!
  expect(JSON.parse(script.textContent!)).toEqual({
    total: 2,
    failed: 1,
    console: { unexpected: 1, expected: 1 },
    failures: [
      { view: 'Home', width: 320, theme: 'dark', reason: 'frame failed: late' },
    ],
    measurements: jobs.map((job) => job.result),
  })
  script.remove()
  delete document.documentElement.dataset.reviewReady
})

// Verifies REQ-0035.
test('measures the empty area beside and inside the tiles of a shared row', () => {
  const tile = (heading: string, box: DOMRect, contentEnd: number) => {
    const host = document.createElement('pb-widget')
    Object.assign(host, { heading })
    host.attachShadow({ mode: 'open' }).innerHTML =
      '<section style="padding-bottom: 10px"><p></p></section>'
    document.body.append(host)
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue(box)
    vi.spyOn(
      host.shadowRoot!.querySelector('p')!,
      'getBoundingClientRect',
    ).mockReturnValue(rect(box.top, contentEnd))
  }
  tile('Alone', rect(0, 100, 220), 90)
  tile('Tall', new DOMRect(0, 120, 100, 200), 310)
  tile('Stretched', new DOMRect(120, 120, 100, 200), 260)
  tile('Tall below', new DOMRect(0, 340, 100, 200), 530)
  tile('Short below', new DOMRect(120, 340, 100, 80), 410)
  expect(measure(document, [])).toMatchObject({
    sharedRows: [
      { tiles: ['Tall', 'Stretched'], empty: 5000 },
      { tiles: ['Tall below', 'Short below'], empty: 12_000 },
    ],
    emptyBesideTiles: 17_000,
  })
  document.body.replaceChildren()
})

// Verifies REQ-0035.
test('measures the height of the page header of a view', () => {
  const page = document.implementation.createHTMLDocument()
  const view = page.createElement('pb-repository')
  page.body.append(view)
  view.attachShadow({ mode: 'open' }).innerHTML =
    '<div class="headline"><h1>Name</h1></div>'
  Object.defineProperty(page, 'defaultView', { value: window })
  const headline = view.shadowRoot!.querySelector('.headline')!
  vi.spyOn(headline, 'getBoundingClientRect').mockReturnValue(rect(0, 66.004))
  expect(measure(page, [], view).headline).toBe(66)
  expect(measure(page, []).headline).toBeNull()
})

// Verifies REQ-0035.
test('lists only failures, including a page header that grows or collapses', () => {
  const frame = { view: 'Repository (long GitHub path)', theme: 'light' }
  const clean = {
    ...frame,
    width: 1440,
    headline: 113.19,
    tables: [{ label: 'Rules', dividers: { count: 2, unreachable: 0 } }],
  }
  expect(failures([clean])).toEqual([])
  expect(failures([{ ...clean, width: 1024, headline: 1601 }])).toEqual([
    { ...frame, width: 1024, reason: 'page header 1601 px, limit 400 px' },
  ])
  expect(failures([{ ...clean, headline: 0 }])).toEqual([
    { ...frame, width: 1440, reason: 'page header 0 px, limit 400 px' },
  ])
  expect(
    failures([
      {
        ...clean,
        tables: [{ label: 'Rules', dividers: { count: 2, unreachable: 1 } }],
      },
      { ...frame, width: 320, error: 'Frame did not load' },
    ]).map(({ width, reason }) => [width, reason]),
  ).toEqual([
    [1440, '1 unreachable dividers in table Rules'],
    [320, 'frame failed: Frame did not load'],
  ])
  expect(
    failures([
      {
        ...clean,
        tables: [
          {
            label: 'Assignments',
            rows: { overflowing: 2, pushedDown: 3 },
            dividers: { count: 0, unreachable: 0 },
          },
        ],
      },
    ]).map(({ reason }) => reason),
  ).toEqual([
    '2 rows with content outside the row in table Assignments',
    '3 rows with content pushed below the top of its cell in table Assignments',
  ])
  expect(
    failures([
      { ...clean, brokenValues: ['7 ready', '7 ready', '2027-01-01'] },
    ]),
  ).toEqual([
    {
      ...frame,
      width: 1440,
      reason: '3 values broken across lines, for example 7 ready | 2027-01-01',
    },
  ])
  expect(
    failures([
      {
        ...clean,
        pageOverflow: 12,
        regionScroll: 400,
        tables: [
          {
            label: 'Releases',
            belowMinimum: 2,
            dividers: { count: 0, unreachable: 0 },
          },
        ],
      },
    ]).map(({ reason }) => reason),
  ).toEqual([
    'page scrolls sideways by 12 px',
    '2 columns narrower than their minimum in table Releases',
  ])
  expect(failures([{ ...clean, verdictGaps: 2 }])).toEqual([
    {
      ...frame,
      width: 1440,
      reason: '2 linked numbers in the verdict with a gap before the next word',
    },
  ])
  const unexpected = {
    view: 'Releases',
    reason: 'unexpected console message: boom',
  }
  expect(failures([], [unexpected])).toEqual([unexpected])
})

// Verifies REQ-0035.
test('attributes an unexpected console message to its view, width and theme', () => {
  const report = showConsole(
    document.createElement('p'),
    document.createElement('ul'),
  )
  report(
    'Releases',
    { message: 'boom', expected: undefined },
    { width: 320, theme: 'dark' },
  )
  report('Releases', { message: 'HTTP 404', expected: 'fixture' })
  expect(report.unexpectedMessages()).toEqual([
    {
      view: 'Releases',
      width: 320,
      theme: 'dark',
      reason: 'unexpected console message: boom',
    },
  ])
})

// Verifies REQ-0035.
test('selects the case of a name and every fixture case of the view of that name', () => {
  const cases = [
    { name: 'Dashboard' },
    { name: 'Dashboard (large)' },
    { name: 'Releases' },
  ]
  expect(selectCases(cases, [])).toEqual({ selected: cases, unknown: [] })
  expect(selectCases(cases, ['dashboard']).selected).toEqual(cases.slice(0, 2))
  expect(
    selectCases(cases, ['Dashboard (large)', 'Releases']).selected,
  ).toEqual([cases[1], cases[2]])
  expect(selectCases(cases, ['Dashbord']).unknown).toEqual(['Dashbord'])
})

// Verifies REQ-0035.
test('reads the measurements of a finished sheet and the reason of a stopped one', () => {
  expect(sheetResult({ ready: false })).toBeUndefined()
  expect(
    sheetResult({ ready: true, json: '{"total":1,"failures":[]}' }),
  ).toEqual({ total: 1, failures: [] })
  expect(() =>
    sheetResult({ ready: false, error: 'Unknown view: Dashbord' }),
  ).toThrow('The sheet stopped: Unknown view: Dashbord')
})

test('measures until two measurements two frames apart agree', async () => {
  const layouts = [{ columns: [80, 43] }, { columns: [48, 120] }]
  let frames = 0
  const measureOnce = () => structuredClone(layouts[Math.min(frames, 1)])
  await expect(
    settledMeasurement(measureOnce, async () => {
      frames += 1
    }),
  ).resolves.toEqual({ columns: [48, 120] })
  expect(frames).toBe(2)
})

test('fails a frame whose layout never settles instead of returning a number', async () => {
  let frames = 0
  await expect(
    settledMeasurement(
      () => ({ overflow: frames % 2 }),
      async () => {
        frames += 1
      },
      5,
    ),
  ).rejects.toThrow('Layout did not settle within 5 measurements')
  expect(frames).toBe(5)
})

const selectable = [
  { name: 'Dashboard' },
  { name: 'Dashboard (large)' },
  { name: 'Releases' },
]

test('selects exactly one case by its name and limits the widths and themes', () => {
  expect(selectCases(selectable, [], ['dashboard']).selected).toEqual([
    selectable[0],
  ])
  expect(selectCases(selectable, [], ['Dashboard (lar']).unknown).toEqual([
    'Dashboard (lar',
  ])
  expect(
    selection(
      selectable,
      new URLSearchParams('case=Releases&width=320&theme=dark'),
    ),
  ).toEqual({ cases: [selectable[2]], widths: [320], themes: ['dark'] })
  expect(selection(selectable, new URLSearchParams())).toEqual({
    cases: selectable,
    widths: [1440, 1024, 640, 320],
    themes: ['light', 'dark'],
  })
})

test('stops on an unknown name, width or theme and lists the valid ones', () => {
  expect(() =>
    selection(selectable, new URLSearchParams('view=Dashbord')),
  ).toThrow(
    'Unknown view or case: Dashbord. Valid: Dashboard, Dashboard (large), Releases',
  )
  expect(() => selection(selectable, new URLSearchParams('width=300'))).toThrow(
    'Unknown width: 300. Valid: 1440, 1024, 640, 320',
  )
  expect(() =>
    selection(selectable, new URLSearchParams('theme=sepia')),
  ).toThrow('Unknown theme: sepia. Valid: light, dark')
})

test('measures no case for a name the base revision does not have yet', () => {
  const address = sheetAddress(
    'http://127.0.0.1:1',
    { views: ['Reports'], cases: ['Releases'], widths: ['320'], themes: [] },
    true,
  )
  expect(address).toBe(
    'http://127.0.0.1:1/preview/review?view=Reports&case=Releases&width=320&unknown=skip',
  )
  const { cases } = selection(
    selectable,
    new URL(address.replace('case=Releases', 'case=Report')).searchParams,
  )
  expect(cases).toEqual([])
})

test('reports the metrics that differ between two runs and the frames only one of them has', () => {
  const frame = { width: 320, theme: 'light' }
  const before = [
    {
      view: 'Rules',
      ...frame,
      visible: 6,
      overflow: 0,
      tables: [{ columns: [80] }],
    },
    { view: 'Releases', ...frame, visible: 4 },
    { view: 'Removed', ...frame, visible: 1 },
  ]
  const after = [
    {
      view: 'Rules',
      ...frame,
      visible: 6,
      overflow: 240,
      tables: [{ columns: [48] }],
      height: 900,
    },
    { view: 'Releases', ...frame, visible: 4 },
    { view: 'Added', ...frame, visible: 2 },
  ]
  expect(differences(before, after)).toEqual([
    {
      view: 'Rules',
      ...frame,
      changes: {
        overflow: { before: 0, after: 240 },
        tables: {
          before: [{ columns: [80] }],
          after: [{ columns: [48] }],
        },
        height: { before: undefined, after: 900 },
      },
    },
    { view: 'Added', ...frame, added: true },
    { view: 'Removed', ...frame, removed: true },
  ])
})

/** A frame of the sheet whose fixture reads wait until the test answers them. */
function readingFrame() {
  const answers: ((body: unknown) => void)[] = []
  const view = {
    fetch: () =>
      new Promise<Response>((resolve) => {
        answers.push((body) => resolve(Response.json(body)))
      }),
    requestAnimationFrame: (callback: () => void) => setTimeout(callback, 16),
  }
  trackReads(view)
  const page = document.implementation.createHTMLDocument()
  Object.defineProperties(page, {
    URL: { value: 'http://preview.test/view' },
    defaultView: { value: window },
    fonts: { value: { ready: Promise.resolve() } },
  })
  return {
    frame: { contentDocument: page, contentWindow: view },
    page,
    answers,
    read: async () => (await view.fetch()).json(),
  }
}

const delayedCase = { name: 'Delayed', root: 'main', selector: 'p' }

// Verifies REQ-0035.
test('measures a view with a delayed second read only after that read has rendered', async () => {
  vi.useFakeTimers()
  try {
    const { frame, page, answers, read } = readingFrame()
    const main = page.body.appendChild(page.createElement('main'))
    const append = (text: string) => {
      main.appendChild(page.createElement('p')).textContent = text
    }
    const view = async () => {
      append(await read())
      for (const text of await read()) {
        append(text)
      }
    }
    void view()
    const measured = vi.fn()
    void measureFrame(frame, delayedCase, 'light', false).then(measured)
    answers[0]!('first')
    await vi.advanceTimersByTimeAsync(5000)
    expect(main.childElementCount).toBe(1)
    expect(measured).not.toHaveBeenCalled()
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect')
    answers[1]!(['second'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(measured).toHaveBeenCalledOnce()
    expect(rects.mock.contexts).toContain(main.lastElementChild)
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
})

// Verifies REQ-0035.
test('fails a frame whose read does not finish and names the case', async () => {
  vi.useFakeTimers()
  try {
    const { frame, page, read } = readingFrame()
    page.body.innerHTML = '<main><p>Loading…</p></main>'
    void read()
    const result = expect(
      measureFrame(frame, delayedCase, 'light', false),
    ).rejects.toThrow('Reads of Delayed did not finish')
    await vi.advanceTimersByTimeAsync(16_000)
    await result
  } finally {
    vi.useRealTimers()
  }
})
