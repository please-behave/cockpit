import { versionedName } from '../components/pb-rule-set-chip'
import { css, html, nothing } from 'lit'
import { live } from 'lit/directives/live.js'
import { compareVersions, newestVersion } from '../version-order'

interface Version {
  version: string
  registered_at: string
}

const optionTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
})

export const versionSelectorStyles = css`
  @layer components {
    .version-field {
      display: flex;
      flex-direction: column;
      align-items: start;
      gap: var(--space-1);
    }

    .version-field select {
      max-inline-size: 100%;
    }
  }
`

export function selectedVersion<T extends Version>(
  versions: T[] | undefined,
  requested: string | null,
) {
  return (
    versions?.find((version) => version.version === requested) ??
    newestVersion(versions)
  )
}

/** The title of a registered page: its name alone, and the version too where the address asks for one. */
export function titleOf(
  { name, id, version }: { name?: string | null; id: string; version: string },
  requested: string | null,
) {
  return versionedName(name || id, requested === null ? undefined : version)
}

export function versionSelector(
  host: HTMLElement,
  versions: Version[],
  selected: Version,
) {
  if (versions.length < 2) {
    return nothing
  }
  const latest = newestVersion(versions)
  return html`<label class="version-field">
    Version
    <select @change=${(event: Event) => {
      const select = event.currentTarget as HTMLSelectElement
      host.dispatchEvent(
        new CustomEvent('version-change', { detail: select.value }),
      )
    }}>
      ${versions
        .slice()
        .sort((a, b) => compareVersions(b.version, a.version))
        .map((version) => {
          const date = new Date(version.registered_at)
          const time = Number.isNaN(date.getTime())
            ? version.registered_at
            : optionTime.format(date)
          const label = `${version.version} · ${time}${version === latest ? ' · Latest' : ''}`
          return html`<option value=${version.version} .selected=${live(version === selected)}>${label}</option>`
        })}
    </select>
  </label>`
}
