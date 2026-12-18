import { socketProtocol } from '../crypto/compression'
import { activeAccount } from '../crypto/envelope'
import { io } from 'socket.io-client'
import { isTauri } from '@tauri-apps/api/core'

import { getServerUrl } from '../config/server'
import { getSessionToken } from '../auth/session'

import { nativeSocket } from './nativeSocket'

const useNativeTransport = isTauri()

// Browser transport for UI development and integration tests.
const webSocket = io(getServerUrl(), {
  autoConnect: false,
  withCredentials: false,
  auth: (callback) => callback({
    token: getSessionToken(), protocol_version: socketProtocol, account: activeAccount(),
  }),
  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
})

export const socket = useNativeTransport
  ? nativeSocket
  : webSocket

export async function emitWithAck<T>(
  event: string,
  payload: unknown,
  timeoutMs = 10000,
): Promise<T> {
  if (!socket.connected) {
    throw new Error('Socket is not connected')
  }

  if (useNativeTransport) {
    return nativeSocket
      .timeout(timeoutMs)
      .emitWithAck<T>(event, payload)
  }

  return webSocket
    .timeout(timeoutMs)
    .emitWithAck(event, payload)
}
