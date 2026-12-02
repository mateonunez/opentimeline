import { EventEmitter, once } from 'node:events'
import { askWakeChannel, type Principal } from '@opentimeline/events'
import type pg from 'pg'

/** A wake signal is a hint. Only the durable claim operation may deliver a question. */
export function createAskWake(pool: pg.Pool) {
  const events = new EventEmitter().setMaxListeners(0)
  let closed = false
  let disconnect: (() => void) | undefined
  let connection: AbortSignal | undefined
  let connecting: Promise<AbortSignal | undefined> | undefined

  async function listen(): Promise<AbortSignal | undefined> {
    if (closed || pool.options.max === 1) return
    const client = await pool.connect().catch(() => undefined)
    if (!client) return
    const lifetime = new AbortController()
    const notify = ({ channel, payload }: pg.Notification) => {
      if (channel === askWakeChannel && payload) events.emit(`ask:${payload}`)
    }
    const stop = () => {
      if (lifetime.signal.aborted) return
      lifetime.abort()
      disconnect = undefined
      connection = undefined
      client.removeListener('notification', notify)
      client.release(true)
    }
    disconnect = stop
    client.once('error', stop)
    client.once('end', stop)
    client.on('notification', notify)
    try {
      if (!closed) await client.query(`LISTEN ${askWakeChannel}`)
      if (!closed && !lifetime.signal.aborted) {
        connection = lifetime.signal
        return connection
      }
    } catch {
      // The next claim still reads the queue, and future requests may reconnect.
    }
    stop()
  }

  return {
    async subscribe(principal: Principal, waitMs: number, signal: AbortSignal) {
      if (signal.aborted || closed) return
      if (!connection)
        connecting ??= listen().finally(() => {
          connecting = undefined
        })
      const live = connection ?? (await connecting)
      if (!live || live.aborted || signal.aborted) return
      const key = `ask:${principal.organization.id}:${principal.actor.id}`
      const cancel = new AbortController()
      const wake = once(events, key, {
        signal: AbortSignal.any([signal, live, cancel.signal, AbortSignal.timeout(waitMs)]),
      }).then(
        () => true,
        () => false,
      )
      return { wake, cancel: () => cancel.abort() }
    },
    close() {
      closed = true
      disconnect?.()
    },
  }
}
