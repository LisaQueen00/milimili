import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { Database, Trash2, RefreshCw } from 'lucide-react'
import { Button, IconButton } from '../../components/ui'
import { MilimiliDatabase } from '../../lib/storage/database'
import {
  getLocalHistoryStats,
  clearAllHistory,
  type LocalHistoryStats,
} from '../../lib/storage/history'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }

  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  }

  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function LocalStorageSettings({
  userId,
}: {
  userId: string
}) {
  const [stats, setStats] =
    useState<LocalHistoryStats | null>(null)

  const [usage, setUsage] =
    useState<StorageEstimate | null>(null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function refreshUsage() {
    try {
      if (navigator.storage?.estimate) {
        setUsage(await navigator.storage.estimate())
      }
    } catch {
      setUsage(null)
    }
  }

  useEffect(() => {
    const db = new MilimiliDatabase(userId)

    const subscription = liveQuery(
      () => getLocalHistoryStats(db),
    ).subscribe({
      next(value) {
        setStats(value)
        setError('')
      },
      error(err: unknown) {
        console.error('Storage statistics failed:', err)
        setError('无法读取本地存储统计')
      },
    })

    return () => {
      subscription.unsubscribe()
      db.close()
    }
  }, [userId])

  useEffect(() => {
    void navigator.storage?.estimate?.()
      .then(setUsage)
      .catch(() => setUsage(null))
  }, [])

  async function clearHistory() {
    if (busy || !stats) return

    const confirmed = window.confirm(
      '确定清空当前账号在此浏览器中保存的全部聊天记录吗？\n\n' +
      '此操作无法撤销，不影响其他设备及其他用户。',
    )

    if (!confirmed) return

    setBusy(true)
    setError('')
    setNotice('')

    const db = new MilimiliDatabase(userId)

    try {
      await clearAllHistory(db)
      setNotice('本地聊天记录已清空')
      await refreshUsage()
    } catch (err) {
      console.error('History cleanup failed:', err)
      setError('无法清空本地聊天记录')
    } finally {
      db.close()
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-xl bg-surface-variant p-5">
        <div className="flex items-center gap-3">
          <Database className="size-6 text-accent" />

          <div>
            <p className="text-sm text-muted">
              当前账号聊天数据
            </p>

            <h3 className="mt-1 text-2xl font-semibold">
              {stats
                ? formatBytes(stats.estimatedBytes)
                : '正在统计…'}
            </h3>
          </div>
        </div>

        {stats && (
          <div className="grid grid-cols-2 gap-4">
            {[
              ['本地消息', stats.messageCount],
              ['历史会话', stats.conversationCount],
              ['发送记录', stats.outgoingCount],
              ['待确认发送', stats.pendingCount],
              ['送达回执', stats.deliveryCount],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-sm text-muted">{label}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">
                  {value}
                </p>
              </div>
            ))}
          </div>
        )}

        <p className="text-xs text-muted">
          数据大小为消息及相关记录的 JSON 序列化估算值，
          不包含数据库索引等额外开销。
        </p>
      </div>

      <div className="space-y-3 rounded-xl bg-surface-variant p-5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">浏览器站点存储</h3>

          <IconButton
            title="刷新存储统计"
            onClick={() => void refreshUsage()}
          >
            <RefreshCw />
          </IconButton>
        </div>

        <p className="text-xl font-semibold">
          {usage?.usage !== undefined
            ? formatBytes(usage.usage)
            : '暂不可用'}
        </p>

        <p className="text-xs text-muted">
          浏览器报告的整个站点存储占用估算值，
          可能包含其他账号的数据及额外存储开销。
        </p>
      </div>

      <h2 className="font-semibold text-accent">
        本地历史管理
      </h2>

      <div className="space-y-3 rounded-xl bg-surface-variant p-5">
        <Button
          variant="ghost"
          className="w-full text-error"
          disabled={
            busy ||
            !stats ||
            (
              stats.messageCount === 0 &&
              stats.outgoingCount === 0 &&
              stats.deliveryCount === 0
            )
          }
          onClick={() => void clearHistory()}
        >
          <Trash2 size={18} />
          {busy ? '正在清理…' : '清空全部聊天记录'}
        </Button>

        <p className="text-xs text-muted">
          仅删除当前账号在本客户端保存的聊天记录、
          发送记录、送达回执及未读计数。
          会话关系与个人设置不受影响。
        </p>

        {notice && (
          <p role="status" className="text-sm text-accent">
            {notice}
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
    </div>
  )
}
