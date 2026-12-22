/**
 * Count the reads of a fixture on its window, so the sheet can wait for them. A read is pending until
 * its response has arrived and, when the app parses it, until the body is parsed.
 */
export function trackReads(view) {
  const reads = { started: 0, pending: 0 }
  const originalFetch = view.fetch
  const track = async (work) => {
    reads.pending += 1
    try {
      return await work()
    } finally {
      reads.pending -= 1
    }
  }
  view.fetch = (...args) => {
    reads.started += 1
    return track(async () => {
      const response = await originalFetch.apply(view, args)
      const json = response.json.bind(response)
      response.json = () => track(json)
      return response
    })
  }
  view.reviewReads = reads
}

/** Observe the messages a fixture can expose to the sheet before its app starts. */
export function monitor(view, report) {
  const originalFetch = view.fetch
  view.fetch = async (...args) => {
    const response = await originalFetch.apply(view, args)
    if (!response.ok) {
      const url = new URL(response.url)
      const expected =
        url.origin === view.location.origin &&
        response.headers.get('X-Preview-Expected-Error')
      report(
        `HTTP ${response.status} ${url.pathname}${url.search}`,
        expected || undefined,
      )
    }
    return response
  }

  for (const level of [
    'debug',
    'dir',
    'dirxml',
    'error',
    'info',
    'log',
    'table',
    'trace',
    'warn',
    'assert',
  ]) {
    const original = view.console[level]
    view.console[level] = (...args) => {
      original.apply(view.console, args)
      const values = level === 'assert' ? args.slice(1) : args
      if (level !== 'assert' || !args[0]) {
        report([level, ...values.map(String)].join(' '))
      }
    }
  }
  view.addEventListener(
    'error',
    (event) => {
      if (event.target === view) {
        report(event.message)
      } else {
        report(
          `Could not load ${event.target.src ?? event.target.href ?? event.target.localName}`,
        )
      }
    },
    true,
  )
  view.addEventListener('unhandledrejection', (event) =>
    report(String(event.reason)),
  )
}

if (window.frameElement && new URL(import.meta.url).searchParams.has('frame')) {
  const frame = window.frameElement
  document.documentElement.setAttribute('data-review-frame', '')
  trackReads(window)
  monitor(window, (message, expected) => {
    frame.dispatchEvent(
      new CustomEvent('review-message', { detail: { message, expected } }),
    )
  })
}
