import { html, type TemplateResult } from 'lit'
import type {
  Exemption,
  ExemptionReport,
  PolicyRegistration,
  PolicyWaiver,
  RuleIdentity,
} from '../api/client'
import { dateMarkup } from '../components/pb-date'
import type { DataTableColumn } from '../components/pb-data-table'
import '../components/pb-data-table'
import { scoped } from '../scope'
import { repositoryPath } from './router'

/** How far back the ended exemptions reach, in days including today. */
export const endedDays = 90

const sameSet = (left: RuleIdentity, right: RuleIdentity) =>
  left.source === right.source &&
  left.path === right.path &&
  left.id === right.id

const sameRepository = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase()

/** The waivers the registered policies declare that have not expired and do not excuse a repository now. */
function declaredWaivers(
  registrations: readonly PolicyRegistration[],
  exemptions: readonly Exemption[],
  today: string,
): (PolicyWaiver & { policy: PolicyRegistration })[] {
  return registrations.flatMap((policy) =>
    (policy.document.waivers ?? [])
      .filter(
        (waiver) =>
          waiver.expires >= today &&
          !exemptions.some(
            (entry) =>
              entry.kind === 'waived' &&
              entry.end === null &&
              sameRepository(entry.repository, waiver.repository) &&
              sameSet(entry.set, waiver.rule_set),
          ),
      )
      .map((waiver) => ({ ...waiver, policy })),
  )
}

const columns: DataTableColumn[] = [
  { label: 'Repository', share: 24, overflow: 'wrap' },
  { label: 'Exemption', share: 20, overflow: 'wrap' },
  { label: 'Reason', share: 34, overflow: 'wrap' },
  { label: 'When', share: 22, overflow: 'wrap', fullDate: true },
]

const repositoryLink = (repository: string, withHost = false) =>
  html`<a data-route href=${scoped(repositoryPath(repository, withHost))}>${repository}</a>`

const dayOf = (timestamp: string) => timestamp.slice(0, 10)

function exemptionName(entry: Exemption) {
  return entry.kind === 'waived'
    ? `Waiver for ${entry.set.id}`
    : `Monitoring ${entry.kind === 'lenient' ? 'Lenient' : 'Ignored'}`
}

function reasonOf(entry: Exemption) {
  if (entry.kind !== 'waived') {
    return entry.note
  }
  return entry.waiver?.reason ?? 'Not recorded'
}

function inEffectWhen(entry: Exemption) {
  const since = html`since ${dateMarkup(dayOf(entry.start))}`
  if (entry.kind !== 'waived') {
    return html`${since}, until changed`
  }
  return entry.waiver
    ? html`${since}, waived until ${dateMarkup(entry.waiver.expires)}`
    : since
}

const row = (
  entry: Exemption,
  when: TemplateResult,
): { key: string; cells: readonly (string | TemplateResult)[] } => ({
  key: JSON.stringify([
    entry.kind,
    entry.repository,
    entry.start,
    entry.kind === 'waived' ? entry.set : null,
  ]),
  cells: [
    repositoryLink(entry.repository),
    exemptionName(entry),
    reasonOf(entry),
    when,
  ],
})

function table(
  name: string,
  label: string,
  rows: readonly { key: string; cells: readonly (string | TemplateResult)[] }[],
  empty: string,
) {
  return html`<h3>${label}</h3>${
    rows.length > 0
      ? html`<pb-data-table label=${label} hide-caption name=${name} .columns=${columns}
        .rows=${rows} row-header-column="0"></pb-data-table>`
      : html`<p>${empty}</p>`
  }`
}

/** The exemptions of an organization: in effect now, ended in the last 90 days and declared for later. */
export function exemptionParts(
  report: ExemptionReport,
  registrations: readonly PolicyRegistration[] | undefined,
  today: string,
) {
  const current = report.exemptions.filter((entry) => entry.end === null)
  const ended = report.exemptions.filter((entry) => entry.end !== null)
  const declared =
    registrations === undefined
      ? undefined
      : declaredWaivers(registrations, report.exemptions, today)
  return html`${table(
    'policy-exemptions-now',
    'In effect now',
    current.map((entry) => row(entry, inEffectWhen(entry))),
    'No repository is excused now.',
  )}
    ${table(
      'policy-exemptions-ended',
      `Ended in the last ${endedDays} days`,
      ended.map((entry) =>
        row(
          entry,
          html`from ${dateMarkup(dayOf(entry.start))} to ${dateMarkup(dayOf(entry.end ?? entry.start))}`,
        ),
      ),
      `No exemption ended in the last ${endedDays} days.`,
    )}
    ${
      declared === undefined
        ? html`<h3>Declared, not in effect yet</h3>
          <p>The registered policies could not be read, so the waivers they declare are not shown.</p>`
        : table(
            'policy-exemptions-declared',
            'Declared, not in effect yet',
            declared.map((waiver) => ({
              key: JSON.stringify([
                waiver.policy.source,
                waiver.policy.path,
                waiver.policy.ref,
                waiver.repository,
                waiver.rule_set,
              ]),
              cells: [
                repositoryLink(waiver.repository, true),
                `Waiver for ${waiver.rule_set.id}`,
                waiver.reason,
                html`until ${dateMarkup(waiver.expires)}`,
              ],
            })),
            'No declared waiver waits to take effect.',
          )
    }`
}
