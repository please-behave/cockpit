import type { Summary } from './api/client'

export const agentLabel = 'Agent (as reported)'

/** Sender and agent are claims of the reporter: show them as plain text, labeled as reported. */
export function reportedBy({ sender, agent }: Summary): string {
  return agent
    ? `Sender ${sender} · ${agentLabel} ${agent}`
    : `Sender ${sender}`
}

export function executionPointsLabel({ execution_points }: Summary): string {
  return execution_points.join(', ') || 'No execution points'
}
