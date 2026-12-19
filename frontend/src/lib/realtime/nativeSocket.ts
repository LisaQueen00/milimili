import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

import { getServerUrl } from '../config/server'
import { getSessionToken } from '../auth/session'
import { socketProtocol } from '../crypto/compression'

import type { EncryptedEvent, MessageDeliveredEvent } from '../../types/message'

interface EventArgs {
    connect: []
    disconnect: [unknown]
    connect_error: [Error]
    reconnect_attempt: []
    'session:revoked': [unknown]
    'conversation:updated': [unknown]
    'conversation:event': [EncryptedEvent]
    'message:delivered': [MessageDeliveredEvent]
}

type Subscription = {
    [K in keyof EventArgs]: [event: K, listener: (...args: EventArgs[K]) => void]
}[keyof EventArgs]

interface NativeRealtimeEvent {
    connectionId: number
    event: string
    data: unknown
}

class EventDispatcher {
    private listeners = new Map<string, Set<(...args: unknown[]) => void>>()

    on(...[event, listener]: Subscription): this {
        let listeners = this.listeners.get(event)

        if (!listeners) {
            listeners = new Set()
            this.listeners.set(event, listeners)
        }

        listeners.add(listener as (...args: unknown[]) => void)

        return this
    }

    off(...[event, listener]: Subscription): this {
        this.listeners.get(event)?.delete(listener as (...args: unknown[]) => void)

        return this
    }

    dispatch(event: string, ...args: unknown[]): void {
        const listeners = this.listeners.get(event)

        if (!listeners) return

        for (const listener of [...listeners]) {
            listener(...args)
        }
    }
}

class NativeSocket extends EventDispatcher {
    connected = false
    active = false

    readonly io = new EventDispatcher()

    private connectionId = 0
    private connecting = false
    private listenerReady: Promise<unknown> | null = null
    private operation: Promise<void> = Promise.resolve()

    private ensureListener(): Promise<unknown> {
        if (!this.listenerReady) {
            this.listenerReady = listen<NativeRealtimeEvent>(
                'milimili:realtime',
                ({ payload }) => {
                    if (
                        payload.connectionId !== this.connectionId ||
                        !this.active
                    ) {
                        return
                    }

                    switch (payload.event) {
                        case 'reconnect_attempt':
                            this.connected = false
                            this.connecting = true
                            this.io.dispatch('reconnect_attempt')
                            break

                        case 'connect':
                            this.connected = true
                            this.connecting = false
                            this.dispatch('connect')
                            break

                        case 'disconnect':
                            this.connected = false
                            this.connecting = false
                            this.dispatch('disconnect', payload.data)
                            break

                        case 'connect_error':
                            this.connected = false
                            this.dispatch(
                                'connect_error',
                                new Error(
                                    typeof payload.data === 'string'
                                        ? payload.data
                                        : 'Realtime connection error',
                                ),
                            )
                            break

                        case 'session:revoked':
                            this.dispatch(
                                'session:revoked',
                                payload.data,
                            )
                            break

                        default:
                            this.dispatch(payload.event, payload.data)
                    }
                },
            ).catch((error) => {
                this.listenerReady = null
                throw error
            })
        }

        return this.listenerReady
    }

    connect(): this {
        if (this.connected || this.connecting) {
            return this
        }

        const token = getSessionToken()

        if (!token) {
            this.active = false

            this.dispatch(
                'connect_error',
                new Error('Missing session token'),
            )

            return this
        }

        this.active = true
        this.connecting = true

        const connectionId = ++this.connectionId

        this.operation = this.operation
            .then(async () => {
                if (connectionId !== this.connectionId) return

                await this.ensureListener()

                if (connectionId !== this.connectionId) return

                await invoke('realtime_connect', {
                    protocol: socketProtocol,
                    serverUrl: getServerUrl(),
                    token,
                    connectionId,
                })
            })
            .catch((error) => {
                if (connectionId !== this.connectionId) return

                this.active = false
                this.connected = false
                this.connecting = false

                this.dispatch(
                    'connect_error',
                    new Error(String(error)),
                )
            })

        return this
    }

    disconnect(): this {
        const wasConnected = this.connected

        ++this.connectionId

        this.active = false
        this.connected = false
        this.connecting = false

        this.operation = this.operation
            .then(async () => {
                await invoke('realtime_disconnect')
            })
            .catch(() => console.warn('Native socket disconnect failed'))

        if (wasConnected) {
            this.dispatch('disconnect', 'client disconnect')
        }

        return this
    }

    timeout(timeoutMs: number) {
        return {
            emitWithAck: async <T = unknown>(
                event: string,
                payload: unknown,
            ): Promise<T> => {
                if (!this.connected) {
                    throw new Error('Socket is not connected')
                }

                const connectionId = this.connectionId

                const result = await invoke<T>(
                    'realtime_emit_with_ack',
                    {
                        event,
                        payload,
                        timeoutMs,
                    },
                )

                if (connectionId !== this.connectionId) {
                    throw new Error('Socket connection changed')
                }

                return result
            },
        }
    }
}

export const nativeSocket = new NativeSocket()
