import { code, json } from './base.mjs'
import { generateVolume } from '../volume.mjs'
import {
  attestationCount,
  attestations,
  newestByPoint,
} from './attestations.mjs'
import { deploymentPage, releasePage } from './releases.mjs'
import {
  registryRead,
  volumeRuleScan,
  volumeRuleSummaries,
} from './rule-sets.mjs'

export const previewLists = new Set([
  '/v1/attestations',
  '/v1/attestations/count',
  '/v1/releases/latest',
  '/v1/deployments',
  '/v1/releases',
  '/v1/rules',
  '/v1/rule-sets',
])

let volumeCache

function volumeData(options) {
  const key = JSON.stringify([
    options.seed,
    options.repositories,
    options.attestations,
  ])
  if (volumeCache?.key !== key) {
    volumeCache = { key, data: generateVolume(options) }
  }
  return volumeCache.data
}

export function volumeResponse(pathname, searchParams, { options, invalid }) {
  if (invalid) {
    return code(400, 'invalid_query')
  }
  const data = volumeData(options)
  const response = {
    '/v1/repositories/overview': () => json(200, data.overview),
    '/v1/repositories/completed-rule-sets': () =>
      json(200, data.completedRuleSets),
    '/v1/attestations': () =>
      attestations(searchParams, data.attestations, data.overview.repositories),
    '/v1/attestations/count': () =>
      attestationCount(
        searchParams,
        data.attestations,
        data.overview.repositories,
      ),
    '/v1/attestations/newest-by-point': () =>
      newestByPoint(searchParams, data.attestations),
    '/v1/releases/latest': () =>
      releasePage(searchParams, true, data.releases, data.latestReleases),
    '/v1/releases': () =>
      releasePage(searchParams, false, data.releases, data.latestReleases),
    '/v1/deployments': () => deploymentPage(searchParams, data.deployments),
    '/v1/rules': () =>
      registryRead(searchParams, volumeRuleSummaries, volumeRuleScan, true),
  }[pathname]?.()
  return response && options.delay
    ? { ...response, delay: options.delay }
    : response
}

export const refreshReads = new Set([
  '/v1/repositories/overview',
  '/v1/attestations',
  '/v1/attestations/newest-by-point',
  '/v1/releases/latest',
  '/v1/deployments',
  '/v1/rules',
  '/v1/rule-sets',
  '/v1/rule-sets/compliance',
])
