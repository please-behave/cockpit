import { watch } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { extname, join, normalize } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import './pin-clock.mjs'

/**
 * Fixtures and review cases load again after a file of the preview changes, so a new case needs no
 * restart on a new port. A module keeps its address for good, hence the version in every address.
 */
const previewModules = pathToFileURL(`${import.meta.dirname}/`).href
let version = 0
registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context)
    return resolved.url.startsWith(previewModules)
      ? { ...resolved, url: `${resolved.url.split('?')[0]}?version=${version}` }
      : resolved
  },
})
watch(import.meta.dirname, { recursive: true }, () => {
  version += 1
})

let loaded
async function fixtures() {
  if (loaded?.version !== version) {
    const current = version
    const [
      {
        createPolicyFixture,
        isOverviewVariant,
        outageResponse,
        requiredSetResponse,
        respond,
      },
      { viewManifest },
    ] = await Promise.all([
      import('./fixtures.mjs'),
      import('./review-cases.mjs'),
    ])
    loaded = {
      version: current,
      policyFixture: createPolicyFixture(),
      isOverviewVariant,
      outageResponse,
      requiredSetResponse,
      respond,
      viewManifest,
    }
  }
  return loaded
}

const dist = join(import.meta.dirname, '../../dist/preview')
const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
}
const pages = new Map([
  ['/sign-in', 'sign-in.html'],
  ['/preview/sign-in-unavailable', 'sign-in-unavailable.html'],
  ['/preview/status-pill', 'status-pill-preview.html'],
  ['/preview/consent', 'consent.html'],
  ['/preview/charts', 'charts-preview.html'],
])
const reviewFiles = new Map([
  ['/preview/review', ['review.html', 'text/html; charset=utf-8']],
  ['/preview/clock.mjs', ['clock.mjs', 'text/javascript']],
  ['/preview/pin-clock.mjs', ['pin-clock.mjs', 'text/javascript']],
  ['/preview/review.css', ['review.css', 'text/css']],
  ['/preview/review.mjs', ['review.mjs', 'text/javascript']],
  ['/preview/review-metrics.mjs', ['review-metrics.mjs', 'text/javascript']],
  [
    '/preview/review-diagnostics.mjs',
    ['review-diagnostics.mjs', 'text/javascript'],
  ],
  [
    '/preview/review-inventory.mjs',
    ['review-inventory.mjs', 'text/javascript'],
  ],
])
const host = '127.0.0.1'
const port = Number(process.env.PREVIEW_PORT ?? 8090)

function send(response, status, type, body) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(body)
}

const volumeParameters = [
  'preview',
  'seed',
  'repositories',
  'attestations',
  'delay',
]
// A detail page takes no preview parameter, so these repositories select the fixture that holds them.
const cappedOnlyPages = new Set([
  '/repositories/acme/lenient-overdue',
  '/repositories/acme/hooks-only',
])
// The policies pages of these owners take their repositories from the variant that holds them.
const ownerPages = new Set([
  '/policies/policy-empty',
  '/policies/policy-unbound',
])
// The reports the Overview and Local checks read beside the overview answer for its variant.
const overviewReports = new Set([
  '/v1/reports/compliance',
  '/v1/reports/state-changes',
  '/v1/reports/hook-coverage',
  '/v1/reports/hook-friction',
  '/v1/reports/exemptions',
])

/** Whether a read takes the overview variant of the page that makes it. */
function forwardsVariant(pathname, page, preview, isOverviewVariant) {
  const reads = pathname === '/v1/repositories/overview'
  const overview =
    ['/overview', '/local-checks'].includes(page) &&
    (reads || (overviewReports.has(pathname) && isOverviewVariant(preview)))
  const repositoryList = ['/repositories', '/policies'].includes(page) && reads
  const policies =
    page === '/rules' &&
    preview === 'rules-organizations' &&
    pathname === '/v1/policy-bindings/summary'
  const runs = page === '/evidence' && preview === 'overview-hosts' && reads
  const requiredSet =
    page === '/rule-sets/detail' &&
    (reads || pathname === '/v1/policy-bindings/summary')
  return (
    Boolean(preview) &&
    (requiredSet ||
      overview ||
      runs ||
      policies ||
      (repositoryList && preview !== 'volume'))
  )
}

function selectPreviewFixture(url, referer, isOverviewVariant) {
  if (
    !(referer && url.pathname.startsWith('/v1')) ||
    url.searchParams.has('preview')
  ) {
    return
  }
  const referrer = new URL(referer)
  if (
    url.pathname === '/v1/repositories/overview' &&
    cappedOnlyPages.has(referrer.pathname)
  ) {
    url.searchParams.set('preview', 'dashboard-capped')
    return
  }
  if (
    ownerPages.has(referrer.pathname) &&
    (url.pathname === '/v1/repositories/overview' ||
      overviewReports.has(url.pathname))
  ) {
    url.searchParams.set('preview', 'organizations-policies')
    return
  }
  const preview = referrer.searchParams.get('preview')
  if (
    preview === 'trend-error' &&
    referrer.pathname === '/overview' &&
    url.pathname === '/v1/reports/compliance'
  ) {
    url.searchParams.set('preview', preview)
    return
  }
  if (
    forwardsVariant(url.pathname, referrer.pathname, preview, isOverviewVariant)
  ) {
    url.searchParams.set('preview', preview)
    return
  }
  if (preview === 'volume') {
    for (const name of volumeParameters) {
      if (referrer.searchParams.has(name)) {
        url.searchParams.set(name, referrer.searchParams.get(name))
      }
    }
    return
  }
  if (['empty', 'error', 'outage', 'slow-refresh'].includes(preview)) {
    url.searchParams.set('preview', preview)
  }
}

// The cockpit fills these places of the consent page; here a long account and address stand in.
const consentValues = {
  account: 'Alexandra Featherstonehaugh-Montgomery',
  address: 'http://localhost:53682/callback',
  action: '/preview/consent',
  viewer: '42',
}

async function readPage(page) {
  const html = await readFile(join(dist, page), 'utf8')
  return page === 'consent.html'
    ? html.replace(/\{\{(\w+)\}\}/gu, (_, name) => consentValues[name])
    : html
}

async function servePolicyWrite(request, response, url, policyFixture) {
  const chunks = []
  for await (const chunk of request) {
    chunks.push(chunk)
  }
  let body
  try {
    body = JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    return send(
      response,
      400,
      'application/json',
      '{"code":"invalid_policy_binding"}',
    )
  }
  const result = policyFixture(url, 'POST', body)
  return send(
    response,
    result.status,
    'application/json',
    result.body === null ? undefined : JSON.stringify(result.body),
  )
}

async function serve(request, response) {
  const url = new URL(request.url, `http://${host}`)
  const { pathname } = url
  const {
    isOverviewVariant,
    outageResponse,
    policyFixture,
    requiredSetResponse,
    respond,
    viewManifest,
  } = await fixtures()
  if (pathname === '/preview/review-cases.json') {
    return send(response, 200, 'application/json', JSON.stringify(viewManifest))
  }
  const reviewFile = reviewFiles.get(pathname)
  if (reviewFile) {
    const [file, type] = reviewFile
    return send(
      response,
      200,
      type,
      await readFile(join(import.meta.dirname, file)),
    )
  }

  if (
    request.method === 'POST' &&
    [
      '/v1/repositories/monitoring',
      '/v1/repositories/monitoring/clear',
    ].includes(pathname)
  ) {
    response.writeHead(204, { 'Cache-Control': 'no-store' })
    return response.end()
  }

  if (
    request.method === 'POST' &&
    ['/v1/policy-bindings', '/v1/policy-bindings/remove'].includes(pathname)
  ) {
    return servePolicyWrite(request, response, url, policyFixture)
  }

  // The views use real API addresses. Their preview pages choose the fixtures.
  selectPreviewFixture(url, request.headers.referer, isOverviewVariant)
  const fixture =
    outageResponse(url) ??
    requiredSetResponse(url) ??
    policyFixture(url) ??
    respond(url)
  if (fixture) {
    if (fixture.delay) {
      await setTimeout(fixture.delay)
    }
    if (fixture.expectedError) {
      response.setHeader('X-Preview-Expected-Error', fixture.expectedError)
    }
    return send(
      response,
      fixture.status,
      'application/json',
      JSON.stringify(fixture.body),
    )
  }

  if (pathname.startsWith('/assets/')) {
    const file = normalize(join(dist, pathname))
    if (!file.startsWith(join(dist, 'assets'))) {
      return send(response, 404, 'text/plain', 'not found')
    }
    return send(
      response,
      200,
      types[extname(file)] ?? 'application/octet-stream',
      await readFile(file),
    )
  }
  const page = pages.get(pathname) ?? 'index.html'
  const html = await readPage(page)
  const referrer = request.headers.referer && new URL(request.headers.referer)
  const reviewFrame =
    request.headers['sec-fetch-dest'] === 'iframe' &&
    referrer?.pathname === '/preview/review'
  // The pages share the time base of the fixtures; module scripts run in the order of the document.
  const scripts = ['/preview/pin-clock.mjs']
  if (reviewFrame) {
    scripts.unshift('/preview/review-diagnostics.mjs?frame')
  }
  const body = html.replace(
    '<head>',
    `<head>${scripts.map((script) => `<script type="module" src="${script}"></script>`).join('')}`,
  )
  return send(response, 200, 'text/html; charset=utf-8', body)
}

const server = createServer((request, response) => {
  void serve(request, response).catch((error) => {
    const missing = error?.code === 'ENOENT'
    send(
      response,
      missing ? 404 : 500,
      'text/plain',
      missing ? 'not found; run "mise run preview"' : 'error',
    )
  })
})

server.listen(port, host, () => {
  console.log(
    `Preview with fixture data at http://${host}:${server.address().port}/`,
  )
})
