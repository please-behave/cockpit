import { css, html, LitElement, nothing } from 'lit'
import {
  readRegistryPages,
  registeredRules,
  registeredRuleSets,
  releases,
  repositoryOverview,
} from '../api/client'
import { githubTarget } from '../commit-link'
import { scoped } from '../scope'
import { controlStyles } from '../styles/controls'
import { textStyles } from '../styles/text'
import { releasePath } from '../views/evidence-address'
import {
  commitPath,
  repositoryPath,
  rulePath,
  ruleSetPath,
} from '../views/router'

/** One page "Go to" can open: what it is called and where it is. */
interface GoToEntry {
  label: string
  /** Further words that match, such as the identifier of a rule. */
  terms: string[]
  href: string
}

interface GoToGroup {
  kind: string
  entries: GoToEntry[]
}

/** What "Go to" searches: the reads the cockpit already has, through the cache. */
type GoToIndex = GoToGroup[]

/** At most this many matches of each kind are suggested. */
const perKind = 5

const tagLike = /^v?\d+(?:[.\-+]\w+)*$/iu

/** Whether a text looks like a release tag, such as 2.0 or v1.4.2. */
function looksLikeTag(text: string) {
  return tagLike.test(text.trim())
}

/** The entries of each kind whose label or terms contain the text, ignoring case; kinds without a match are left out. */
function goToMatches(index: GoToIndex, text: string): GoToGroup[] {
  const needle = text.trim().toLowerCase()
  if (!needle) {
    return []
  }
  return index.flatMap(({ kind, entries }) => {
    const matching = entries
      .filter((entry) =>
        [entry.label, ...entry.terms].some((value) =>
          value.toLowerCase().includes(needle),
        ),
      )
      .slice(0, perKind)
    return matching.length > 0 ? [{ kind, entries: matching }] : []
  })
}

/** The spelling of a repository that the overview holds, or the given one. */
function knownRepository(index: GoToIndex, repository: string) {
  const name = repository.toLowerCase()
  return (
    index
      .find(({ kind }) => kind === 'Repositories')
      ?.entries.find(({ label }) => label.toLowerCase() === name)?.label ??
    repository
  )
}

const releaseEntry = (repository: string, version: string): GoToEntry => ({
  label: `${version} of ${repository}`,
  terms: [version],
  href: releasePath(repository, version, true),
})

/** The page of the cockpit for a pasted GitHub address of a commit, a release or a repository. */
function addressedPage(index: GoToIndex, text: string): GoToGroup[] {
  const target = githubTarget(text)
  if (!target) {
    return []
  }
  const repository = knownRepository(index, target.repository)
  const { commit, tag } = target
  if (commit !== undefined) {
    return [
      {
        kind: 'Commits',
        entries: [
          {
            label: `${commit.slice(0, 7)} of ${repository}`,
            terms: [],
            href: commitPath(repository, commit),
          },
        ],
      },
    ]
  }
  if (tag !== undefined) {
    return [{ kind: 'Releases', entries: [releaseEntry(repository, tag)] }]
  }
  return goToMatches(index, repository).filter(
    ({ kind }) => kind === 'Repositories',
  )
}

const namedVersion = /^(?<name>\S+)\s+(?<version>\S*\d\S*)$/u

/** The releases that "repository version" names, also those that are not the latest of their repository. */
function namedReleases(index: GoToIndex, text: string): GoToEntry[] {
  const { name, version } = namedVersion.exec(text.trim())?.groups ?? {}
  if (!(name && version)) {
    return []
  }
  const wanted = `/${name.toLowerCase()}`
  return (index.find(({ kind }) => kind === 'Repositories')?.entries ?? [])
    .filter(({ label }) => `/${label.toLowerCase()}`.endsWith(wanted))
    .slice(0, perKind)
    .map(({ label }) => releaseEntry(label, version))
}

/** What the field suggests for a text: the page of a pasted address, else the matches by name. */
function suggestionsFor(index: GoToIndex, text: string): GoToGroup[] {
  const addressed = addressedPage(index, text)
  if (addressed.length > 0) {
    return addressed
  }
  const named = namedReleases(index, text)
  return [
    ...goToMatches(index, text),
    ...(named.length > 0 ? [{ kind: 'Releases', entries: named }] : []),
  ]
}

const uniqueBy = <T>(values: readonly T[], key: (value: T) => string) => [
  ...new Map(values.map((value) => [key(value), value])).values(),
]

/** Reads what "Go to" searches; a read that fails leaves its kind out. */
async function readGoToIndex(signal: AbortSignal): Promise<GoToIndex> {
  const kept = <T>(read: Promise<T>) =>
    read.catch(() => undefined) as Promise<T | undefined>
  const [overview, rules, ruleSets, latest] = await Promise.all([
    kept(repositoryOverview(signal)),
    kept(readRegistryPages(registeredRules, signal)),
    kept(readRegistryPages(registeredRuleSets, signal)),
    kept(releases(null, signal)),
  ])
  const identity = ({
    source,
    path,
    id,
  }: {
    source: string
    path: string
    id: string
  }) => JSON.stringify([source, path, id])
  return [
    {
      kind: 'Repositories',
      entries: (overview?.repositories ?? []).map(({ repository }) => ({
        label: repository,
        terms: [],
        href: repositoryPath(repository),
      })),
    },
    {
      kind: 'Rules',
      entries: uniqueBy(rules ?? [], identity).map((rule) => ({
        label: rule.name ? `${rule.name} (${rule.id})` : rule.id,
        terms: [rule.id],
        href: rulePath(rule),
      })),
    },
    {
      kind: 'Rule Sets',
      entries: uniqueBy(ruleSets ?? [], identity).map((set) => ({
        label: set.name ? `${set.name} (${set.id})` : set.id,
        terms: [set.id],
        href: ruleSetPath(set),
      })),
    },
    {
      kind: 'Releases',
      entries: (latest ?? []).map(({ repository, version }) =>
        releaseEntry(repository, version),
      ),
    },
  ]
}

let nextId = 0

/**
 * The field "Go to" of the header: suggests repositories, rules, Rule Sets and release tags as the
 * viewer types, grouped by kind; Enter opens the chosen or the first match. A pasted GitHub address
 * leads to its page here and is requested from nowhere.
 */
export class GoTo extends LitElement {
  static override properties = {
    text: { state: true },
    index: { state: true },
    active: { state: true },
    open: { state: true },
  }

  static override styles = [
    controlStyles,
    textStyles,
    css`
      @layer components {
        :host {
          position: relative;
          display: block;
          min-inline-size: 0;
          white-space: normal;
        }

        label { display: flex; align-items: center; gap: var(--space-2); }
        input { inline-size: 100%; min-inline-size: 0; box-sizing: border-box; }

        .list {
          position: absolute;
          z-index: 10;
          inset-inline: 0;
          inset-block-start: calc(100% + var(--space-1));
          box-sizing: border-box;
          min-inline-size: min(22rem, 100vw - 2 * var(--space-2));
          max-block-size: 70vh;
          overflow: auto;
          margin: 0;
          padding: var(--space-2);
          border: 1px solid var(--border-subtle);
          border-radius: var(--radius-control);
          background: var(--surface-raised);
          box-shadow: var(--elevation-panel);
          overflow-wrap: anywhere;
        }

        .group { margin: 0; padding: 0; list-style: none; }
        .group + .group { margin-block-start: var(--space-2); }
        .kind { margin: 0 0 var(--space-1); color: var(--text-muted); font-size: var(--type-meta); }

        a {
          display: block;
          padding: var(--space-1) var(--space-2);
          border-radius: var(--radius-control);
          color: inherit;
        }

        a[aria-selected='true'], a:hover { background: var(--surface-hover); }
        p { margin: 0; }

        .assistive {
          position: absolute;
          inline-size: 1px;
          block-size: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }
      }
    `,
  ]

  declare text: string
  declare index: GoToIndex | undefined
  declare active: number
  declare open: boolean
  private readonly listId = `go-to-${nextId++}`
  private request: AbortController | undefined

  constructor() {
    super()
    this.text = ''
    this.index = undefined
    this.active = -1
    this.open = false
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    this.request?.abort()
  }

  private load() {
    if (this.index !== undefined || this.request) {
      return
    }
    const request = new AbortController()
    this.request = request
    readGoToIndex(request.signal).then(
      (index) => {
        this.index = index
      },
      () => {
        this.index = []
      },
    )
  }

  private get suggestions() {
    return suggestionsFor(this.index ?? [], this.text)
  }

  private get links() {
    return [
      ...(this.shadowRoot?.querySelectorAll<HTMLAnchorElement>('.list a') ??
        []),
    ]
  }

  private readonly input = (event: InputEvent) => {
    this.text = (event.target as HTMLInputElement).value
    this.active = -1
    this.open = this.text.trim() !== ''
  }

  private readonly keydown = (event: KeyboardEvent) => {
    const count = this.suggestions.reduce(
      (sum, { entries }) => sum + entries.length,
      0,
    )
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (count > 0) {
        this.open = true
        const step = event.key === 'ArrowDown' ? 1 : -1
        this.active = (this.active + step + count) % count
      }
    } else if (event.key === 'Escape') {
      this.open = false
      this.active = -1
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const link = this.links[Math.max(this.active, 0)]
      if (link) {
        this.choose()
        link.click()
      }
    }
  }

  /** Closes the list and empties the field once a page is chosen. */
  private readonly choose = () => {
    this.open = false
    this.active = -1
    this.text = ''
  }

  private readonly leave = (event: FocusEvent) => {
    if (!this.shadowRoot?.contains(event.relatedTarget as Node | null)) {
      this.open = false
    }
  }

  private list() {
    if (!this.open) {
      return nothing
    }
    if (this.index === undefined) {
      return html`<div class="list" role="status">Loading…</div>`
    }
    const groups = this.suggestions
    if (groups.length === 0) {
      return html`<div class="list" role="status">
        <p>Nothing found for ${this.text.trim()}.</p>
        ${
          looksLikeTag(this.text)
            ? html`<p class="muted">Alone, a release tag is found only among the latest release of each repository. For an older one, type the repository and the tag.</p>`
            : nothing
        }
      </div>`
    }
    let position = 0
    return html`<div class="list" id=${this.listId} role="listbox" aria-label="Pages to go to">
      ${groups.map(
        ({
          kind,
          entries,
        }) => html`<ul class="group" role="group" aria-label=${kind}>
          <li class="kind" role="presentation">${kind}</li>
          ${entries.map((entry) => {
            const index = position++
            return html`<li role="presentation"><a data-route role="option" tabindex="-1"
              id=${`${this.listId}-${index}`} aria-selected=${index === this.active ? 'true' : 'false'}
              href=${scoped(entry.href)} @click=${this.choose}>${entry.label}</a></li>`
          })}
        </ul>`,
      )}
    </div>`
  }

  override render() {
    const expanded = this.open && this.suggestions.length > 0
    return html`<label>
        <span class="assistive">Go to</span>
        <input type="search" placeholder="Go to…" autocomplete="off"
          role="combobox" aria-autocomplete="list" aria-expanded=${expanded ? 'true' : 'false'}
          aria-controls=${this.listId}
          aria-activedescendant=${this.active >= 0 ? `${this.listId}-${this.active}` : nothing}
          .value=${this.text} @focus=${this.load} @input=${this.input}
          @keydown=${this.keydown} @blur=${this.leave}>
      </label>
      ${this.list()}`
  }
}

customElements.define('pb-go-to', GoTo)
