import { counted } from '../line-breaks'
import { type RepositoryState, repositoryStates } from '../repository-state'

export type Counts = Record<RepositoryState, number>

const are = (count: number) => (count === 1 ? 'is' : 'are')

/** A count bound to the word after it, so that a line never breaks between them. */
const bound = (count: number, word: string) => `${count}\u00a0${word}`

/** One sentence from the four counts; a part with zero is left out. */
export function verdict(counts: Counts): string {
  const total = repositoryStates.reduce((sum, state) => sum + counts[state], 0)
  const repositories = counted(
    total,
    total === 1 ? 'repository' : 'repositories',
  )
  const { 'to-fix': toFix, 'not-checked': notChecked } = counts
  const { 'in-order': inOrder, exempt } = counts
  if (toFix === 0 && notChecked === 0) {
    if (exempt === 0) {
      return `All ${repositories} ${are(total)} in order.`
    }
    if (inOrder === 0) {
      return `All ${repositories} ${are(total)} exempt.`
    }
    return `${bound(inOrder, 'of')} ${repositories} ${are(inOrder)} in order; ${bound(exempt, are(exempt))} exempt.`
  }
  const findings = [
    toFix > 0 && `${are(toFix)} to fix`,
    notChecked > 0 && `${are(notChecked)} not checked`,
  ].filter((part) => part !== false)
  const [firstCount, secondCount] = [toFix, notChecked].filter(
    (count) => count > 0,
  )
  let sentence = `${bound(firstCount ?? 0, 'of')} ${repositories} ${findings[0]}`
  if (secondCount !== undefined) {
    sentence += ` and ${bound(secondCount, findings[1] ?? '')}`
  }
  if (inOrder > 0 && exempt > 0) {
    return `${sentence}; ${bound(inOrder, are(inOrder))} in order and ${bound(exempt, 'exempt')}.`
  }
  if (inOrder > 0) {
    return `${sentence}; ${bound(inOrder, are(inOrder))} in order.`
  }
  if (exempt > 0) {
    return `${sentence}; ${bound(exempt, are(exempt))} exempt.`
  }
  return `${sentence}.`
}
