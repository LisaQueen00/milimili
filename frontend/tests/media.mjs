import {start} from './producer.mjs'
import assert from 'node:assert/strict'
const port=17385
const lab=await start({base:'http://127.0.0.1:17991',port,resources:true})
try{
 const page=await lab.browser.newPage({viewport:{width:900,height:900}})
 page.setDefaultTimeout(8000)
 await page.goto('http://127.0.0.1:'+port+'/lab')
 await page.evaluate(async()=>{
  await import('/src/index.css')
  const {createRoot,createElement:h}=await import('/tests/render.mjs')
  const {Media,Preview}=await import('/src/features/messaging/Media.tsx')
  const {startTransfers}=await import('/src/lib/resources/tasks.ts')
  const {setSessionToken}=await import('/src/lib/auth/session.ts')
  const {prepareKey}=await import('/src/lib/crypto/envelope.ts')
  await setSessionToken('test')
  window.__TAURI_INTERNALS__={invoke:async cmd=>{if(cmd==='client_proof')return 'synthetic-proof';throw Error(cmd)}}
  const original=window.fetch
  window.fetch=(url,opts)=>String(url).includes('chat-key')?Promise.resolve(Response.json({
    key:btoa('a'.repeat(32)),key_id:'test',user_id:'alice',socket_protocol:4,
    resource_limits:{max_resources_per_message:16,max_file_size:1048576,format_version:1,chunk_size:64}
  })):original(url,opts)
  await prepareKey('alice',new AbortController().signal)
  const canvas=document.createElement('canvas')
  canvas.width=320;canvas.height=180
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#267e8e';ctx.fillRect(0,0,320,180)
  const png=await new Promise(resolve=>canvas.toBlob(resolve))
  const stream=canvas.captureStream(12)
  const recorder=new MediaRecorder(stream)
  const video=new Promise(resolve=>{recorder.ondataavailable=e=>resolve(e.data)})
  recorder.start()
  for(let i=0;i<6;i++){ctx.fillRect(0,0,i+1,2);await new Promise(r=>setTimeout(r,80))}
  recorder.stop()
  const bytes=new Uint8Array(8044)
  const view=new DataView(bytes.buffer)
  const put=(i,s)=>bytes.set(new TextEncoder().encode(s),i)
  put(0,'RIFF');put(8,'WAVEfmt ');put(36,'data')
  for(const [i,n] of [[4,8036],[16,16],[24,8000],[28,8000],[40,8000]])view.setUint32(i,n,true)
  for(const [i,n] of [[20,1],[22,1],[32,1],[34,8]])view.setUint16(i,n,true)
  bytes.fill(128,44)
  const blobs=[png,png,new Blob([bytes],{type:'audio/wav'}),await video,new Blob(['broken'],{type:'image/png'}),png]
  const urls=blobs.map(b=>URL.createObjectURL(b))
  const rows=blobs.map((b,i)=>({id:String(i),state:i===5?'draft':'done',file:{sha256:String(i),size:b.size,name:'sample'+i},remote:String(i),message:'m'}))
  const db={name:'test',transferTasks:{get:id=>rows[id]},localResources:{get:id=>rows[id].file},
    resourceReferences:{get:id=>({id,sha256:id,message:'m'})},messages:{get:()=>({resource_ids:rows.map(r=>r.id)})}}
  window.isTauri=true
  window.__TAURI_INTERNALS__={convertFileSrc:id=>urls[id],invoke:async(cmd,args)=>{
    if(cmd==='client_proof')return 'synthetic-proof'
    if(cmd==='resource_step'&&args.step.action==='bind')return 'context'
    if(cmd==='media_access')return {id:args.hash,mime:blobs[args.hash].type}
    if(cmd==='resource_step')throw Error('test')
  }}
  window.stopMedia=startTransfers(db,'alice')
  const root=createRoot(document.querySelector('#root'))
  function render(index){
    root.render(h('div',{className:'grid grid-cols-2 gap-2'},...rows.map((task,i)=>h(Media,{db,task,key:i,fallback:'文件回退',open:()=>render(i)})),
      index!==undefined&&h(Preview,{db,items:rows.slice(0,2),index,close:()=>render(),save:()=>{}})))
  }
  render()
  window.mixed=async()=>{
    const {Thread}=await import('/src/features/messaging/Thread.tsx')
    const {MilimiliDatabase}=await import('/src/lib/storage/database.ts')
    const {toMessageViews}=await import('/src/features/messaging/messageView.ts')
    const store=new MilimiliDatabase('alice')
    const conversation='demo'
    const m={id:'m',client_message_id:'mid',conversation_id:conversation,sender_id:'alice',type:'text',
      content:'混合附件',created_at:new Date().toISOString(),resource_ids:['0','1','2','3','4']}
    await store.messages.add(m)
    for(const row of rows){
      row.conversation=conversation
      row.file.name=['one.png','two.png','tone.wav','clip.mp4','document.txt','draft.png'][Number(row.id)]
      await store.transferTasks.add(row)
      await store.resourceReferences.add({id:row.id,conversation,message:'m',sha256:row.id})
      await store.localResources.put(row.file)
    }
    window.__TAURI_INTERNALS__.transformCallback=()=>1
    root.render(h(Thread,{account:'alice',chat:{id:conversation,avatarId:'alice',displayName:'测试',members:[]},
      draft:{text:'文字草稿'},edit:()=>{},connected:true,messages:toMessageViews(conversation,'alice',[m],{},{} )}))
  }
 })
 await page.getByText('文件回退').waitFor()
 await page.locator('img[alt=sample5]').waitFor()
 await page.locator('img[alt=sample0]').click()
 await page.getByTitle('放大').click()
 await page.getByTitle('下一张').click()
 await page.locator('dialog img[alt=sample1]').waitFor()
 await page.keyboard.press('Escape')
 await page.locator('dialog').waitFor({state:'hidden'})
 for(const selector of ['audio','video']){
   assert.ok(await page.locator(selector).evaluate(async el=>{
     if(!el.paused||!el.controls)return false
     el.muted=true;await el.play();el.pause();return el.readyState>=1
   }))
 }
 await page.setViewportSize({width:360,height:780})
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await page.evaluate(()=>window.mixed())
 await page.locator('img[alt="one.png"]').waitFor()
 await page.locator('img[alt="two.png"]').waitFor()
 await page.getByText('document.txt').waitFor()
 assert.equal(await page.getByRole('button',{name:'另存为'}).count(),5)
 assert.equal(await page.locator('textarea').inputValue(),'文字草稿')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.stopMedia())
 console.log('PASS Chromium draft, preview, next, Escape, fallback, WAV and recorded video, narrow viewport')
}finally{await lab.browser.close();await lab.vite.close()}
