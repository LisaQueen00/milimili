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

  const response = await fetch(
    `${getServerUrl()}${path}`,
    {
      ...options,
      headers,
      credentials: authMode === 'cookie'
        ? 'include'
        : 'omit',
    },
  )

  const data = await response.json().catch(() => null)

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.detail ?? response.statusText,
    )
  }

  return data as T
}