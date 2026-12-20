import { compareText } from '../repository-health'

/** What an address of organization, name and optional host names: one repository, several or none. */
export type AddressedRepository =
  | { kind: 'repository'; repository: string }
  | { kind: 'ambiguous'; candidates: string[] }
  | { kind: 'unknown' }

/** The repositories of the overview that the organization and name of the address name, on any host. */
function candidatesOf(
  entries: readonly { repository: string }[],
  organization: string,
  name: string,
) {
  const wanted = `/${organization}/${name}`.toLowerCase()
  return entries
    .map(({ repository }) => repository)
    .filter(
      (repository) =>
        repository.toLowerCase().endsWith(wanted) &&
        repository.split('/').length === 3,
    )
    .sort(compareText)
}

/** The repository an address names; with its host it names one in full, also one the list does not hold. */
export function addressedRepository(
  entries: readonly { repository: string }[],
  organization: string,
  name: string,
  host: string | undefined,
): AddressedRepository {
  const candidates = candidatesOf(entries, organization, name)
  const named =
    host === undefined
      ? candidates
      : candidates.filter(
          (candidate) =>
            candidate.split('/')[0]?.toLowerCase() === host.toLowerCase(),
        )
  if (named.length > 1) {
    return { kind: 'ambiguous', candidates: named }
  }
  const repository =
    named[0] ??
    (host === undefined ? undefined : `${host}/${organization}/${name}`)
  return repository === undefined
    ? { kind: 'unknown' }
    : { kind: 'repository', repository }
}
