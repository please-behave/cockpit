import './components/app'
import { readTimeZone } from './time-zone'

/** A slow ledger does not keep the page blank for longer, in milliseconds. */
const startLimit = 3000

/** The address already decides by the calendar day, so the app starts once the time zone is known. */
async function start() {
  try {
    await readTimeZone(AbortSignal.timeout(startLimit))
  } catch {
    // The first view reads it again and shows the failure with a retry.
  }
  document.body.append(document.createElement('pb-app'))
}

void start()
