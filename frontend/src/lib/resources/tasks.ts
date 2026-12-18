import { invoke, isTauri } from '@tauri-apps/api/core'
import { getSessionToken } from '../auth/session'
import { getServerUrl } from '../config/server'
import { activeAccount, clientId, decrypt, encrypt, prepareKey, resourceLimits } from '../crypto/envelope'
import { socketProtocol } from '../crypto/compression'
import { acknowledgeMessage } from '../realtime/messages'
import type { MilimiliDatabase } from '../storage/database'
import type { LocalFile, Transfer } from './model'

type DB = MilimiliDatabase
type Step = Record<string, unknown>
type Progress = { progress: number; ready?: boolean }
type Upload = { id: string; size: number; length: number; chunk_size: number }
const running = new Map<string, Transfer['direction']>()

export async function releaseDownloads(db: DB, message: string) {
  await db.transferTasks.where('state').equals('messageAck').and(t => t.message === message)
    .modify({ state: 'queued', attempts: 0, retryAt: 0 })
}

let context = ''
export function fileContext(){ return context }
export function native<T>(account: string, step: Step) {
  const token = getSessionToken()
  if (!token || activeAccount() !== account || !resourceLimits(account)) throw Error('auth')
  return invoke<T>('resource_step', { server: getServerUrl(), account, token, step: {...step, context} })
}

export type Selection = { selection: string; name: string; size: number }

export async function pickFile(account: string) {
  return native<Selection | null>(account, { action: 'pick' })
}

export async function importDropped(db: DB, account: string, conversation: string, selection: string) {
  if (!import.meta.env.DEV || !isTauri()) throw Error('selection')
  const size = resourceLimits(account)?.max_file_size
  if (!size) throw Error('limits')
  await navigator.locks.request(db.name + ':objects', async () => {
    const file = await native<LocalFile>(account, { action: 'import', size, selection })
    if (activeAccount() !== account) return
    await db.transaction('rw', db.localResources, db.transferTasks, async () => {
      await db.localResources.put(file)
      await db.transferTasks.add({ id: clientId(), file, conversation, direction: 'upload',
        state: 'queued', progress: 0, attempts: 0, retryAt: 0 })
    })
  })
}

async function reserve(account: string, task: Transfer, signal: AbortSignal) {
  const size = task.file.size
  for (let attempt = 0; attempt < 2; attempt++) {
    const config = resourceLimits(account)
    if (!config || size > config.max_file_size || signal.aborted) throw Error('size')
    const chunk = config.chunk_size
    const length = size + Math.ceil(size / chunk) * 28
    try {
      const row = await native<Upload>(account, { action: 'create', size, chunk })
      if (row.size !== size || row.chunk_size !== chunk || row.length !== length) {
        await native(account, { action: 'cancel', id: row.id })
        throw Error('limits')
      }
      const key = Array.from(crypto.getRandomValues(new Uint8Array(32)),
        byte => byte.toString(16).padStart(2,'0')).join('')
      const payload = { conversation_id: task.conversation, client_message_id: task.id,
        content: '文件附件', type: 'text' as const, resource_ids: [row.id] }
      const envelope = await encrypt(account, payload, [
        { ...task.file, id: row.id, chunk_size: chunk, format_version: 1, key },
      ])
      return { remote: row.id, sealed: { ...payload, envelope, sender_id: account,
        id: task.id, sequence: null, created_at: new Date().toISOString(), expires_at: '' } }
    } catch (error) {
      if (String(error).replace('Error: ', '') !== 'limits' || attempt || signal.aborted) throw error
      await prepareKey(account, signal)
    }
  }
  throw Error('limits')
}

async function reconcile(db: DB, account: string) {
  await navigator.locks.request(db.name + ':objects', async () => {
    const { hashes, staged } = await native<{ hashes: string[]; staged: string[] }>(account, { action: 'inventory' })
    for (const hash of new Set([...hashes, ...await db.localResources.toCollection().primaryKeys()])) {
      if (await db.transferTasks.where('file.sha256').equals(hash)
        .filter(t => !['done','cancelled','expired'].includes(t.state)).count()) continue
      if (!await db.resourceReferences.where('sha256').equals(hash).count()) {
        await native(account, { action: 'remove', hash })
        await db.localResources.delete(hash)
      } else if (!hashes.includes(hash)) {
        await db.localResources.delete(hash)
        await db.transferTasks.where('file.sha256').equals(hash).and(t => t.state === 'done')
          .modify({ state: 'failed', error: 'missing' })
      }
    }
    for (const id of staged) {
      const task = await db.transferTasks.where('remote').equals(id).first()
      if (!task || ['cancelled','expired','done'].includes(task.state)) {
        await native(account, { action: 'discard', id })
      }
    }
  })
}

export function startTransfers(db: DB, account: string) {
  if (!isTauri() || socketProtocol !== 4) return () => {}
  const controller = new AbortController()
  const signal = controller.signal
  const token = getSessionToken()
  const server = getServerUrl()
  const active = () => !signal.aborted && activeAccount() === account &&
    getSessionToken() === token && getServerUrl() === server
  let ownedContext = ''
  function release(value: string) {
    if (!value) return
    if (context === value) context = ''
    void invoke('revoke_files', { context: value }).catch(() => {
      console.error('文件会话撤销失败，请重新登录')
    })
  }
  let binding = false
  let bindAfter=0
  async function bind(){
    if (ownedContext || binding || !active() || Date.now()<bindAfter) return
    binding = true
    try {
      const value = await native<string>(account,{ action:'bind' })
      if (active()) {
        ownedContext = value
        context = value
      } else release(value)
    } catch { bindAfter=Date.now()+5000 }
    finally { binding = false }
  }
  void bind()
  const validated = new Set<string>()
  let busy = false
  let nextCheck = 0

  async function advance(task: Transfer) {
    const id = task.id
    const upload = task.direction === 'upload'
    const remote = task.remote
    if (!active()) return
    async function commit(changes: Partial<Transfer>, extra?: () => Promise<void>) {
      if (!active()) return
      return db.transaction('rw', db.transferTasks, db.outgoing, db.localResources, async () => {
        const current = await db.transferTasks.get(id)
        if (!active() || !current || current.state !== task.state) return
        await extra?.()
        await db.transferTasks.update(id, changes)
        return true
      })
    }
    try {
      if (task.state === 'ready') {
        if (!task.members || id !== task.batch) return
        const rows = await db.transferTasks.bulkGet(task.members)
        if (rows.some(row => row?.state !== 'ready')) return
        const list = await Promise.all(rows.map(async row => {
          if (!row?.sealed) throw Error('integrity')
          const file = (await decrypt(account,row.sealed)).attachments?.[0]
          if (!file || file.id !== row.remote) throw Error('integrity')
          return file
        }))
        list.sort((a,b)=>a.id < b.id ? -1 : 1)
        const payload = {client_message_id:id,conversation_id:task.conversation,type:'text' as const,
          content:task.caption || (list.length===1 ? '[文件] '+list[0].name : '[文件] '+list.length+' 个附件'),
          resource_ids:list.map(f=>f.id)}
        const envelope=await encrypt(account,payload,list)
        await db.transaction('rw',db.transferTasks,db.outgoing,async()=>{
          const current=await db.transferTasks.bulkGet(task.members!)
          if(!active() || current.some(t=>t?.state!=='ready')) return
          await db.outgoing.add({payload,envelope,status:'unknown',retryAt:0,created_at:task.created!})
          await db.transferTasks.bulkPut(current.map(t=>({...t!,state:'publishing' as const})))
        })
        return
      }
      if (!remote) {
        const reservation=await reserve(account,task,signal)
        const saved=await commit({...reservation,state:'moving',attempts:0})
        if(!saved && active()) await native(account,{action:'cancel',id:reservation.remote})
        return
      }
      if (task.state === 'messageAck' && task.message) {
        const ack = await acknowledgeMessage(task.message, 'saved').catch(() => null)
        if (!ack?.ok) throw Error('network')
        if (active()) await releaseDownloads(db, task.message)
        return
      }
      if (!task.sealed) throw Error('integrity')
      const message = await decrypt(account, task.sealed)
      const file = message.attachments?.find(f => f.id === remote)
      if (!file || file.sha256 !== task.file.sha256 || !active()) throw Error('integrity')
      const step = { id: remote, size: file.size, hash: file.sha256,
        key: file.key, chunk: file.chunk_size }
      if (task.state === 'ack') {
        if (!await db.localResources.get(file.sha256) || !await db.resourceReferences.get(remote)) {
          throw Error('storage')
        }
        const check = await native<Progress>(account, { ...step, action: 'download' })
        if (!check.ready) {
          await commit({ state: 'moving', progress: check.progress })
          return
        }
        if (!active() || (await db.transferTasks.get(id))?.state !== 'ack') return
        await native(account, { action: 'ack', id: remote })
        await commit({ state: 'done', error: undefined })
        nextCheck = 0
        return
      }
      const result = await native<Progress>(account, { ...step, action: task.direction,
        progress: validated.has(id) ? task.progress : undefined })
      validated.add(id)
      const changes = { progress: result.progress, attempts: 0, error: undefined, retryAt: 0 }
      if (!result.ready) {
        await commit({ ...changes, state: 'moving' })
      } else if (upload && task.batch) {
        await commit({...changes,state:'ready'})
      } else if (upload) {
        const envelope = task.sealed.envelope
        await commit({ ...changes, state: 'publishing' }, async () => {
          await db.outgoing.add({ envelope, status: 'unknown', retryAt: 0,
            created_at: new Date().toISOString(), payload: {
              client_message_id: id, conversation_id: task.conversation,
              type: 'text', content: message.content, resource_ids: [remote],
            } })
        })
      } else {
        await commit({ ...changes, state: 'ack' }, async () => { await db.localResources.put(task.file) })
      }
    } catch (error) {
      const reason = String(error).replace('Error: ', '')
      const code = ['network','auth','expired','size','limits','integrity','resource'].includes(reason)
        ? reason : 'storage'
      const attempts = task.attempts + 1
      const retry = code === 'network' && attempts <= 8
      await commit({ attempts, error: code, retryAt: Date.now() + Math.min(60000, 1000 * 2 ** attempts),
        state: retry ? task.state : code === 'auth' ? 'paused' : code === 'expired' ? 'expired' : 'failed',
        ...(code === 'expired' ? { sealed: undefined } : {}) })
    }
  }

  async function tick() {
    if (!active() || busy) return
    if(!context) void bind()
    busy = true
    try {
      if (Date.now() >= nextCheck && !running.size) {
        void bind()
        nextCheck = Date.now() + 60000
        await reconcile(db, account)
      }
      const queue = await db.transferTasks.where('state').anyOf('queued','moving','ack','messageAck','ready')
        .and(t => t.retryAt <= Date.now()).toArray()
      for (const task of queue) {
        if (task.state === 'ready' && (task.id !== task.batch ||
          !task.members?.every(id=>queue.some(row=>row.id===id && row.state==='ready')))) continue
        if (!active() || running.has(task.id)) continue
        const limit = task.direction === 'upload' ? 2 : 3
        if ([...running.values()].filter(d => d === task.direction).length >= limit) continue
        running.set(task.id, task.direction)
        void advance(task).catch(() => console.warn('Transfer interrupted')).finally(() => running.delete(task.id))
      }
    } catch {
      if (active()) console.warn('Resource recovery deferred')
    } finally { busy = false }
  }
  const timer = window.setInterval(tick, 500)
  void tick()
  return () => {
    controller.abort()
    release(ownedContext)
    window.clearInterval(timer)
  }
}

export async function changeTask(db: DB, account: string, task: Transfer, action: 'pause'|'resume'|'cancel') {
  if(task.message && task.error==='missing' && task.sealed && action==='resume'){
    await db.transferTasks.update(task.id,{direction:'download',state:'queued',batch:undefined,members:undefined,error:undefined,progress:0,retryAt:0,attempts:0})
    return
  }
  if(task.message && task.error==='missing' && !task.sealed){
    await db.transferTasks.update(task.id,{state:'expired'})
    return
  }
  if(task.batch && task.members && !task.message){
    const ids=task.members
    const cancelled: string[]=[]
    await db.transaction('rw',db.transferTasks,db.outgoing,async()=>{
      const rows=await db.transferTasks.bulkGet(ids)
      if(rows.some(r=>!r || r.message || r.batch!==task.batch)) return
      const item=await db.outgoing.get(task.batch!)
      if(item){
        if(item.status!=='failed') return
        if(action==='resume'){
          await db.outgoing.update(task.batch!,{status:'unknown',retryAt:0})
          await db.transferTasks.where('id').anyOf(ids).modify({state:'publishing',publicationFailed:false})
          return
        }
        if(action!=='cancel') return
        await db.outgoing.delete(task.batch!)
      }
      for(const row of rows){
        if(!row) continue
        if(action==='cancel'){
          if(row.remote) cancelled.push(row.remote)
          await db.transferTasks.delete(row.id)
        }else if(row.state!=='ready'){
          const renew=row.state==='expired'
          await db.transferTasks.update(row.id,{state:action==='pause'?'paused':'queued',attempts:0,retryAt:0,
            error:undefined,...(renew?{remote:undefined,sealed:undefined,progress:0}:{})})
        }
      }
    })
    await Promise.all(cancelled.map(id=>native(account,{action:'cancel',id})))
    return
  }
  if (task.publicationFailed) {
    if (action !== 'resume') return
    await db.transaction('rw', db.transferTasks, db.outgoing, async () => {
      const item = await db.outgoing.get(task.id)
      if (item?.status !== 'failed') return
      await db.outgoing.update(task.id, { status: 'unknown', retryAt: 0 })
      await db.transferTasks.update(task.id, { state: 'publishing', publicationFailed: false, error: undefined })
    })
    return
  }
  const updated = await db.transferTasks.where('id').equals(task.id)
    .and(t => !['messageAck','publishing','done','expired'].includes(t.state))
    .modify(action === 'cancel' ? { state: 'cancelled' } :
      { state: action === 'resume' ? 'queued' : 'paused', retryAt: 0, attempts: 0, error: undefined })
  if (updated && action === 'cancel' && task.remote && task.direction === 'upload') {
    await native(account, { action: 'cancel', id: task.remote })
  }
}
