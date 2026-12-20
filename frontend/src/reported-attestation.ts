import type { Summary } from './api/client'

export function attestationCommit({ commit, linked_commit }: Summary) {
  return commit ?? linked_commit
}

export function reportedSender({ sender, agent }: Summary): string {
  return agent ? `${sender}/${agent}` : sender
}

export function reportedExecutionPoint({ execution_points }: Summary): string {
  return execution_points.join(', ') || 'No execution point'
}
