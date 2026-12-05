const repository =
  /^github\.com\/(?<owner>[A-Za-z0-9_.-]+)\/(?<name>[A-Za-z0-9_.-]+)$/u
const commitId = /^[0-9a-f]+$/iu
const dots = /^\.+$/u
const hostName =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/u
const unsafePathCharacter = /[%\\?#\s\u0000-\u001f\u007f]/u

/**
 * The repository value is a claim of the sender. Only the exact form
 * `github.com/<owner>/<name>` yields a link target.
 */
export function githubRepositoryUrl(
  repositoryValue: string,
): string | undefined {
  const { owner, name } = repository.exec(repositoryValue)?.groups ?? {}
  if (!(owner && name) || dots.test(owner) || dots.test(name)) {
    return undefined
  }
  return `https://github.com/${owner}/${name}`
}

export function commitUrl(
  repositoryValue: string,
  commit: string,
): string | undefined {
  const url = githubRepositoryUrl(repositoryValue)
  return url && commitId.test(commit) ? `${url}/commit/${commit}` : undefined
}

// Rule sources are scheme-free Git identities. Only build HTTPS links from a host and repository path.
export function repositoryUrl(source: string): string | undefined {
  const [host = '', ...path] = source.split('/')
  if (
    !hostName.test(host) ||
    path.length === 0 ||
    path.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        unsafePathCharacter.test(part),
    )
  ) {
    return undefined
  }
  return `https://${host}/${path.map(encodeURIComponent).join('/')}`
}
