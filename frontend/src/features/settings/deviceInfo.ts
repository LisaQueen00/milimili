import type { SessionInfo } from '../../lib/api/auth'

export function getDeviceName(session: SessionInfo): string {
  if (session.device_name) return session.device_name

  const ua = session.user_agent ?? ''

  if (!ua) {
    return session.client_type === 'web'
      ? '网页客户端'
      : session.client_type
  }

  let browser = '未知浏览器'
  let os = '未知系统'

  if (/Edg(?:A|iOS)?\//i.test(ua)) {
    browser = 'Edge'
  } else if (/OPR\//i.test(ua)) {
    browser = 'Opera'
  } else if (/Firefox\/|FxiOS\//i.test(ua)) {
    browser = 'Firefox'
  } else if (/Chrome\/|CriOS\//i.test(ua)) {
    browser = 'Chrome'
  } else if (/Safari\//i.test(ua)) {
    browser = 'Safari'
  }

  if (/Windows NT/i.test(ua)) {
    os = 'Windows'
  } else if (/Android/i.test(ua)) {
    os = 'Android'
  } else if (/iPhone/i.test(ua)) {
    os = 'iPhone'
  } else if (/iPad/i.test(ua)) {
    os = 'iPad'
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    os = 'macOS'
  } else if (/Linux/i.test(ua)) {
    os = 'Linux'
  }

  return `${browser} · ${os}`
}

export function isMobileDevice(session: SessionInfo): boolean {
  return session.client_type === 'mobile' ||
    /Android|iPhone|iPad|Mobile/i.test(session.user_agent ?? '')
}
