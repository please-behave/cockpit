const repository =
  /^github\.com\/(?<owner>[A-Za-z0-9_.-]+)\/(?<name>[A-Za-z0-9_.-]+)$/u
const commitId = /^[0-9a-f]+$/iu
const dots = /^\.+$/u
const unsafePathCharacter = /[%\\?#\s]/u

function hasControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0)
    return code <= 0x1f || code === 0x7f
  })
}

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

/** The comparison of two commits of a verified repository, from the older to the newer one. */
export function compareUrl(
  repositoryValue: string,
  base: string,
  head: string,
): string | undefined {
  const url = githubRepositoryUrl(repositoryValue)
  return url && commitId.test(base) && commitId.test(head)
    ? `${url}/compare/${base}...${head}`
    : undefined
}

const addressedCommit =
  /^(?:commit|pull\/\d+\/(?:commits|changes))\/(?<commit>[0-9a-f]{40})$/iu
const addressedTag = /^releases\/tag\/(?<tag>.+)$/u

function decoded(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

/** What an address on GitHub names: a commit, a release tag or a repository; undefined for any other address. */
export function githubTarget(
  text: string,
): { repository: string; commit?: string; tag?: string } | undefined {
  const url = URL.parse(text.trim())
  if (url?.protocol !== 'https:' || url.host !== 'github.com') {
    return undefined
  }
  const [, owner = '', name = '', ...rest] = url.pathname
    .replace(/\/$/u, '')
    .split('/')
  const repositoryValue = `github.com/${owner}/${name.replace(/\.git$/u, '')}`
  if (!githubRepositoryUrl(repositoryValue)) {
    return undefined
  }
  const path = rest.join('/')
  const commit = addressedCommit.exec(path)?.groups?.commit?.toLowerCase()
  if (commit) {
    return { repository: repositoryValue, commit }
  }
  const tag = decoded(addressedTag.exec(path)?.groups?.tag ?? '')
  if (tag) {
    return { repository: repositoryValue, tag }
  }
  return path === '' ? { repository: repositoryValue } : undefined
}

const ownershipFiles = new Set([
  '.github/CODEOWNERS',
  'CODEOWNERS',
  'docs/CODEOWNERS',
])

/**
 * The ownership file of a verified repository on its default branch. The
 * branch is the one the overview entry reports for its head; without one the
 * target names `HEAD`. Only the paths of the overview contract yield a target.
 */
export function ownershipFileUrl(
  repositoryValue: string,
  branch: string | undefined,
  path: string | null | undefined,
): string | undefined {
  const url = githubRepositoryUrl(repositoryValue)
  if (!(url && path && ownershipFiles.has(path))) {
    return undefined
  }
  const ref = (branch && repositoryRelativePath(branch)) || 'HEAD'
  return `${url}/blob/${ref}/${repositoryRelativePath(path)}`
}

export interface RuleSourceLinks {
  repository?: string
  directory?: string
  definition?: string
}

function repositoryRelativePath(path: string): string | undefined {
  const parts = path.split('/')
  return parts.every(
    (part) =>
      part &&
      !dots.test(part) &&
      !unsafePathCharacter.test(part) &&
      !hasControlCharacter(part),
  )
    ? parts.map(encodeURIComponent).join('/')
    : undefined
}

/**
 * Link targets of a rule at its registering commit. The directory and the
 * definition need a validated GitHub source, a hexadecimal commit and a plain
 * repository-relative path.
 */
export function ruleSourceLinks(
  source: string,
  path: string,
  commit: string,
): RuleSourceLinks {
  const repositoryLink = githubRepositoryUrl(source)
  const encodedPath = repositoryRelativePath(path)
  if (!(repositoryLink && encodedPath && commitId.test(commit))) {
    return repositoryLink ? { repository: repositoryLink } : {}
  }
  const directory = `${repositoryLink}/tree/${commit}/${encodedPath}`
  return {
    repository: repositoryLink,
    directory,
    definition: `${repositoryLink}/blob/${commit}/${encodedPath}/rule.toml`,
  }
}
