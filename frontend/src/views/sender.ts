import { html } from 'lit'
import type { AuthMethod } from '../api/client'
import '../components/pb-status-pill'
import '../components/pb-tooltip'

export const authMethodLabels: Record<AuthMethod, string> = {
  api_key: 'API key',
  github_oidc: 'GitHub OIDC',
}

const selfAsserted =
  'The sender is self-asserted: an API key is not bound to the repository.'

export function compareAuthMethods(a: AuthMethod, b: AuthMethod) {
  return authMethodLabels[a].localeCompare(authMethodLabels[b])
}

/** The sender with its authentication where it is not GitHub OIDC, the usual one. */
export function unusualSenderCell(identity: string, authMethod: AuthMethod) {
  return authMethod === 'github_oidc'
    ? identity
    : senderCell(identity, authMethod)
}

/** The sender with its authentication; a run stored before it was recorded names none. */
export function senderCell(
  identity: string,
  authMethod: AuthMethod | null | undefined,
) {
  if (!authMethod) {
    return html`${identity} · <span class="muted">authentication not recorded</span>`
  }
  return authMethod === 'api_key'
    ? html`${identity} <pb-tooltip hint .description=${selfAsserted}>
        <pb-status-pill status="API key"></pb-status-pill>
      </pb-tooltip>`
    : html`${identity} · ${authMethodLabels[authMethod]}`
}
