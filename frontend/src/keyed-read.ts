import { readFresh } from './api/client'
import type { ReactiveController, ReactiveControllerHost } from 'lit'

/** The state of one read of a block: nothing to read, loading, failed or its value. */
export type ReadState<T> =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'loaded'; value: T }

/**
 * One read of a block of a page that runs again only when its key changes, so a block loads,
 * fails and retries apart from the rest of the page. A refresh of the page reads it again (REQ-0020).
 */
export class KeyedRead<T> implements ReactiveController {
  state: ReadState<T> = { kind: 'idle' }
  private key: string | undefined
  private reader: ((signal: AbortSignal) => Promise<T>) | undefined
  private request: AbortController | undefined

  constructor(private readonly host: ReactiveControllerHost) {
    host.addController(this)
  }

  /** Reads with `reader` when `key` differs from the last one; an undefined key reads nothing. */
  follow(key: string | undefined, reader: (signal: AbortSignal) => Promise<T>) {
    this.reader = key === undefined ? undefined : reader
    if (key === this.key) {
      return
    }
    this.key = key
    this.start()
  }

  readonly retry = () => {
    this.start()
    this.host.requestUpdate()
  }

  /**
   * Reads again and keeps the value shown until the new one arrives; `fresh` bypasses the server's cache.
   * Answers whether the block holds what a read after the refresh gave.
   */
  async refresh(fresh: boolean): Promise<boolean> {
    const { reader, state } = this
    if (reader === undefined || (state.kind === 'loading' && !fresh)) {
      return true
    }
    this.request?.abort()
    const request = new AbortController()
    if (fresh) {
      readFresh(request.signal)
    }
    this.request = request
    try {
      const value = await reader(request.signal)
      this.settle(request, { kind: 'loaded', value })
      return true
    } catch {
      if (this.state.kind !== 'loaded') {
        this.settle(request, { kind: 'failed' })
      }
      return request.signal.aborted
    }
  }

  hostDisconnected() {
    this.request?.abort()
    this.key = undefined
    this.state = { kind: 'idle' }
  }

  private start() {
    this.request?.abort()
    const reader = this.reader
    if (reader === undefined) {
      this.state = { kind: 'idle' }
      return
    }
    const request = new AbortController()
    this.request = request
    this.state = { kind: 'loading' }
    reader(request.signal).then(
      (value) => this.settle(request, { kind: 'loaded', value }),
      () => this.settle(request, { kind: 'failed' }),
    )
  }

  private settle(request: AbortController, state: ReadState<T>) {
    if (!request.signal.aborted) {
      this.state = state
      this.host.requestUpdate()
    }
  }
}
