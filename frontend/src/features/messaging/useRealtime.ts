import { useEffect, useState } from 'react'
import { socket } from '../../lib/realtime/socket'

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'reconnecting'
  | 'error'

export function useRealtime(currentUserId: string) {
  const [status, setStatus] =
    useState<ConnectionStatus>('connecting')
  const [error, setError] = useState('')

  useEffect(() => {
    function onConnect() {
      setStatus('connected')
      setError('')
    }

    function onDisconnect() {
      setStatus(
        socket.active ? 'reconnecting' : 'disconnected',
      )
    }

    function onConnectError(err: Error) {
      setStatus(socket.active ? 'reconnecting' : 'error')
      setError(err.message)
    }

    function onReconnectAttempt() {
      setStatus('reconnecting')
    }

    socket.on('connect', onConnect)
    socket.on('disconnect', onDisconnect)
    socket.on('connect_error', onConnectError)
    socket.io.on('reconnect_attempt', onReconnectAttempt)

    socket.connect()

    return () => {
      socket.off('connect', onConnect)
      socket.off('disconnect', onDisconnect)
      socket.off('connect_error', onConnectError)
      socket.io.off('reconnect_attempt', onReconnectAttempt)

      socket.disconnect()
    }
  }, [currentUserId])

  function reconnect() {
    setStatus('connecting')
    setError('')
    socket.connect()
  }

  return {
    status,
    error,
    reconnect,
  }
}
