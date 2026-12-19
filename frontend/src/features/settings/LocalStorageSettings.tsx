import { cleanupEstimate, usage as measure, clearFiles, kinds, type Kind } from '../../lib/storage/usage'
import { clearConversationHistory } from '../../lib/storage/history'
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
  userId, rooms,
}: {
  rooms:{id:string;displayName:string}[]
  userId: string
}) {
  const [error, setError] = useState('')
  const [room,setRoom]=useState('')
  const [kind,setKind]=useState<Kind>()
  const [summary,setSummary]=useState<Awaited<ReturnType<typeof measure>>>()
  useEffect(()=>{
    const db=new MilimiliDatabase(userId)
    const sub=liveQuery(()=>measure(db,room,kind)).subscribe({next:setSummary,error:()=>setError('无法统计附件')})
    return ()=>{sub.unsubscribe();db.close()}
  },[userId,room,kind])
  const [stats, setStats] =
    useState<LocalHistoryStats | null>(null)

  const [usage, setUsage] =
    useState<StorageEstimate | null>(null)

  const [busy, setBusy] = useState(false)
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

  async function clean(history:boolean){
    if(!summary||busy)return
    const scope=rooms.find(r=>r.id===room)?.displayName || room || '全部会话'
    const db=new MilimiliDatabase(userId)
    setBusy(true)
    setError('')
    try{
      const plan=await measure(db,room,history?undefined:kind)
      const message=history?'删除聊天记录及关联附件':'清理'+(kind??'全部类型')+'的已保存附件'
      if(!window.confirm(scope+' · '+message+'？预计可释放附件 '+formatBytes(plan.estimate)+
        (history?'，聊天正文约 '+formatBytes(plan.history):'')+'。清理后可能无法重新下载。'))return
      if(history)await clearConversationHistory(db,room)
      else await clearFiles(db,room,kind,plan.selected)
      setNotice('清理已登记，无其他引用的附件将在下次资源核对时回收')
    }catch{setError('清理失败，请稍后重试')}
    finally{db.close();setBusy(false)}
  }
  async function clearHistory() {
    if (busy || !stats) return

    const estimate=await cleanupEstimate(userId).catch(()=>null)
    if(!estimate){setError('无法估算清理范围');return}
    const confirmed = window.confirm(
      '确定清空当前账号在本设备上保存的全部聊天记录吗？\n\n' +
      estimate+'此操作无法撤销。',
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

      {summary&&<section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">本账号附件（去重）</h3>
          <span className="tabular-nums">{formatBytes(summary.physical)}</span>
        </div>
        <select aria-label="选择会话" className="w-full rounded-md bg-surface-variant p-2" value={room} onChange={e=>setRoom(e.target.value)}>
          <option value="">全部会话</option>
          {summary.rooms.map(id=><option value={id} key={id}>{rooms.find(r=>r.id===id)?.displayName??id}</option>)}
        </select>
        <div className="flex justify-between text-sm">聊天正文与消息属性（估算）<span>{formatBytes(summary.history)}</span></div>
        <div className="grid grid-cols-2 gap-2 text-sm">
          {kinds.map(k=><button key={k} aria-pressed={kind===k} className="flex flex-wrap justify-between gap-1 rounded-md bg-surface-variant p-2 aria-pressed:ring-2 aria-pressed:ring-accent"
            onClick={()=>setKind(k===kind?undefined:k)}>{k}<span>{formatBytes(summary.categories[k])}</span></button>)}
        </div>
        <p className="text-xs text-muted">分类按引用累计。预计释放量按本地索引去重，扣除共享、草稿与传输占用，不含临时文件和磁盘分配开销。</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" disabled={busy||!summary.selected.size} onClick={()=>clean(false)}>
            <Trash2 size={16}/>清理{kind??'全部附件'} · 预计释放 {formatBytes(summary.estimate)}
          </Button>
          {room&&<Button variant="ghost" className="text-error" disabled={busy} onClick={()=>clean(true)}><Trash2 size={16}/>清空本会话记录</Button>}
        </div>
      </section>}
      <div className="space-y-3 rounded-xl bg-surface-variant p-5">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">应用存储</h3>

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
          当前应用存储空间的整体占用估算值，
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
