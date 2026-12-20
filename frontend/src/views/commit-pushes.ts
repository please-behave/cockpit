import { html, nothing } from 'lit'
import { runPath } from './evidence-address'
import type { CommitPush } from '../api/client'
import '../components/pb-commit-link'
import '../components/pb-status-pill'
import '../components/pb-relative-time'
import '../components/pb-tooltip'
import { counted } from '../line-breaks'
import { scoped } from '../scope'

type PushedCommit = CommitPush['commits'][number]
type RefUpdate = CommitPush['ref_updates'][number]

const attestationPath = (id: string) => runPath(id)

function runs({ runs: points }: PushedCommit) {
  if (points.length === 0) {
    return html` · <span class="muted">no linked runs</span>`
  }
  return points.map(
    ({ execution_point, count, not_passed }) =>
      html` · ${execution_point}: ${counted(count, count === 1 ? 'run' : 'runs')}${
        not_passed > 0 ? `, ${counted(not_passed, 'not passed')}` : nothing
      }`,
  )
}

function prePush(push: CommitPush) {
  if (!push.pre_push) {
    return html`<p>No pre-push run was reported for this push.</p>`
  }
  return html`<p><a href=${scoped(attestationPath(push.pre_push.id))}>Pre-push run</a>
    <pb-status-pill .status=${push.pre_push.overall}></pb-status-pill></p>`
}

function check({ check: tipCheck }: RefUpdate) {
  return tipCheck
    ? html`<a href=${scoped(attestationPath(tipCheck.id))}>Check</a>
      <pb-status-pill .status=${tipCheck.overall}></pb-status-pill>`
    : html`<span class="muted">no check yet</span>`
}

/**
 * The push records that contain a commit, newest first. A record lists the outgoing commits of a
 * pre-push run; Git reports no push result, so the remote may have rejected the push.
 */
export function commitPushes(
  repository: string,
  current: string,
  pushes: CommitPush[],
) {
  const commit = (hash: string) =>
    hash === current
      ? html`<pb-tooltip .description=${hash}><code>${hash.slice(0, 7)}</code></pb-tooltip> (this commit)`
      : html`<pb-commit-link .repository=${repository} .commit=${hash}></pb-commit-link>`
  return pushes.map(
    (push, index) => html`
      <section class="push" aria-labelledby="push-${index}">
        <h2 id="push-${index}">Push</h2>
        <p>Outgoing commits of a pre-push run by ${push.sender} · Reported
          <pb-relative-time .value=${push.received_at}></pb-relative-time></p>
        <p>Whether the remote accepted them is not recorded.</p>
        ${prePush(push)}
        <h3>Outgoing commits</h3>
        <ol>
          ${push.commits.map(
            (
              entry,
            ) => html`<li aria-current=${entry.commit === current ? 'true' : nothing}
              >${commit(entry.commit)}${runs(entry)}</li>`,
          )}
        </ol>
        ${
          push.truncated
            ? html`<p>The push had more outgoing commits than this record lists.</p>`
            : nothing
        }
        <h3>Reference updates</h3>
        <ul>
          ${push.ref_updates.map(
            (update) => html`<li><code>${update.ref}</code> · tip
              ${commit(update.new)} · ${check(update)}</li>`,
          )}
        </ul>
      </section>
    `,
  )
}
