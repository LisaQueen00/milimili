import { isTauri } from '@tauri-apps/api/core'
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification'

export async function requestNotificationPermission() {
  if (!isTauri()) {
    return 'unsupported'
  }

  if (await isPermissionGranted()) {
    return 'granted'
  }

  return requestPermission()
}

export function getNotificationPermissionError(
  permission: string,
): string {
  if (permission === 'unsupported') {
    return '当前客户端不支持系统通知'
  }

  return '请在系统设置中允许 milimili 发送通知'
}

export async function notifyMessage(
  title: string,
  body: string,
): Promise<void> {
  try {
    if (!isTauri()) return

    if (!(await isPermissionGranted())) return

    sendNotification({
      title,
      body,
    })
  } catch (error) {
    console.warn('Notification failed:', error)
  }
}
