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

export function senderDetail(identity: string, authMethod: AuthMethod) {
  return html`
    <div>${identity}</div>
    ${
      authMethod === 'api_key'
        ? html`<div><pb-status-pill status="API key"></pb-status-pill></div>
        <div>${selfAsserted}</div>`
        : html`<div>${authMethodLabels[authMethod]}</div>`
    }
  `
}

export function senderCell(identity: string, authMethod: AuthMethod) {
  return authMethod === 'api_key'
    ? html`${identity} <pb-tooltip hint .description=${selfAsserted}>
        <pb-status-pill status="API key"></pb-status-pill>
      </pb-tooltip>`
    : html`${identity} · ${authMethodLabels[authMethod]}`
}
