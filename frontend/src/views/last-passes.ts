import { html, nothing } from 'lit'
import {
  type Attestation,
  attestationPage,
  getAttestation,
  type Summary,
} from '../api/client'
import '../components/pb-relative-time'
import type { ReadState } from '../keyed-read'
import { reportedCheckpoints } from '../reported-attestation'
import type { Result } from './attestation-results'
import { runPath } from './evidence-address'

/** Failed rules whose last pass is read, which bounds the reads of one page. */
export const passLimit = 10

const didNotPass = ({ status }: Result) =>
  status === 'FAIL' || status === 'ERROR'

const identityOf = ({ rule, id }: Result) => ({
  source: rule?.source ?? '',
  path: rule?.path ?? '',
  id: rule?.id ?? id,
})

const keyOf = (result: Result) => JSON.stringify(identityOf(result))

interface LastPass {
  run: Summary
  version: string | undefined
}

/** The newest earlier pass of each rule read, by rule; undefined for a rule without one. */
export type LastPasses = ReadonlyMap<string, LastPass | undefined>

/** The rules of a run that failed or could not run, each once, failures first. */
export function rulesNotPassed({ results }: Pick<Attestation, 'results'>) {
  const failed = results
    .filter(didNotPass)
    .sort((a, b) => Number(b.status === 'FAIL') - Number(a.status === 'FAIL'))
  return [...new Map(failed.map((result) => [keyOf(result), result])).values()]
}

/**
 * Reads when each rule that did not pass last passed in the repository before this run: one summary
 * per rule, and each distinct run once for the version it used.
 */
export async function readLastPasses(
  attestation: Attestation,
  signal: AbortSignal,
): Promise<LastPasses> {
  const found = await Promise.all(
    rulesNotPassed(attestation)
      .slice(0, passLimit)
      .map(async (result) => {
        const { source, path, id } = identityOf(result)
        const [run] = await attestationPage(
          {
            repository: attestation.repository,
            rule_source: source,
            rule_path: path,
            rule_id: id,
            rule_status: 'PASS',
            before: attestation.id,
            limit: 1,
          },
          signal,
        )
        return { key: keyOf(result), run }
      }),
  )
  const ids = new Set(found.flatMap(({ run }) => (run ? [run.id] : [])))
  const runs = new Map(
    await Promise.all(
      [...ids].map(
        async (id) => [id, await getAttestation(id, signal)] as const,
      ),
    ),
  )
  return new Map(
    found.map(({ key, run }) => [
      key,
      run && {
        run,
        version: runs
          .get(run.id)
          ?.results.find(
            (result) => result.status === 'PASS' && keyOf(result) === key,
          )?.rule?.version,
      },
    ]),
  )
}

function versionSince(before: string | undefined, now: string | undefined) {
  if (!(before && now)) {
    return ''
  }
  return before === now
    ? ' with the same version'
    : ` with version ${before}; the version changed since`
}

/** Under a rule that did not pass: when it last did in this repository, and whether its version changed since. */
export function lastPassLine(
  result: Result,
  attestation: Attestation,
  passes: ReadState<LastPasses>,
) {
  if (!didNotPass(result)) {
    return nothing
  }
  if (passes.kind !== 'loaded') {
    return passes.kind === 'failed'
      ? nothing
      : html`<div class="meta">Last pass: loading…</div>`
  }
  const key = keyOf(result)
  if (!passes.value.has(key)) {
    return nothing
  }
  const pass = passes.value.get(key)
  if (!pass) {
    return html`<div class="meta">No earlier pass recorded</div>`
  }
  const checkpoint = reportedCheckpoints(pass.run)
  return html`<div class="meta">Last passed
    <pb-relative-time .href=${runPath(pass.run.id)} .value=${pass.run.received_at}></pb-relative-time>${
      checkpoint === reportedCheckpoints(attestation) ? '' : ` at ${checkpoint}`
    }${versionSince(pass.version, result.rule?.version)}</div>`
}
