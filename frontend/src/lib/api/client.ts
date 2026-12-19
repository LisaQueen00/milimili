import { isTauri } from '@tauri-apps/api/core'
import { fetch as nativeFetch } from '@tauri-apps/plugin-http'

import { getServerUrl } from '../config/server'
import { getSessionToken } from '../auth/session'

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

export async function apiResponse(
  path: string,
  options: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(options.headers)

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const token = getSessionToken()
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const url = `${getServerUrl()}${path}`

  const requestOptions: RequestInit = {
    ...options,
    headers,
    credentials: 'omit',
  }

  const useNativeTransport = isTauri()

  if (useNativeTransport) {
    headers.set('Origin', '')
  }

  const response = useNativeTransport
    ? await nativeFetch(url, {
      ...requestOptions,
      maxRedirections: 0,
    })
    : await fetch(url, requestOptions)

  return response
}

export async function apiRequest<T>(path:string, options:RequestInit={}):Promise<T>{
  const response=await apiResponse(path,options)
  const data = await response.json().catch(() => null)

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.detail ?? response.statusText,
    )
  }

  return data as T
}
