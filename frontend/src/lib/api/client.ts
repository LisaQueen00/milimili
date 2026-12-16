import { isTauri } from '@tauri-apps/api/core'
import { fetch as nativeFetch } from '@tauri-apps/plugin-http'

import { getServerUrl } from '../config/server'
import {
  getAuthMode,
  getSessionToken,
} from '../auth/session'

export class ApiError extends Error {
  readonly status: number
  readonly detail: unknown

  constructor(status: number, detail: unknown) {
    super(typeof detail === 'string' ? detail : `HTTP ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers)
  const authMode = getAuthMode()

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  if (authMode === 'bearer') {
    const token = getSessionToken()

    if (token) {
      headers.set('Authorization', `Bearer ${token}`)
    }
  }

  const url = `${getServerUrl()}${path}`

  const requestOptions: RequestInit = {
    ...options,
    headers,
    credentials: authMode === 'cookie'
      ? 'include'
      : 'omit',
  }

  const useNativeTransport =
    isTauri() && authMode === 'bearer'

  if (useNativeTransport) {
    headers.set('Origin', '')
  }

  const response = useNativeTransport
    ? await nativeFetch(url, {
      ...requestOptions,
      maxRedirections: 0,
    })
    : await fetch(url, requestOptions)

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.detail ?? response.statusText,
    )
  }

  return data as T
}