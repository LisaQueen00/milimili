import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import process from 'node:process'
import assert from 'node:assert/strict'
import {start} from './producer.mjs'

let input=''
for await(const part of process.stdin) input+=part
const {base,users,cid,port}=JSON.parse(input)
const lab=await start({base,port,cid,resources:true,onError:()=>console.error('page failure')})
const proc=spawn('cargo',['test','--offline','--locked','--lib','resources::tests::bridge','--','--ignored','--nocapture'],{cwd:'src-tauri'})
const pending=[]
createInterface({input:proc.stdout}).on('line',line=>{
  const pos=line.indexOf('RESULT ')
  if(pos>=0)pending.shift()(JSON.parse(line.slice(pos+7)))
})
const closed=new Promise(resolve=>proc.on('exit',resolve))
async function until(page, predicate) {
 for(let i=0;i<300;i++){
   if(await page.evaluate(predicate))return
   await page.waitForTimeout(100)
 }
 throw Error('timeout')
}
const counts={}
let stage='boot'
async function bridge(params){
 const action=params.step.action
 counts[action]=(counts[action]??0)+1
 const value=await new Promise(resolve=>{
   pending.push(resolve)
   proc.stdin.write(JSON.stringify(params)+'\n')
 })
 if((action==='upload'||action==='ack')&&counts[action]===1)return {Err:'network'}
 return value
}
async function attach(p){
 await p.exposeFunction('bridge',bridge)
 await p.evaluate(async()=>{
   const {startTransfers,native}=await import('/src/lib/resources/tasks.ts')
   const {resourceLimits}=await import('/src/lib/crypto/envelope.ts')
   const {db,user,cid}=window.lab
   const limits=resourceLimits(user.id)
   if(limits.chunk_size!==65536||limits.max_file_size!==4194304)throw Error('limits')
   window.isTauri=true
   window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
      if(cmd!=='resource_step')throw Error('unexpected IPC')
      const res=await window.bridge(args)
      if(res.Err)throw res.Err
      return res.Ok
   }}
   window.lab.import=async()=>{
     const file=await native(user.id,{action:'import',size:limits.max_file_size})
     const {clientId}=await import('/src/lib/crypto/envelope.ts')
     await db.transaction('rw',db.localResources,db.transferTasks,async()=>{
       await db.localResources.put(file)
       await db.transferTasks.add({id:clientId(),file,conversation:cid,direction:'upload',state:'queued',progress:0,attempts:0,retryAt:0})
     })
   }
   window.lab.start=()=>startTransfers(db,user.id)
   window.lab.stop=window.lab.start()
 })
}
try{
 const a=await lab.client(users[0],null,'producer')
 const b=await lab.client(users[1],null,'recipient')
 stage='envelopes'
 await a.evaluate(async()=>{
   const {encrypt,decrypt,clientId}=await import('/src/lib/crypto/envelope.ts')
   const {apiRequest}=await import('/src/lib/api/client.ts')
   const {user,cid}=window.lab
   const {key,key_id}=await apiRequest('/auth/chat-key',{method:'POST'})
   const secret=await crypto.subtle.importKey('raw',Uint8Array.from(atob(key),v=>v.charCodeAt(0)),'AES-GCM',false,['encrypt','decrypt'])
   const encoder=new TextEncoder()
   const ids=[crypto.randomUUID(),crypto.randomUUID()].sort()
   const files=ids.map(id=>({id,format_version:1,chunk_size:65536,name:'test.bin',mime:'application/octet-stream',
     size:3,sha256:'1'.repeat(64),key:'2'.repeat(64)}))
   for(const alg of [0,1]){
     const mid=clientId()
     const p={client_message_id:mid,conversation_id:cid,resource_ids:ids,type:'text',content:'x'.repeat(2000)}
     const native=window.CompressionStream
     if(!alg)window.CompressionStream=undefined
     const envelope=await encrypt(user.id,p,files)
     window.CompressionStream=native
     const event={...p,sender_id:user.id,envelope}
     const aad=encoder.encode(JSON.stringify([4,key_id,cid,mid,user.id,'message.create',null,0,null,false,ids]))
     const bytes=v=>Uint8Array.from(atob(v),c=>c.charCodeAt(0))
     const params={name:'AES-GCM',iv:bytes(envelope.nonce),additionalData:aad}
     const raw=new Uint8Array(await crypto.subtle.decrypt(params,secret,bytes(envelope.ciphertext)))
     if(raw[0]!==alg||(await decrypt(user.id,event)).attachments.length!==2)throw Error('format')
     if(await decrypt(user.id,{...event,resource_ids:[ids[1]]}).then(()=>true,()=>false))throw Error('aad')
     if(alg)continue
     for(const attachments of [[],[files[0]],files.toReversed(),[files[0],files[0]],[files[0],{...files[1],name:'../x'}]]){
       const body=encoder.encode(JSON.stringify({version:1,type:'text',operation:'message.create',content:'x',attachments}))
       const iv=crypto.getRandomValues(new Uint8Array(12))
       const ct=await crypto.subtle.encrypt({...params,iv},secret,Uint8Array.of(0,body.length>>8,body.length&255,...body))
       const e={...envelope,nonce:btoa(String.fromCharCode(...iv)),ciphertext:btoa(String.fromCharCode(...new Uint8Array(ct)))}
       if(!(await decrypt(user.id,{...event,envelope:e})).invalid)throw Error('invalid accepted')
     }
   }
 })
 console.log('PASS Envelope 4 raw and gzip, AAD, invalid descriptors and references')
 stage='migration'
 await a.evaluate(async()=>{
   const {MilimiliDatabase}=await import('/src/lib/storage/database.ts')
   const {changeTask}=await import('/src/lib/resources/tasks.ts')
   const db=new MilimiliDatabase(crypto.randomUUID())
   const old=new (Object.getPrototypeOf(MilimiliDatabase))(db.name)
   old.version(3).stores({
     messages:'id, conversation_id, [conversation_id+sequence]',
     outgoing:'payload.client_message_id, payload.conversation_id, status',
     deliveries:'[message_id+recipient_id], message_id, conversation_id',
     preferences:'key', processed:'id, until',
     pendingUpdates:'id, [target_message_id+revision], target_message_id, conversation_id, expires_at',
     surfaceDrafts:'[message_id+surface_id], message_id, conversation_id',
   })
   const row={id:'one',key:'one',message_id:'one',recipient_id:'two',surface_id:'test',
     payload:{client_message_id:'test'},status:'sending',values:{note:'draft'}}
   for(const table of old.tables)await table.add(row)
   old.close()
   await db.open()
   for(const table of old.tables){
     if((await db.table(table.name).toArray())[0]?.values.note!=='draft')throw Error('migration')
   }
   const task={id:'test',state:'queued',direction:'upload'}
   await db.transferTasks.add(task)
   for(const [action,state] of [['pause','paused'],['resume','queued'],['cancel','cancelled']]){
     await changeTask(db,window.lab.user.id,task,action)
     if((await db.transferTasks.get(task.id)).state!==state)throw Error('control')
   }
   db.close()
 })
 console.log('PASS Dexie 3 to 4 and pause/resume/cancel')
 await attach(a);await attach(b)
 stage='import'
 await a.evaluate(()=>window.lab.import())
 stage='upload'
 await until(a,async()=> (await window.lab.db.transferTasks.toArray())[0]?.error==='network')
 await a.evaluate(async()=>{
   const {resourceLimits}=await import('/src/lib/crypto/envelope.ts')
   window.lab.stop()
   resourceLimits(window.lab.user.id).chunk_size=32768
   window.lab.stop=window.lab.start()
 })
 stage='resume'
 await until(a,async()=>await window.lab.db.outgoing.count()===1)
 stage='transmit'
 await a.evaluate(async()=>{
   const {transmit}=await import('/src/lib/storage/transmit.ts')
   const {db,user}=window.lab
   const item=(await db.outgoing.toArray())[0]
   if(item.envelope.protocol_version!==4||item.payload.attachments)throw Error('unsafe queue')
   await transmit(db,user.id,item,()=>true)
 })
 stage='download'
 await until(b,async()=> (await window.lab.db.transferTasks.toArray())[0]?.state==='done')
 for(const p of [a,b])assert(await p.evaluate(async()=>{
    const {db}=window.lab
    const task=(await db.transferTasks.toArray())[0]
    return task.state==='done'&&!task.sealed&&task.progress===196609&&
      await db.resourceReferences.count()===1&&await db.localResources.count()===1&&
      !(await db.messages.toArray())[0].attachments
 }))
 assert.equal(counts.ack,2)
 stage='cleanup'
 await b.evaluate(async()=>{
   const {deleteLocalMessage}=await import('/src/lib/storage/history.ts')
   const {db}=window.lab
   const ref=(await db.resourceReferences.toArray())[0]
   const other=crypto.randomUUID()
   await db.resourceReferences.add({...ref,id:crypto.randomUUID(),message:other})
   await deleteLocalMessage(db,ref.message)
   if(await db.resourceReferences.count()!==1)throw Error('lost reference')
   await deleteLocalMessage(db,other)
   window.lab.stop()
   window.lab.stop=window.lab.start()
 })
 await until(b,async()=>await window.lab.db.localResources.count()===0)
 assert(counts.remove>0)
 console.log('PASS shared references and last-reference removal')
 console.log('PASS Rust HTTP, Protocol 4, non-default limits, lost PUT response, restart, verified download and ACK retry')
} catch(e){
 const states=await Promise.all(lab.browser.contexts().flatMap(c=>c.pages().map(p=>p.evaluate(async()=>
    (await window.lab.db.transferTasks.toArray()).map(t=>[t.state,t.error,t.progress])).catch(()=>[]))))
 console.error('FAIL resource-client',stage,e.name,e.message.match(/(TypeError|InvalidStateError|SyntaxError|ReferenceError|DataError|ConstraintError|DOMException|DatabaseClosedError|TransactionInactiveError|unsafe queue|unexpected IPC|NotFoundError)/)?.[0],JSON.stringify({counts,states}))
 process.exitCode=1
} finally{
 proc.stdin.end()
 await lab.browser.close()
 await lab.vite.close()
 assert.equal(await closed,0)
}
