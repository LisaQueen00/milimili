import { activeAccount } from '../crypto/envelope'
import { io } from 'socket.io-client'
import { isTauri } from '@tauri-apps/api/core'

import { getServerUrl } from '../config/server'
import {
  getAuthMode,
  getSessionToken,
} from '../auth/session'

import { nativeSocket } from './nativeSocket'

const useNativeTransport =
  isTauri() && getAuthMode() === 'bearer'

const webSocket = io(getServerUrl(), {
  autoConnect: false,
  withCredentials: getAuthMode() === 'cookie',

  auth: (callback) => {
    if (getAuthMode() === 'bearer') {
      callback({
        token: getSessionToken(), protocol_version: 2, account: activeAccount(),
      })
    } else {
      callback({ protocol_version: 2, account: activeAccount() })
    }
  },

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