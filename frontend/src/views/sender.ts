import { html } from 'lit'
import type { AuthMethod } from '../api/client'
import '../components/pb-status-pill'
import '../components/pb-tooltip'

export const authMethodLabels: Record<AuthMethod, string> = {
  api_key: 'API key',
  github_oidc: 'GitHub OIDC',
}

const sentWithKey =
  'Sent with an API key, the usual way outside GitHub Actions. The key proves the sender, but not the repository it names.'

export function compareAuthMethods(a: AuthMethod, b: AuthMethod) {
  return authMethodLabels[a].localeCompare(authMethodLabels[b])
}

/** The sender, with its authentication only where it is not GitHub OIDC, the usual one. */
export function senderCell(
  identity: string,
  authMethod: AuthMethod | null | undefined,
) {
  if (authMethod === 'github_oidc') {
    return identity
  }
  return authMethod === 'api_key'
    ? html`${identity} <pb-tooltip hint .description=${sentWithKey}>
        <pb-status-pill status="API key"></pb-status-pill>
      </pb-tooltip>`
    : html`${identity} · <span class="muted">authentication not recorded</span>`
}
