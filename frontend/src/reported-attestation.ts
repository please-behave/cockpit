import type { Summary } from './api/client'

export function attestationCommit({ commit, linked_commit }: Summary) {
  return commit ?? linked_commit
}

export function reportedSender({ sender, agent }: Summary): string {
  return agent ? `${sender}/${agent}` : sender
}

/** The name of a checkpoint; the ledger calls the one of the CI run check. */
export function checkpointName(point: string) {
  return point === 'check' ? 'CI' : point
}

export function reportedCheckpoints({
  execution_points,
}: Pick<Summary, 'execution_points'>): string {
  return execution_points.map(checkpointName).join(', ') || 'No checkpoint'
}
