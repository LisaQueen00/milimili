import { createServer } from 'vite'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDecipheriv } from 'node:crypto'
import { Buffer } from 'node:buffer'
import process from 'node:process'

let raw = ""
for await (const chunk of process.stdin) raw += chunk
const input = JSON.parse(raw)
const profile = await mkdtemp(join(tmpdir(), 'milimili-m64-'))
const server = await createServer({
  configFile: false, envFile: false, logLevel: 'silent',
  define: {
    'import.meta.env.VITE_AUTH_MODE': JSON.stringify('bearer'),
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(input.base),
  },
  server: { host: '127.0.0.1', port: Number(input.port), strictPort: true, hmr: false },
  plugins: [{
    name: 'test-page',
    configureServer(vite) {
      vite.middlewares.use('/blank', (_, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end('<title>test</title>')
      })
    },
  }],
})
await server.listen()
const chrome = spawn(process.env.M64_CHROME, [
  '--headless', '--remote-debugging-pipe', '--no-first-run', '--disable-background-networking',
  '--user-data-dir=' + profile,
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
let id = 0
let buffer = ''
const waiting = new Map()
chrome.stdio[4].setEncoding('utf8').on('data', data => {
  const packets = (buffer + data).split('\0')
  buffer = packets.pop()
  for (const packet of packets) {
    const msg = JSON.parse(packet)
    waiting.get(msg.id)?.(msg)
    waiting.delete(msg.id)
  }
})
function cdp(method, params, sessionId) {
  return new Promise((resolve, reject) => {
    const serial = ++id
    const timeout = setTimeout(() => reject(new Error(method + ' timeout')), 15000)
    waiting.set(serial, msg => {
      clearTimeout(timeout)
      if (msg.error) reject(new Error(method))
      else resolve(msg.result)
    })
    chrome.stdio[3].write(JSON.stringify({ id: serial, method, params, sessionId }) + '\0')
  })
}
async function tab() {
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  await cdp('Page.navigate', { url: 'http://127.0.0.1:' + input.port + '/blank' }, sessionId)
  return async expression => {
    const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)
    if (res.exceptionDetails) {
      const frame = res.exceptionDetails.stackTrace?.callFrames[0]
      throw new Error('Browser check failed at ' + frame?.functionName + ' line ' + frame?.lineNumber +
        ' ' + res.exceptionDetails.exception?.className)
    }
    return res.result.value
  }
}
try {
  const tabs = await Promise.all([tab(), tab()])
  await new Promise(resolve => setTimeout(resolve, 300))
  const ids = await Promise.all(tabs.map(run => run("import('/src/lib/platform/device.ts').then(m=>m.installationId())")))
  if (!ids[0] || ids[0] !== ids[1]) throw new Error('Installation race')
  console.log('PASS Chromium simultaneous tabs share installation')
  const output = await tabs[0](`(async function browserChecks({token,account,event}) {
    const check = value => { if (!value) throw new Error('check') }
    const {setSessionToken} = await import('/src/lib/auth/session.ts')
    await setSessionToken(token)
    const {prepareKey,encrypt,decrypt,clientId} = await import('/src/lib/crypto/envelope.ts')
    await prepareKey(account, new AbortController().signal)
    const message = await decrypt(account,event)
    check(message.content === 'm64-test-canary')
    for(const bad of [{...event, sender_id:crypto.randomUUID()},
      {...event,envelope:{...event.envelope,key_id:'invalid'}}]){
      let rejected = false
      try { await decrypt(account,bad) } catch { rejected=true }
      check(rejected)
    }
    const payload = {conversation_id:event.conversation_id,client_message_id:clientId(),content:message.content}
    const envelope = await encrypt(account,payload)
    check(envelope.nonce !== (await encrypt(account,payload)).nonce)
    const {MilimiliDatabase} = await import('/src/lib/storage/database.ts')
    const {persist} = await import('/src/lib/storage/inbox.ts')
    const {loadUnread} = await import('/src/lib/storage/unread.ts')
    const db = new MilimiliDatabase(account)
    const old = new (Object.getPrototypeOf(MilimiliDatabase))(db.name)
    old.version(1).stores({messages:'id, conversation_id, [conversation_id+sequence]',
      outgoing:'payload.client_message_id, payload.conversation_id, status',
      deliveries:'[message_id+recipient_id], message_id, conversation_id',preferences:'key'})
    await old.table('messages').put({...message,id:'old'})
    await old.table('outgoing').put({payload,status:'sending'})
    await old.table('preferences').put({key:'draft',value:'kept'})
    old.close()
    check((await db.messages.get('old')).id==='old')
    check((await db.outgoing.get(payload.client_message_id)).status==='unknown')
    check((await db.preferences.get('draft')).value==='kept')
    const fail = () => { throw new Error('injected') }
    db.messages.hook('creating', fail)
    let failed=false
    try { await persist(db,account,message,false) } catch { failed=true }
    check(failed && !await db.processed.get(message.id))
    db.messages.hook('creating').unsubscribe(fail)
    const results=await Promise.all([persist(db,account,message,false),persist(db,account,message,false)])
    check(results.filter(r=>r.notify).length===1 && (await loadUnread(db))[event.conversation_id]===1)
    await db.messages.clear()
    check(!(await persist(db,account,message,false)).notify && await db.messages.count()===0)
    await db.preferences.put({key:'blocked',value:{[message.sender_id]:true}})
    const blocked=await persist(db,account,{...message,id:crypto.randomUUID()},false)
    check(blocked.outcome==='discarded_by_local_policy' && !blocked.notify && await db.messages.count()===0)
    const {socket} = await import('/src/lib/realtime/socket.ts')
    const {transmit} = await import('/src/lib/storage/transmit.ts')
    const item = {payload,envelope,created_at:new Date().toISOString(),status:'sending'}
    await db.outgoing.put(item)
    await transmit(db,account,item,()=>true)
    const retry=await db.outgoing.get(payload.client_message_id)
    check(retry.status==='unknown' && retry.envelope.ciphertext===envelope.ciphertext)
    await new Promise((resolve,reject)=>{
      socket.once('connect',resolve)
      socket.once('connect_error',reject)
      socket.connect()
    })
    const {sendMessage} = await import('/src/lib/realtime/messages.ts')
    const lost = await sendMessage(retry.payload,retry.envelope)
    check(lost.ok && !lost.duplicate)
    await transmit(db,account,retry,()=>true)
    check(await db.messages.count()===1 && await db.outgoing.count()===0)
    const [confirmed]=await db.messages.toArray()
    check(confirmed.id===lost.message_id && confirmed.content===message.content && confirmed.sequence===3)
    socket.disconnect()
    db.close()
    return {envelope,mid:payload.client_message_id}
  })(${JSON.stringify({token:input.token,account:input.account,event:input.event})})`)
  const ct = Buffer.from(output.envelope.ciphertext, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(input.key.key, 'base64'),
    Buffer.from(output.envelope.nonce, 'base64'))
  decipher.setAAD(Buffer.from(JSON.stringify([2,input.key.key_id,input.event.conversation_id,output.mid,input.account,'message.create',null,0,null,false])))
  decipher.setAuthTag(ct.subarray(-16))
  const body = Buffer.concat([decipher.update(ct.subarray(0,-16)),decipher.final()])
  if (JSON.parse(body).content !== 'm64-test-canary') throw new Error('interop')
  console.log('PASS Node↔Chromium GCM, tamper, nonce, Dexie upgrade, rollback, dedup, clear, block, web socket offline retry')
} finally {
  chrome.kill()
  await server.close()
  await rm(profile, { recursive:true, force:true, maxRetries:3 })
}
