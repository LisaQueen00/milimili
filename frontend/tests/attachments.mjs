import {start} from './producer.mjs'
import assert from 'node:assert/strict'
const port=17382
const base='http://127.0.0.1:17991'
const lab=await start({base,port,resources:true})
try{
 const p=await lab.browser.newPage()
 p.on('pageerror',e=>console.error(e.message.slice(0,160)))
 p.setDefaultTimeout(5000)
 await p.route(base+'/**',route=>route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{
  key:btoa('a'.repeat(32)),key_id:'test',user_id:'alice',socket_protocol:4,
  resource_limits:{max_resources_per_message:3,max_file_size:1024,format_version:1,chunk_size:64}
 }}))
 await p.goto('http://127.0.0.1:'+port+'/lab')
 await p.evaluate(async()=>{
  await import('/src/index.css')
  const {createRoot,createElement:h}=await import('/tests/render.mjs')
  const {setSessionToken}=await import('/src/lib/auth/session.ts')
  await setSessionToken('synthetic')
  window.__TAURI_INTERNALS__={invoke:async cmd=>{if(cmd==='client_proof')return 'synthetic-proof';throw Error(cmd)}}
  const {prepareKey}=await import('/src/lib/crypto/envelope.ts')
  await prepareKey('alice',new AbortController().signal)
  const {Thread}=await import('/src/features/messaging/Thread.tsx')
  const {MilimiliDatabase}=await import('/src/lib/storage/database.ts')
  const {startTransfers}=await import('/src/lib/resources/tasks.ts')
  const db=window.db=new MilimiliDatabase('alice')
  const cid=crypto.randomUUID()
  window.isTauri=true
  let fail=true
  const callbacks={}
  window.__TAURI_INTERNALS__={transformCallback:fn=>{const id=crypto.randomUUID();callbacks[id]=fn;return id},invoke:async(cmd,args)=>{
    if(cmd==='plugin:event|listen'){if(args.event==='milimili:attachments')window.dropFiles=callbacks[args.handler];return 1}
    if(cmd==='paste_image')return {name:'clip.png',sha256:'e'.repeat(64),size:args.byteLength,mime:'image/png'}
    if(cmd!=='resource_step')return
    const s=args.step
    switch(s.action){
      case 'bind':return 'session'
      case 'inventory':return {hashes:[],staged:[]}
      case 'pickMany':return ['a','b'].map(selection=>({selection,name:selection+'.txt',size:3}))
      case 'import':return {name:s.selection+'.txt',size:3,mime:'text/plain',sha256:s.selection.repeat(64)}
      case 'create':return {id:crypto.randomUUID(),size:s.size,length:s.size+28,chunk_size:s.chunk}
      case 'upload':if(fail&&s.hash.startsWith('b')){fail=false;throw Error('integrity')}
        return {ready:true,progress:s.size}
      case 'save':return 'once'
      case 'export':window.exported=true;return
    }
  }}
  window.stopTasks=startTransfers(db,'alice')
  const root=createRoot(document.querySelector('#root'))
  window.renderChat=(key,messages=[])=>root.render(h(Thread,{key,messages,account:'alice',chat:{avatarId:"alice",id:cid,displayName:'测试',members:[]},draft:{text:'组合测试'},edit:()=>{},connected:true}))
  window.renderChat(1)
 })
 const button=name=>p.getByRole('button',{name,exact:true}).first()
 await button('添加附件').click()
 await p.getByText('b.txt',{exact:true}).waitFor()
 await p.evaluate(()=>window.renderChat(2))
 await p.getByText('a.txt',{exact:true}).waitFor()
 await p.evaluate(()=>window.dropFiles({payload:['session',{Ok:[{selection:'c',size:3,name:'c.txt'}]},{x:5,y:5}]}))
 await p.getByText('c.txt',{exact:true}).waitFor()
 await p.locator('[title="移除附件"]').last().click()
 await p.evaluate(()=>{
  const data=new DataTransfer()
  data.items.add(new File(['img'],'clip.png',{type:'image/png'}))
  document.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:data}))
 })
 await p.getByText('clip.png',{exact:true}).waitFor()
 for(const width of [1000,360]){
   await p.setViewportSize({width,height:690})
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
   assert.ok((await p.screenshot()).length>2000)
 }
 await button('发送').click()
 await button('重试').waitFor()
 assert.equal(await p.evaluate(()=>window.db.outgoing.count()),0)
 await button('重试').click()
 await p.evaluate(async()=>{
  const db=window.db
  let item
  for(let i=0;i<120;i++){
    item=await db.outgoing.toCollection().first()
    if(item)break
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  if(!item)throw Error(JSON.stringify((await db.transferTasks.toArray()).map(t=>[t.state,t.error])))
  if(item.payload.resource_ids.length!==3 || item.envelope.protocol_version!==4)throw Error('batch')
  const {persist}=await import('/src/lib/storage/inbox.ts')
  const {toMessageViews}=await import('/src/features/messaging/messageView.ts')
  const m={...item.payload,id:crypto.randomUUID(),sender_id:'alice',sequence:1,created_at:item.created_at}
  await persist(db,'alice',m,true)
  if(await db.resourceReferences.count()!==3)throw Error('refs')
  window.renderChat(3,toMessageViews(m.conversation_id,'alice',[m],{},{}))
 })
 await button('另存为').click()
 await p.waitForFunction(()=>window.exported)
 await p.evaluate(async()=>{
  window.stopTasks()
  const db=window.db
  const {changeTask}=await import('/src/lib/resources/tasks.ts')
  const {deleteLocalMessage}=await import('/src/lib/storage/history.ts')
  const task=await db.transferTasks.toCollection().first()
  await db.transferTasks.update(task.id,{direction:'download',batch:undefined,state:'moving'})
  for(const [action,expected] of [['pause','paused'],['resume','queued'],['cancel','cancelled'],['resume','queued']]){
    await changeTask(db,'alice',await db.transferTasks.get(task.id),action)
    if((await db.transferTasks.get(task.id)).state!==expected)throw Error(action)
  }
  await deleteLocalMessage(db,task.message)
  if(await db.resourceReferences.count()||await db.transferTasks.count())throw Error('cleanup')
  const {encrypt}=await import('/src/lib/crypto/envelope.ts')
  const plain=await encrypt('alice',{client_message_id:crypto.randomUUID(),conversation_id:task.conversation,type:'text',content:'text'})
  if(plain.protocol_version===4)throw Error('text')
 })
 console.log('PASS Chromium attachments, 1000/360, import, restore, drop, paste, partial failure, retry, ACK, save')
}finally{await lab.browser.close();await lab.vite.close()}
