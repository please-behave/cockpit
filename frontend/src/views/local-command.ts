/** Checkpoints a developer can run by hand; a message at commit-msg comes only from the Git hook. */
const direct = ['check', 'pre-push', 'pre-commit']

/**
 * The command that repeats a checkpoint in a checkout, none where it would need more than the
 * checkpoint: a review at CI needs the commit to compare with, which nobody reported. AI reviews
 * that are not in question are left out of the run.
 */
export function localCommand(
  checkpoint: string,
  reviews: 'none' | 'beside' | 'asked',
) {
  if (
    !direct.includes(checkpoint) ||
    (reviews === 'asked' && checkpoint === 'check')
  ) {
    return
  }
  return `please run --at ${checkpoint}${reviews === 'beside' ? ' --checks-only' : ''}`
}

/** The command for one rule at the first checkpoint it ran at that can be repeated by hand. */
export function ruleCommand(
  kind: 'check' | 'review',
  checkpoints: readonly string[],
) {
  return direct
    .filter((checkpoint) => checkpoints.includes(checkpoint))
    .map((checkpoint) =>
      localCommand(checkpoint, kind === 'review' ? 'asked' : 'beside'),
    )
    .find((command) => command !== undefined)
}
