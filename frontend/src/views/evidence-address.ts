import { ownerName, shortName } from '../components/pb-short-name'
import { defaultPeriod, type PeriodDays } from '../period'
import type { Route } from './router'

/** The Evidence page, `routePatterns.evidence` of the router. */
const evidencePage = '/evidence'

/** The tabs of the Evidence page by their value of `tab`; the runs are the tab without it. */
const evidenceTabs = new Map<
  string | null,
  'history' | 'releases' | 'deployments'
>([
  [null, 'history'],
  ['releases', 'releases'],
  ['deployments', 'deployments'],
])

/** A tab of the Evidence page; its list reads the query without `tab`, which the router keeps. */
export function evidenceRoute(path: string, search: string): Route | undefined {
  if (path !== evidencePage) {
    return undefined
  }
  const params = new URLSearchParams(search)
  const tabs = params.getAll('tab')
  const view = tabs.length > 1 ? undefined : evidenceTabs.get(tabs[0] ?? null)
  if (view === undefined) {
    return undefined
  }
  params.delete('tab')
  const rest = params.toString()
  return { view, search: rest ? `?${rest}` : '' }
}

/** The address of a tab of the Evidence page with the query of its list. */
export function evidencePath(
  tab: 'runs' | 'releases' | 'deployments',
  query?: URLSearchParams,
) {
  const params = new URLSearchParams(tab === 'runs' ? {} : { tab })
  for (const [key, value] of query ?? []) {
    params.append(key, value)
  }
  return params.size > 0 ? `${evidencePage}?${params}` : evidencePage
}

/** The run list of one rule, optionally of one version, status and repository. */
export function ruleRunsPath(
  rule: { source: string; path: string; id: string; version?: string },
  {
    status,
    repository,
    period = defaultPeriod,
  }: { status?: string; repository?: string; period?: PeriodDays } = {},
) {
  const params = new URLSearchParams({
    rule_source: rule.source,
    rule_path: rule.path,
    rule_id: rule.id,
  })
  if (rule.version !== undefined) {
    params.set('rule_version', rule.version)
  }
  if (status !== undefined) {
    params.set('rule_status', status)
  }
  if (repository !== undefined) {
    params.set('repository', repository)
  }
  if (period !== defaultPeriod) {
    params.set('period', String(period))
  }
  return evidencePath('runs', params)
}

/** The lists of earlier releases by path: the tab that replaces each and its renamed filters. */
const replacedLists = new Map<
  string,
  {
    tab: 'runs' | 'releases' | 'deployments'
    renamed: ReadonlyMap<string, string>
    /** Values of a renamed filter that the tab names differently. */
    values?: ReadonlyMap<string, string>
  }
>([
  [
    '/attestations',
    {
      tab: 'runs',
      renamed: new Map([
        ['overall', 'result'],
        ['point', 'checkpoint'],
        ['context', 'variant'],
        ['sender', 'reported-by'],
      ]),
    },
  ],
  [
    '/releases',
    {
      tab: 'releases',
      renamed: new Map([
        ['sender', 'reported-by'],
        ['evidence', 'check'],
      ]),
    },
  ],
  ['/releases/repository', { tab: 'releases', renamed: new Map() }],
  [
    '/deployments',
    {
      tab: 'deployments',
      renamed: new Map([['evidence', 'check']]),
      values: new Map([
        ['No evidence', 'none'],
        ['release not recorded', 'none'],
      ]),
    },
  ],
])

/** The page of one run. */
export function runPath(id: string) {
  return `/runs/${encodeURIComponent(id)}`
}

const formerRunPage = /^\/attestations\/(?<id>[^/]+)$/u

/** A tab of the Evidence page in place of a list of earlier releases, with every filter kept; the run page in place of the attestation page. */
export function replacedEvidenceList(url: URL): boolean {
  const run = formerRunPage.exec(url.pathname)?.groups?.id
  if (run !== undefined) {
    url.pathname = `/runs/${run}`
    return true
  }
  const replaced = replacedLists.get(url.pathname)
  if (!replaced) {
    return false
  }
  const params = new URLSearchParams()
  for (const [key, value] of url.searchParams) {
    const renamed = replaced.renamed.get(key)
    params.append(
      renamed ?? key,
      renamed === undefined ? value : (replaced.values?.get(value) ?? value),
    )
  }
  const target = new URL(evidencePath(replaced.tab, params), url)
  url.pathname = target.pathname
  url.search = target.search
  return true
}

const releasePattern =
  /^\/releases\/(?<organization>[^/]+)\/(?<name>[^/]+)\/(?<version>.+)$/u

function decoded(value: string) {
  try {
    return decodeURIComponent(value)
  } catch (error) {
    if (error instanceof URIError) {
      return ''
    }
    throw error
  }
}

/** The page of a release: its repository by organization and name, and its tag, which may hold a slash. */
export function releasePath(
  repository: string,
  version: string,
  withHost = false,
) {
  const path = `/releases/${encodeURIComponent(ownerName(repository))}/${encodeURIComponent(shortName(repository))}/${encodeURIComponent(version)}`
  return withHost
    ? `${path}?${new URLSearchParams({ host: repository.split('/')[0] ?? '' })}`
    : path
}

/** The release page of an address, with the host only where the address names it. */
export function releaseRoute(path: string, search: string): Route | undefined {
  const groups = releasePattern.exec(path)?.groups
  const [organization, name, version] = [
    groups?.organization,
    groups?.name,
    groups?.version,
  ].map((value) => decoded(value ?? ''))
  const params = new URLSearchParams(search)
  const host = params.get('host')
  if (
    !(organization && name && version) ||
    [...params.keys()].some((key) => key !== 'host') ||
    params.getAll('host').length > 1 ||
    host === ''
  ) {
    return undefined
  }
  return {
    view: 'release',
    organization,
    name,
    version,
    ...(host === null ? {} : { host }),
  }
}

/** The release page from the address of earlier releases that named the repository and version as parameters. */
export function replacedReleaseAddress(url: URL): boolean {
  const repository = url.searchParams.get('repository')
  const version = url.searchParams.get('version')
  if (url.pathname !== '/releases/detail' || !repository || !version) {
    return false
  }
  const target = new URL(releasePath(repository, version, true), url)
  url.searchParams.delete('repository')
  url.searchParams.delete('version')
  for (const [key, value] of url.searchParams) {
    target.searchParams.append(key, value)
  }
  url.pathname = target.pathname
  url.search = target.search
  return true
}
