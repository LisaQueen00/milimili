import { start } from './producer.mjs'
const port=17386
const lab=await start({base:'http://127.0.0.1:17991',port,resources:true})
try{
 const p=await lab.browser.newPage()
 await p.goto('http://127.0.0.1:'+port+'/lab')
 await p.evaluate(async()=>{
  await import('/src/index.css')
  const {setSessionToken}=await import('/src/lib/auth/session.ts')
  const {prepareKey}=await import('/src/lib/crypto/envelope.ts')
  const {updateAvatar,watchAvatar}=await import('/src/lib/api/avatar.ts')
  const id=crypto.randomUUID()
  const ok=(value,name)=>{if(!value)throw Error(name)}
  await setSessionToken('test')
  window.__TAURI_INTERNALS__={invoke:async cmd=>{if(cmd==='client_proof')return 'synthetic-proof';throw Error(cmd)}}
  const original=window.fetch
  const {apiResponse}=await import('/src/lib/api/client.ts')
  let photo
  const canvas=document.createElement('canvas')
  const png=await new Promise(resolve=>canvas.toBlob(resolve))
  window.fetch=async(url,opts)=>{
    if(String(url).includes('chat-key'))return Response.json({key:btoa('a'.repeat(32)),key_id:'test',user_id:id,socket_protocol:4,
      resource_limits:{max_resources_per_message:16,max_file_size:1048576,format_version:1,chunk_size:64}})
    if(String(url).includes('/avatars/')){
      if(opts.method==='PUT'){ok(opts.body.byteLength===147456,'pixels');photo=png}
      if(opts.method==='DELETE')photo=null
      return photo?new Response(photo):new Response(null,{status:204})
    }
    return original(url,opts)
  }
  await prepareKey(id,new AbortController().signal)
  let current
  const stop=watchAvatar(id,v=>{current=v})
  const file=new File([png],'a.png',{type:'image/png'})
  await updateAvatar(id,file)
  const first=current
  await updateAvatar(id,file)
  ok(first&&current&&current!==first,'cache update')
  await updateAvatar(id)
  ok(!current,'cache delete')
  stop()
  const {Settings}=await import('/src/features/settings/Settings.tsx')
  const {startTransfers,fileContext}=await import('/src/lib/resources/tasks.ts')
  const {createRoot:mount,createElement:element}=await import('/tests/render.mjs')
  const settings=mount(document.getElementById('root'))
  // Run the installed plugin's Response construction and stream reader with synthetic IPC.
  window.isTauri=true
  const pngBytes=new Uint8Array(await png.arrayBuffer())
  let sent=false
  window.__TAURI_INTERNALS__={invoke:async(cmd,args,options)=>{
    if(cmd==='client_proof')return 'synthetic-proof'
    if(cmd==='plugin:http|fetch'){
      const cfg=JSON.parse(decodeURIComponent(options.headers['client-config']))
      ok(cfg.headers.some(([name,value])=>name.toLowerCase()==='authorization'&&value==='Bearer test'),'auth')
      sent=false
      return 1
    }
    if(cmd==='plugin:http|fetch_send')return {status:200,statusText:'OK',url:'http://localhost',headers:[['content-type','image/png'],['etag','"test"']],rid:2}
    if(cmd==='plugin:http|fetch_read_body'){
      if(sent)return new Uint8Array([1]).buffer
      sent=true
      const bytes=new Uint8Array(pngBytes.length+1)
      bytes.set(pngBytes)
      return bytes.buffer
    }
  }}
  const res=await apiResponse('/resources/avatars/'+id)
  ok(res.headers.get('content-type')==='image/png','plugin headers')
  const oldBlob=await res.blob()
  ok(oldBlob.type==='' && oldBlob.size===png.size,'native response mismatch')
  let nativeUrl
  const unsubscribe=watchAvatar(id,v=>{nativeUrl=v})
  for(let i=0;i<60&&!nativeUrl;i++)await new Promise(resolve=>setTimeout(resolve,30))
  ok(nativeUrl,'native PNG refresh')
  unsubscribe()
  let count=0
  window.isTauri=true
  window.__TAURI_INTERNALS__={invoke:async(cmd,args)=>{
    if(cmd==='client_proof')return 'synthetic-proof'
    if(cmd==='resource_step'&&args.step.action==='bind')return 'test-context'
    if(cmd==='pick_avatar'){
      ok(args.context==='test-context','context')
      if(++count===1)return new ArrayBuffer(0)
      if(count===2)throw 'size'
      return png.arrayBuffer()
    }
  }}
  const release=startTransfers({name:'avatar-test'},id)
  for(let i=0;i<30&&!fileContext();i++)await new Promise(r=>setTimeout(r,10))
  window.isTauri=false
  settings.render(element(Settings,{user:{id,display_name:'Test'},index:0}))
  window.finishAvatar=()=>{ok(count===3&&photo,'picker upload');settings.unmount();release()}
  window.testId=id
 })
 const choose=p.getByRole('button',{name:'更换头像'})
 await choose.click()
 await choose.click()
 await p.getByText('头像不能超过 5 MiB').waitFor()
 await choose.click()
 await p.getByText('头像已更新').waitFor()
 await p.locator('img[src^="blob:"]').waitFor()
 await p.evaluate(async()=>{
  window.finishAvatar()
  const id=window.testId
  const ok=(value,name)=>{if(!value)throw Error(name)}
  const {encrypt,decrypt}=await import('/src/lib/crypto/envelope.ts')
  const {MilimiliDatabase}=await import('/src/lib/storage/database.ts')
  const db=new MilimiliDatabase(id)
  const {persist}=await import('/src/lib/storage/inbox.ts')
  const {usage,clearFiles}=await import('/src/lib/storage/usage.ts')
  const {normalize}=await import('/src/lib/a2ui/runtime.ts')
  const rid=crypto.randomUUID()
  const cid=crypto.randomUUID()
  const component={id:'root',component:'Image',resourceId:rid}
  const ui=c=>({version:'1.0',messages:[
    {version:'1.0',createSurface:{surfaceId:'main',catalogId:'urn:milimili:catalog:1'}},
    {version:'1.0',updateComponents:{surfaceId:'main',components:[c]}}]})
  for(const name of ['Image','Video','AudioPlayer','FileAttachment'])normalize(ui({...component,component:name}))
  let rejected=false
  try{normalize(ui({...component,url:'https://invalid.test'}))}catch{rejected=true}
  ok(rejected,'external URL')
  const payload={type:'a2ui',content:'附件',ui:ui(component),conversation_id:cid,client_message_id:crypto.randomUUID(),resource_ids:[rid]}
  const desc={id:rid,format_version:1,chunk_size:64,size:42,key:'a'.repeat(64),sha256:'b'.repeat(64),name:'example.png',mime:'image/png'}
  const envelope=await encrypt(id,payload,[desc])
  const event={id:crypto.randomUUID(),conversation_id:cid,client_message_id:payload.client_message_id,resource_ids:[rid],sender_id:id,envelope,created_at:new Date().toISOString()}
  const message=await decrypt(id,event)
  ok(message.ui&&message.attachments.length===1,'envelope')
  await persist(db,id,message,true,undefined,event)
  const patch=async(revision,mode,c)=>persist(db,id,{...message,attachments:undefined,id:crypto.randomUUID(),operation:'message.update',target_message_id:event.id,
    revision,mode,ui:mode==='delta'?{version:'1.0',messages:ui(c).messages.slice(1)}:ui(c)},true)
  await patch(1,'delta',{...component,component:'FileAttachment'})
  ok((await db.messages.get(event.id)).revision===1,'delta')
  ok((await patch(2,'delta',{...component,resourceId:crypto.randomUUID()})).outcome==='rejected_invalid_content','unauthorized')
  await patch(3,'snapshot',component)
  ok((await db.messages.get(event.id)).revision===3&&await db.resourceReferences.count()===1,'snapshot')
  const {createRoot,createElement:h}=await import('/tests/render.mjs')
  const {MediaContext}=await import('/src/lib/a2ui/media.ts')
  const {default:Structured}=await import('/src/features/messaging/StructuredMessage.tsx')
  const root=createRoot(document.querySelector('#root'))
  const saved=await db.messages.get(event.id)
  root.render(h(MediaContext.Provider,{value:(kind,key)=>kind+'-'+key},h(Structured,{message:saved})))
  for(let i=0;i<60&&!document.body.textContent.includes('Image-'+rid);i++)await new Promise(r=>setTimeout(r,50))
  ok(document.body.textContent.includes('Image-'+rid),'component mount')
  const row=await db.transferTasks.get(rid)
  await db.localResources.put(row.file)
  await db.transferTasks.update(rid,{state:'done'})
  const other=crypto.randomUUID()
  await db.resourceReferences.add({id:other,message:'other',conversation:'other',sha256:desc.sha256})
  await db.transferTasks.add({...row,remote:other,id:other,conversation:'other',message:'other',state:'done'})
  const summary=await usage(db,cid,'图片')
  ok(summary.estimate===0&&summary.physical===42&&summary.categories['图片']===42,'dedup')
  await clearFiles(db,cid,'图片',summary.selected)
  ok((await usage(db,'other')).estimate===42,'last reference')
  await db.transferTasks.add({...row,id:'draft',remote:undefined,message:undefined,state:'draft'})
  ok((await usage(db,'other')).estimate===0,'draft')
  const {LocalStorageSettings}=await import('/src/features/settings/LocalStorageSettings.tsx')
  root.render(h(LocalStorageSettings,{userId:id,rooms:[{id:cid,displayName:'测试'}]}))
 })
 await p.getByText('本账号附件（去重）').waitFor()
 await p.getByLabel('选择会话').selectOption('other')
 await p.getByRole('button',{name:/图片/}).click()
 console.log('PASS avatar cache, A2UI envelope/delta/snapshot, reference policy, storage selection')
}finally{await lab.browser.close();await lab.vite.close()}
