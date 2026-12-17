import { html, render } from 'lit'
import { statusPillLabels } from '../../tools/preview/fixtures.mjs'
import './components/pb-status-pill'

const tbody = document.querySelector('tbody')
if (!tbody) {
  throw new Error('The preview page has no tbody element')
}
render(
  statusPillLabels.map(
    (status) => html`
  <tr>
    <td><pb-status-pill status=${status}></pb-status-pill></td>
  </tr>
`,
  ),
  tbody,
)
