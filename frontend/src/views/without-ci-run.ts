import { html, nothing } from 'lit'
import '../components/pb-next-steps'

/** Why a commit has no CI run, what follows and the step that sends one; `stated` where the page already says that there is none. */
export function withoutCiRun(stated = false) {
  return html`<p>${stated ? nothing : 'No CI run is recorded for this commit. '}The usual causes: CI did not run for this
      commit, the run did not send its result, or the result names another commit. Once a CI run of
      this commit arrives, the verdict follows on the next read.</p>
    <pb-next-steps level="3" .steps=${['publish']}></pb-next-steps>`
}
