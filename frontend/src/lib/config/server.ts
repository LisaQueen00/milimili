const STORAGE_KEY = 'milimili.server.url'

const DEFAULT_SERVER_URL =
  import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'

export function normalizeServerUrl(value: string): string {
  const url = new URL(value.trim())

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('服务器地址必须使用 HTTP 或 HTTPS')
  }

  if (
    url.protocol === 'http:' &&
    url.hostname !== 'localhost' &&
    url.hostname !== '127.0.0.1'
  ) {
    throw new Error('远程服务器必须使用 HTTPS')
  }

  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new Error('请输入完整的服务器根地址')
  }

  return url.origin
}

const ACTIVE_SERVER_URL = normalizeServerUrl(
  localStorage.getItem(STORAGE_KEY) ?? DEFAULT_SERVER_URL,
)

export function getServerUrl(): string {
  return ACTIVE_SERVER_URL
}

export function setServerUrl(value: string): void {
  const url = normalizeServerUrl(value)

  localStorage.setItem(STORAGE_KEY, url)
}