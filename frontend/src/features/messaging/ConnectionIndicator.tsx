import type { ConnectionStatus } from './useRealtime'

const labels: Record<ConnectionStatus, string> = {
  connecting: '正在连接',
  connected: '已连接',
  disconnected: '连接已断开',
  reconnecting: '正在重连',
  error: '连接失败',
}

export function ConnectionIndicator({
  status,
  error,
  reconnect,
}: {
  status: ConnectionStatus
  error: string
  reconnect: () => void
}) {
  const connected = status === 'connected'
  const retryable =
    status === 'error' || status === 'disconnected'

  return (
    <div
      role="status"
      title={error || labels[status]}
      className="flex items-center gap-2 px-4 pb-3 text-xs text-muted"
    >
      <span
        className={`size-2 shrink-0 rounded-full ${
          connected
            ? 'bg-emerald-500'
            : retryable
              ? 'bg-error'
              : 'animate-pulse bg-amber-500'
        }`}
      />

      <span>{labels[status]}</span>

      {retryable && (
        <button
          className="ml-auto text-accent hover:underline"
          onClick={reconnect}
        >
          重新连接
        </button>
      )}
    </div>
  )
}
