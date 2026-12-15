export function notificationSupported(): boolean {
  return 'Notification' in window && window.isSecureContext
}

export async function requestNotificationPermission() {
  if (!notificationSupported()) return 'unsupported'

  if (Notification.permission !== 'default') {
    return Notification.permission
  }

  return Notification.requestPermission()
}

export function notifyMessage(
  title: string,
  body: string,
  conversationId: string,
) {
  if (
    !notificationSupported() ||
    Notification.permission !== 'granted'
  ) {
    return
  }

  const notification = new Notification(title, {
    body,
    tag: `milimili-${conversationId}`,
  })

  notification.onclick = () => {
    window.focus()
    notification.close()
  }
}
