import type { Summary } from './api/client'

export const senderLabel = 'Sender (as reported)'

export function reportedSender({ sender, agent }: Summary): string {
  return agent ? `${sender}/${agent}` : sender
}

export function executionPointsLabel({ execution_points }: Summary): string {
  return execution_points.join(', ') || 'No execution points'
}
