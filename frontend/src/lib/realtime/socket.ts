import { io } from 'socket.io-client'
import { getServerUrl } from '../config/server'
import {
  getAuthMode,
  getSessionToken,
} from '../auth/session'

export const socket = io(getServerUrl(), {
  autoConnect: false,
  withCredentials: getAuthMode() === 'cookie',

  auth: (callback) => {
    if (getAuthMode() === 'bearer') {
      callback({
        token: getSessionToken(),
      })
    } else {
      callback({})
    }
  },

  reconnection: true,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
})