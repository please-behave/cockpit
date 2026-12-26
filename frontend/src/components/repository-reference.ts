import { css, html, nothing, type TemplateResult } from 'lit'
import { repositoryPath } from '../views/router'
import { ownerName, shortName } from './pb-short-name'
import './pb-tooltip'
import { scoped } from '../scope'

export const repositoryReferenceStyles = css`
  @layer components {
    .repository-reference {
      --prefix-min-size: 1.5em;
      display: inline-flex;
      align-items: baseline;
      min-inline-size: 0;
      max-inline-size: 100%;
      white-space: nowrap;
    }

    .repository-reference pb-tooltip {
      flex: none;
      max-inline-size: 100%;
    }

    .repository-prefix + pb-tooltip {
      max-inline-size: calc(100% - var(--prefix-min-size));
    }

    .repository-prefix {
      display: inline-flex;
      min-inline-size: var(--prefix-min-size);
    }

    .repository-owner, .repository-reference a.repository-name {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .repository-reference a.repository-name {
      box-sizing: border-box;
      display: flex;
      max-inline-size: 100%;
    }

    .repository-name-head {
      min-inline-size: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .repository-name-tail { flex: none; }

    .repository-reference a:focus-visible {
      outline-offset: calc(-1 * var(--focus-offset));
    }
  }
`

const tailLength = 10

/** Cuts a long name in the middle so that its distinguishing end stays visible. */
function splitName(name: string) {
  const cut = Math.max(name.length - tailLength, tailLength)
  return [name.slice(0, cut), name.slice(cut)] as const
}

export function repositoryReference(
  repository: string,
  {
    preview,
    showOwner = true,
    withHost = false,
    linked = true,
    on,
  }: {
    preview?: TemplateResult
    showOwner?: boolean
    /** For a repository the overview may not hold, so the address has to name it in full. */
    withHost?: boolean
    /** Off for a deleted repository whose name, and so its address, leads to another one. */
    linked?: boolean
    /** A past day the page of the repository shows. */
    on?: string
  } = {},
) {
  const name = shortName(repository)
  const [head, tail] = splitName(name)
  const owner = showOwner ? ownerName(repository) : ''
  const prefix = owner ? `${owner}/` : ''
  return html`<span class="repository-reference">${
    owner
      ? html`<span class="repository-prefix" aria-hidden="true"><span class="repository-owner">${owner}</span>/</span>`
      : nothing
  }${
    linked
      ? html`<pb-tooltip
    external-trigger clipping-selector=".repository-owner" ?text-value=${!preview} ?interactive=${Boolean(preview)} .description=${repository}
    .visibleText=${prefix + name}>
    <a class="repository-name" data-route href=${scoped(repositoryPath(repository, withHost, { on }))} aria-label=${repository}><span class="repository-name-head">${head}</span><span class="repository-name-tail">${tail}</span></a>
    ${preview ?? nothing}
  </pb-tooltip>`
      : html`<pb-tooltip text-value .description=${repository}
          .visibleText=${prefix + name}><pb-short-name .value=${repository}></pb-short-name></pb-tooltip>`
  }</span>`
}
