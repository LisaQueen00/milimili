import { isTauri } from '@tauri-apps/api/core'
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification'

import * as browser from './browser'

export async function requestNotificationPermission() {
  if (!isTauri()) {
    return browser.requestNotificationPermission()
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

  return isTauri()
    ? '请在系统设置中允许 milimili 发送通知'
    : '请在浏览器设置中允许消息通知'
}

export async function notifyMessage(
  title: string,
  body: string,
  conversationId: string,
): Promise<void> {
  try {
    if (!isTauri()) {
      browser.notifyMessage(title, body, conversationId)
      return
    }

    if (!(await isPermissionGranted())) return

    sendNotification({
      title,
      body,
    })
  } catch (error) {
    console.warn('Notification failed:', error)
  }
}