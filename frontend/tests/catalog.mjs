import assert from 'node:assert/strict'

export const form = {
  version: '1.0', messages: [
    {createSurface:{catalogId:'urn:milimili:catalog:1'}},
    {updateDataModel:{path:'/', value:{note:'', ok:false, qty:2, picks:[], date:'2026-10-01'}}},
    {updateComponents:{components:[
      {id:'root', component:'Card', child:'body'},
      {id:'body', component:'Column', children:['row','list','rule','tabs','modal','note','ok','pick','qty','date','submit','md','code','math','table','chart','diagram']},
      {id:'row', component:'Row', children:['icon']},
      {id:'icon', component:'Icon', name:'home'},
      {id:'list', component:'List', children:['item']},
      {id:'item', component:'Text', text:'item'},
      {id:'rule', component:'Divider'},
      {id:'tabs', component:'Tabs', tabs:[{title:'First',child:'one'},{title:'Second',child:'two'}]},
      {id:'one', component:'Text', text:'Alpha'},
      {id:'two', component:'Text', text:'Beta'},
      {id:'modal', component:'Modal', trigger:'open',content:'details'},
      {id:'open', component:'Text', text:'Open'},
      {id:'details', component:'Text', text:'Details'},
      {id:'note', component:'TextField', label:'Note',value:{'@path':'/note'}},
      {id:'ok', component:'CheckBox', label:'Check',value:{'@path':'/ok'}},
      {id:'pick', component:'ChoicePicker', options:[{label:'Option',value:'a'}],value:{'@path':'/picks'}},
      {id:'qty', component:'Slider', max:10,value:{'@path':'/qty'}},
      {id:'date', component:'DateTimeInput', enableDate:true,value:{'@path':'/date'}},
      {id:'submit', component:'Button',child:'label',action:{event:{name:'submit',context:{note:{'@path':'/note'}}}}},
      {id:'label', component:'Text', text:'Send'},
      {id:'md', component:'Markdown', text:'**bold** ![blocked](https://example.invalid/x) <img src=x>'},
      {id:'code', component:'CodeBlock', text:'<script>blocked</script>'},
      {id:'math', component:'Math', text:'x^2'},
      {id:'table', component:'Table', headers:['H'],rows:[['Cell']]},
      {id:'chart', component:'Chart', kind:'bar',labels:['A'],values:[2]},
      {id:'diagram', component:'Diagram', nodes:['a','b'],edges:[[0,1]]},
    ]}},
  ].map(entry=>({version:'1.0',[Object.keys(entry)[0]]:{surfaceId:'form',...Object.values(entry)[0]}}))
}

export async function checkCatalog(a,b){
  const blocked=await b.evaluate(async ui=>{
    const {normalize}=await import('/src/lib/a2ui/runtime.ts')
    normalize(ui)
    const unknown = structuredClone(ui)
    unknown.messages[0].createSurface.catalogId='urn:unsupported'
    try {normalize(unknown);return false} catch { /* outside this catalog */ }
    const deep=structuredClone(ui)
    deep.messages[2].updateComponents.components=Array.from({length:13},(_,i)=>({
      id:i?'level'+i:'root',...(i===12?{component:'Text',text:'limit'}:
        {component:'Card',child:'level'+(i+1)}),
    }))
    try {normalize(deep);return false} catch { /* exceeds the depth limit */ }
    const { catalog }=await import('/src/lib/a2ui/catalog.ts')
    if(!JSON.stringify(catalog.toJson()).includes('Diagram')) return false
    return [{component:'Image',url:'https://example.invalid'},
      {component:'Button',child:'root',action:{event:{name:'openUrl'}}},
      {component:'TextField',variant:'obscured',label:'test',value:''},
      {component:'Card',child:'missing'},
      {component:'Column',children:['root']},{component:'Text',text:{'@path':'/__proto__'}},
      {component:'Diagram',nodes:['A'],edges:[[0,1]]},{component:'Chart',kind:'line',labels:[],values:[]},
      {component:'Math',text:'x'.repeat(1025)}].every(c=>{
        const probe=structuredClone(ui)
        probe.messages[2].updateComponents.components=[{id:'root',...c}]
        try {normalize(probe);return false} catch {return true}
      })
  },form)
  assert(blocked)
  await b.setViewportSize({width:390,height:760})
  const result=await a.evaluate(ui=>window.lab.send({type:'a2ui',content:'form',ui}),form)
  assert(result.ok)
  await b.locator('.mail-plot svg').nth(1).waitFor()
  await b.locator('math').waitFor()
  await b.locator('a2ui-react-icon svg').first().waitFor()
  assert.equal(await b.locator('.material-icons').count(),0)
  assert(await b.locator('.a2ui-container').first().evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await b.locator('strong').waitFor()
  await b.locator('td').waitFor()
  assert.equal(await b.locator('#root img, #root script, #root a').count(),0)
  await b.getByText('Second',{exact:true}).click()
  await b.getByText('Beta',{exact:true}).waitFor()
  const trigger=b.locator('button[aria-haspopup=dialog]')
  await trigger.focus()
  await b.keyboard.press('Enter')
  await b.locator('dialog[open]').waitFor()
  assert(await b.locator('dialog').evaluate(el=>el.contains(document.activeElement)&&el.offsetWidth<390))
  await b.keyboard.press('Escape')
  await b.locator('dialog').waitFor({state:'hidden'})
  assert(await trigger.evaluate(el=>document.activeElement===el))
  await trigger.click()
  await b.locator('dialog button').click()
  await b.locator('dialog').waitFor({state:'hidden'})
  const colors=new Set()
  for(const name of ['blue','pink','iris','mist','peach']){
    colors.add(await trigger.evaluate((el,name)=>{
      document.documentElement.dataset.theme=name
      return getComputedStyle(el).color
    },name))
  }
  assert.equal(colors.size,5)
  if(a!==b){
    await b.getByText('Send',{exact:true}).click()
    await b.getByText('请填写提交字段').waitFor()
  }
  await b.getByRole('textbox').first().fill('draft')
  await b.getByRole('checkbox').first().check()
  console.log('PASS A05-A08 Catalog, themes, Modal, Tabs, schema guards')
  return result
}
