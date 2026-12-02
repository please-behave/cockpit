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
  monitor(window, (message, expected) => {
    frame.dispatchEvent(
      new CustomEvent('review-message', { detail: { message, expected } }),
    )
  })
}
