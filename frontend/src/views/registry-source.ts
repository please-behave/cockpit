import { html, nothing } from 'lit'
import type { RegisteredVersion } from '../api/client'
import { githubRepositoryUrl, ruleSourceLinks } from '../commit-link'
import '../components/pb-commit-link'
import '../components/pb-external-link'
import type { Fact } from '../components/pb-fact-strip'
import '../components/pb-tooltip'
import { repositoryReference } from '../components/repository-reference'

const digestPrefix = 7

/** Keeps the scheme and the start of the hash; the tooltip holds the full value. */
function shortDigest(digest: string) {
  const cut = digest.lastIndexOf(':') + 1
  return digest.slice(0, cut + digestPrefix)
}

type Registered = Pick<
  RegisteredVersion,
  'source' | 'path' | 'commit' | 'digest'
>

const shortCommit = (commit: string) => Array.from(commit).slice(0, 7).join('')

/** Where a registered rule or Rule Set lives: its repository and its directory at the registered commit. */
export function sourceFacts({ source, path, commit }: Registered): Fact[] {
  const links = ruleSourceLinks(source, path, commit)
  return [
    {
      term: 'Repository',
      description: html`${repositoryReference(source)}${
        links.repository
          ? html` <pb-external-link
            .href=${links.repository}
            text="GitHub"
            .description=${`Repository ${source}`}
          ></pb-external-link>`
          : nothing
      }`,
    },
    {
      term: 'Path',
      description: links.directory
        ? html`<pb-external-link
            .href=${links.directory}
            .text=${path}
            .description=${`Directory ${path} at commit ${shortCommit(commit)}`}
          ></pb-external-link>`
        : path,
    },
  ]
}

/** The file that defines a registered rule, at the registered commit. */
export function definitionFact({ source, path, commit }: Registered): Fact {
  const { definition } = ruleSourceLinks(source, path, commit)
  return {
    term: 'Definition',
    description: definition
      ? html`<pb-external-link
            .href=${definition}
            text="rule.toml"
            .description=${`rule.toml at commit ${shortCommit(commit)}`}
          ></pb-external-link>`
      : 'rule.toml',
  }
}

/** The commit a version was registered from and the digest of what was registered. */
export function contentFacts({ source, commit, digest }: Registered): Fact[] {
  return [
    {
      term: 'Commit',
      description: html`<pb-commit-link
        github-only
        .repository=${source}
        .commit=${commit}
      ></pb-commit-link>`,
    },
    {
      term: 'Digest',
      description: html`<pb-tooltip
        text-value
        .description=${digest}
        .visibleText=${shortDigest(digest)}
        >${shortDigest(digest)}</pb-tooltip
      >`,
    },
  ]
}

/** Who owns a rule, as registered, and where its repository takes reports of a problem. */
export function ownerFacts(owner: string | undefined, source: string): Fact[] {
  const repository = githubRepositoryUrl(source)
  if (owner === undefined && repository === undefined) {
    return []
  }
  return [
    {
      term: owner === undefined ? 'Contact' : 'Owner',
      description: html`${owner ?? nothing}${
        repository
          ? html` <pb-external-link
            .href=${`${repository}/issues`}
            text="Report a problem"
            .description=${`Issues of ${source}`}
          ></pb-external-link>`
          : nothing
      }`,
    },
  ]
}
