import { invoke, isTauri } from '@tauri-apps/api/core'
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
  const server=getServerUrl()
  const url = server+path
  if(token && path!=='/auth/login'){
    const target=new URL(url)
    if(target.origin!==server)throw Error('无效的服务端地址')
    const bytes=await new Request(url,options).arrayBuffer()
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
    const hash=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')
    const proof=await invoke<string>('client_proof',{
      server,token,method:(options.method??'GET').toUpperCase(),target:target.pathname+target.search,hash
    }).catch(reason=>{
      if(reason==='auth'||reason==='client_key_missing')throw new ApiError(401,'客户端授权失效，请重新登录')
      if(reason==='client_upgrade_required')throw new ApiError(400,'请升级服务端至 M6.7')
      throw new Error('客户端认证失败，请检查网络与系统凭据')
    })
    if(token!==getSessionToken()||server!==getServerUrl())throw Error('登录状态已改变')
    headers.set('Authorization','Bearer '+token)
    headers.set('X-Client-Proof',proof)
  }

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
