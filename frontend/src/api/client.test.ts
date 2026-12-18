import { afterEach, expect, test, vi } from 'vitest'
import {
  attestationPage,
  getAttestation,
  newestByExecutionPoint,
  readAge,
  readFresh,
  repositoryOverview,
} from './client'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('reads the same-origin contracts and encodes the detail segment', async () => {
  const body = { id: 'reported' }
  const overview = {
    heartbeat: { completed_at: null, stale: true },
    repositories: [],
  }
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(overview))
    .mockResolvedValueOnce(Response.json(overview))
    .mockResolvedValueOnce(Response.json([body]))
    .mockResolvedValueOnce(Response.json(body))
  vi.stubGlobal('fetch', fetch)
  const { signal } = new AbortController()

  await expect(repositoryOverview(signal)).resolves.toEqual(overview)
  await expect(
    repositoryOverview(signal, { includeArchived: true }),
  ).resolves.toEqual(overview)
  await expect(
    newestByExecutionPoint('github.com/a/b', signal),
  ).resolves.toEqual([body])
  await expect(getAttestation('a/b?#', signal)).resolves.toEqual(body)
  const options = expect.objectContaining({
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  })
  expect(fetch).toHaveBeenNthCalledWith(1, '/v1/repositories/overview', options)
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    '/v1/repositories/overview?include_archived=true',
    options,
  )
  expect(fetch).toHaveBeenNthCalledWith(
    3,
    '/v1/attestations/newest-by-point?repository=github.com%2Fa%2Fb',
    options,
  )
  expect(fetch).toHaveBeenNthCalledWith(
    4,
    '/v1/attestations/a%2Fb%3F%23',
    options,
  )
})

test.each([
  [400, 'invalid_identifier'],
  [404, 'attestation_not_found'],
  [503, 'ledger_unavailable'],
  [500, 'request_failed'],
])(
  'maps HTTP %s to %s without exposing the response body',
  async (status, code) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('upstream detail', { status })),
    )
    await expect(
      getAttestation('id', new AbortController().signal),
    ).rejects.toMatchObject({
      name: 'ApiError',
      message: code,
      code,
    })
  },
)

test('reloads the page so the server sends the viewer to sign-in and back when the session expires', async () => {
  const assign = vi.fn()
  vi.stubGlobal('window', {
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    location: { assign, pathname: '/commits/detail', search: '?commit=abc' },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
  )

  await expect(
    newestByExecutionPoint('github.com/a/b', new AbortController().signal),
  ).rejects.toMatchObject({
    code: 'unauthorized',
  })
  expect(assign).toHaveBeenCalledWith('/commits/detail?commit=abc')
})

test('rejects identifiers that would resolve to another endpoint', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  for (const id of ['', '.', '..', 'newest-by-point']) {
    await expect(
      getAttestation(id, new AbortController().signal),
    ).rejects.toMatchObject({
      code: 'invalid_identifier',
    })
  }
  expect(fetch).not.toHaveBeenCalled()
})

function blockedFetch() {
  return vi.fn(
    (_path: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        })
      }),
  )
}

test('passes cancellation to fetch and leaves no pending timeout', async () => {
  vi.useFakeTimers()
  const fetch = blockedFetch()
  vi.stubGlobal('fetch', fetch)
  const request = new AbortController()
  const result = newestByExecutionPoint('github.com/a/b', request.signal)
  request.abort()

  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

test('aborts the request at the deadline and reports a timeout', async () => {
  vi.useFakeTimers()
  const fetch = blockedFetch()
  vi.stubGlobal('fetch', fetch)
  const result = expect(
    newestByExecutionPoint('github.com/a/b', new AbortController().signal),
  ).rejects.toMatchObject({
    code: 'timeout',
  })
  await vi.advanceTimersByTimeAsync(10_000)
  await result
  expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

test('reads one page of the list with the given query', async () => {
  const fetch = vi.fn().mockImplementation(async () => Response.json([]))
  vi.stubGlobal('fetch', fetch)
  const { signal } = new AbortController()

  await expect(attestationPage({}, signal)).resolves.toEqual([])
  await attestationPage({ limit: 5 }, signal)
  await attestationPage({ limit: 200, before: 'a b' }, signal)
  await attestationPage(
    {
      limit: 100,
      repository: 'github.com/a/b',
      q: 'two terms',
      sender: ['ci', 'bot'],
      overall: ['PASS'],
      execution_point: ['pre-push', 'deploy'],
    },
    signal,
  )
  expect(fetch.mock.calls.map((call) => call[0])).toEqual([
    '/v1/attestations',
    '/v1/attestations?limit=5',
    '/v1/attestations?limit=200&before=a+b',
    '/v1/attestations?limit=100&repository=github.com%2Fa%2Fb&q=two+terms&sender=ci&sender=bot&overall=PASS&execution_point=pre-push&execution_point=deploy',
  ])
})

test.each([
  [400, 'invalid_query'],
  [503, 'ledger_unavailable'],
  [401, 'unauthorized'],
])('maps HTTP %s of the list to %s', async (status, code) => {
  vi.stubGlobal('window', {
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    location: { assign: vi.fn() },
  })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('upstream detail', { status })),
  )
  await expect(
    attestationPage({}, new AbortController().signal),
  ).rejects.toMatchObject({ code })
})

// @verifies REQ-0066.
test('records the age of the oldest response of a signal and asks for fresh reads on demand', async () => {
  const overview = {
    heartbeat: { completed_at: null, stale: false },
    repositories: [],
  }
  const aged = (age?: string) =>
    Response.json(overview, age === undefined ? {} : { headers: { Age: age } })
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(aged('42'))
    .mockResolvedValueOnce(aged('7'))
    .mockResolvedValueOnce(aged())
    .mockResolvedValueOnce(aged('0'))
  vi.stubGlobal('fetch', fetch)
  const cached = new AbortController().signal
  const preview = new AbortController().signal
  const fresh = new AbortController().signal

  await repositoryOverview(cached)
  await repositoryOverview(cached)
  await repositoryOverview(preview)
  readFresh(fresh)
  await repositoryOverview(fresh)

  expect(readAge(cached)).toBe(42)
  expect(readAge(preview)).toBe(0)
  expect(readAge(fresh)).toBe(0)
  const headers = fetch.mock.calls.map(
    ([, init]) => (init as RequestInit).headers,
  )
  expect(headers).toEqual([
    undefined,
    undefined,
    undefined,
    { 'Cache-Control': 'no-cache' },
  ])
})
