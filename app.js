import {network,scan,clean,size,sample,transmux,nativeFile,safe,label} from './media.js?v=2.4.0'
import {shortcutCode} from './safari.js?v=2.4.0'
import {cleanup,openTemp} from './storage.js'

const $=id=>document.getElementById(id)
const make=(tag,text,css)=>{
  const el=document.createElement(tag)
  if(text)el.textContent=text
  if(css)el.className=css
  return el
}
const button=(text,action,css)=>{
  const b=make('button',text,css)
  b.type='button'
  b.onclick=action
  return b
}
function pref(id,value){
  try{
    if(value!==undefined)localStorage.setItem('scattr.'+id,value)
    return localStorage.getItem('scattr.'+id)
  }catch{return null}
}
const dark=matchMedia('(prefers-color-scheme: dark)')
function theme(){
  const mode=$('theme').value
  const night=mode==='auto'?dark.matches:mode==='dark'
  document.documentElement.dataset.mode=night?'dark':'light'
  document.querySelector('meta[name=theme-color]').content=night?'#0d1216':'#f3f6f7'
}
$('theme').value=pref('theme')||'auto'
$('theme').onchange=()=>{pref('theme',$('theme').value);theme()}
dark.addEventListener('change',theme)
theme()
$('convert').checked=pref('convert')!=='false'
$('convert').onchange=()=>pref('convert',$('convert').checked)
function sheet(id,title){
  for(const panel of ['preferences','guide','limits','shortcut'])$(panel).hidden=panel!==id
  $('sheetTitle').textContent=title
  if(!$('sheet').open)$('sheet').showModal()
  $('sheet').scrollTop=0
}
$('safari').onclick=()=>sheet('shortcut','Safari 掃描')
$('code').value=shortcutCode
$('copyCode').disabled=false
$('copyCode').onclick=async()=>{
  try{
    await navigator.clipboard.writeText(shortcutCode)
    $('copyCode').textContent='已複製 · 貼入捷徑'
  }catch{
    $('code').parentElement.open=true
    $('code').select()
    $('copyCode').textContent='請長按程式碼複製'
  }
}
$('settings').onclick=()=>sheet('preferences','偏好設定')
$('install').onclick=$('how').onclick=()=>sheet('guide','加入 iPhone 主畫面')
$('privacy').onclick=$('help').onclick=()=>sheet('limits','私隱與限制')
$('done').onclick=()=>$('sheet').close()
$('install').hidden=matchMedia('(display-mode: standalone)').matches || !!navigator.standalone
function page(queue){
  for(const tab of [$('home'),$('downloads')]){
    const current=(tab.id==='downloads')===queue
    tab.setAttribute('aria-selected',current)
    tab.tabIndex=current?0:-1
  }
  $('start').hidden=queue
  $('queue').hidden=!queue
  if(!queue)document.querySelectorAll('#jobs video,#jobs audio').forEach(player=>player.pause())
  window.scrollTo(0,0)
}
$('downloads').onclick=()=>page(true)
$('home').onclick=()=>page(false)
$('begin').onclick=()=>{page(false);$('url').focus()}
document.querySelector('nav').onkeydown=e=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
  e.preventDefault()
  const queue=e.key==='End'||(e.key!=='Home'&&e.target.id==='home')
  page(queue)
  $(queue?'downloads':'home').focus()
}

let analysis, list=[], history=[], selected=[], currentSource
const message=(text='',error=false)=>{
  $('msg').textContent=text
  $('msg').classList.toggle('error',error)
}
function safeMessage(e){
  if(e.name==='QuotaExceededError')return '裝置空間不足，請先清理暫存。'
  if(e.name==='AbortError')return '已取消'
  return e.constructor===Error && /[\u3400-\u9fff]/.test(e.message) && !e.message.includes('://') ?
    e.message:'無法處理呢個來源，請確認格式同可用空間。'
}
function selectedState(){
  const n=selected.filter(x=>x.box.checked).length
  $('all').hidden=selected.length<2
  $('all').textContent=n===selected.length?'取消全選':'全選'
  $('add').hidden=!selected.length
  $('add').disabled=!n
  $('add').textContent=n?'加入下載 · '+n+' 項':'請選擇項目'
  for(const x of selected)x.name.parentElement.hidden=!x.box.checked
}
$('all').onclick=()=>{
  const value=!selected.every(x=>x.box.checked)
  for(const x of selected)x.box.checked=value
  selectedState()
}
function show(items,source){
  $('login').hidden=true
  const pending=items.filter(x=>x.expand&&new URL(x.expand).origin===new URL(source).origin)
  $('batch').hidden=!pending.length
  $('batch').textContent='智能掃描 · 檢查 '+Math.min(12,pending.length)+' 個同站連結'
  if(items.login)loginHint(source)
  else if(items.interactive)message('另有 '+items.interactive+' 個疑似播放按鈕未提供可讀取連結。')
  list=items
  currentSource=source
  selected=[]
  $('choices').replaceChildren()
  $('resultTitle').textContent='分析結果 · '+items.length
  $('samples').hidden=true
  $('results').hidden=false
  $('back').hidden=history.length===0
  for(const item of list){
    const row=make('div','','item'), wrap=make('span')
    wrap.append(make('b',item.title),make('small',item.info))
    const large=item.length>96*1024**2&&nativeFile(item.preview)
    if(large){
      const link=make('a','長按下載')
      link.href=large.href
      link.target='_blank'
      link.rel='noopener noreferrer'
      wrap.append(make('small','超過 96 MB · Safari 可直接儲存 · '+large.hostname))
      row.append(wrap,link)
    }else if(item.expand){
      row.append(wrap,button(item.page?'檢查':'展開',()=>analyse(item.expand,undefined,true)))
    }else{
      const box=make('input'),name=make('input')
      box.type='checkbox'
      box.setAttribute('aria-label','選擇 '+item.title)
      box.checked=items.length===1
      box.onchange=selectedState
      name.type='text'
      name.maxLength=90
      name.autocomplete='off'
      name.setAttribute('aria-label','檔案名稱')
      name.value=clean(item.title.replace(/\.[a-z0-9]{2,5}$/i,''))
      const field=make('label','檔案名稱')
      field.append(name)
      wrap.append(field)
      row.append(box,wrap)
      row.onclick=e=>{if(e.target!==box&&!field.contains(e.target))box.click()}
      selected.push({box,item,name})
    }
    $('choices').append(row)
  }
  selectedState()
  if(items.some(x=>x.live))message('直播請單獨開始，保持前景，再按「結束並保留」。')
}
function loginHint(source){
  const u=new URL(source)
  $('login').href=u.origin
  $('login').textContent='開啟原站 · '+u.hostname
  $('login').hidden=false
  message('可能需要登入或網站授權。請喺原站處理。Scattr 唔會讀取其他分頁嘅登入狀態。')
}
$('batch').onclick=()=>analyse(currentSource,undefined,true,true)
async function batchScan(base,signal){
  const origin=new URL(base).origin
  const waiting=list.filter(x=>x.expand&&new URL(x.expand).origin===origin).slice(0,12)
  const out=[],seen=new Set()
  let failed=0,login=false
  for(const item of list){
    signal.throwIfAborted()
    if(!waiting.includes(item)){out.push(item);continue}
    message('檢查同站連結 '+(waiting.indexOf(item)+1)+' / '+waiting.length+' · '+item.title)
    try{
      const inner=await scan(item.expand,signal,undefined,false)
      const resolved=[]
      for(const child of inner){
        if(child.expand&&item.page&&new URL(child.expand).origin===origin&&/\.m3u8$|\.mpd$/i.test(new URL(child.expand).pathname)&&inner.length===1){
          resolved.push(...await scan(child.expand,signal,undefined,false))
        }else resolved.push(child)
      }
      for(const child of resolved){
        const key=child.expand||child.preview
        if(key&&seen.has(key))continue
        if(key)seen.add(key)
        out.push({...child,title:item.title+' · '+child.title})
      }
    }catch(e){
      signal.throwIfAborted()
      failed++
      login ||= !!e.login
      out.push({...item,info:e.login?'需要登入或存取權限':'未能確認 · 可單獨重試'})
    }
  }
  out.login=login
  out.summary='可選 '+out.filter(x=>!x.expand).length+' 項 · 未能確認 '+failed+' 項'
  return out
}
$('back').onclick=()=>{message();$('native').hidden=true;show(...history.pop())}
function reset(){
  analysis?.abort()
  list=[]
  history=[]
  selected=[]
  currentSource=null
  $('choices').replaceChildren()
  $('results').hidden=true
  $('samples').hidden=false
  $('native').hidden=true
  $('login').hidden=true
  $('login').removeAttribute('href')
  $('originFile').removeAttribute('href')
  $('clear').hidden=!$('url').value
  $('paste').hidden=!!$('url').value
  message()
}
function offerNative(input){
  const u=nativeFile(input)
  if(!u)return
  $('originFile').href=u.href
  $('originFile').textContent=u.hostname+' · '+u.pathname.split('.').pop().toUpperCase()
  $('native').hidden=false
}
function receive(value){
  if(!value.startsWith('SCATTR1:')){
    $('url').value=value
    reset()
    return
  }
  $('url').value=''
  reset()
  let urls
  try{
    if(value.length>600000)throw Error()
    const raw=JSON.parse(value.slice(8))
    if(!Array.isArray(raw)||raw.length>60)throw Error()
    urls=[...new Set(raw.flatMap(v=>{
      if(typeof v!=='string')return []
      try{return [safe(v)]}catch{return []}
    }))]
  }catch{return message('掃描結果不完整，請重新執行捷徑。',true)}
  if(!urls.length)return message('未發現支援嘅來源。請先播放幾秒，再分享網頁。',true)
  const items=urls.map(url=>({
    expand:url,title:url===sample('tide.m3u8')?'潮汐':url===sample('chime.mp3')?'晨鐘':label(url),
    info:'Safari · '+new URL(url).hostname
  }))
  show(items,urls[0])
  message('已匯入 '+items.length+' 個候選。核對網域後再展開，智能掃描只檢查第一個網域。')
}
$('url').onpaste=e=>{
  const value=e.clipboardData?.getData('text/plain').trim()
  if(value?.startsWith('SCATTR1:')){e.preventDefault();receive(value)}
}
$('url').oninput=reset
$('clear').onclick=()=>{$('url').value='';reset();$('url').focus()}
$('paste').onclick=async()=>{
  try{receive((await navigator.clipboard.readText()).trim())}
  catch{$('url').focus();message('請長按輸入欄貼上連結。')}
}
function scanning(on){
  $('go').textContent=on?'取消分析':'分析連結'
  $('go').setAttribute('aria-busy',on)
  $('import').disabled=on
  $('choices').inert=on
  $('results').inert=on
  for(const b of document.querySelectorAll('.sample'))b.disabled=on
}
async function analyse(input,text,expand=false,batch=false){
  if(analysis)return
  if(!expand)reset()
  $('native').hidden=true
  if(expand&&history.length>=5)return message('清單層數太多，請直接輸入播放清單網址。',true)
  scanning(true)
  message('正在檢查來源…')
  const c=analysis=new AbortController()
  let timeout=false
  const timer=setTimeout(()=>{timeout=true;c.abort()},45000)
  try{
    const items=batch?await batchScan(input,c.signal):await scan(input,c.signal,text)
    c.signal.throwIfAborted()
    if(!items.length)throw Error('無可用片源。')
    if(!batch&&items.length===1&&items[0].length>96*1024**2&&nativeFile(input)){
      offerNative(input)
      return message('檔案超出 96 MB，請改用 Safari 儲存。')
    }
    if(expand)history.push([list,currentSource])
    if(input===sample('tide.m3u8'))items[0].title='潮汐'
    if(input===sample('chime.mp3'))items[0].title='晨鐘'
    message(items.summary||'')
    show(items,input)
  }catch(e){
    if(timeout)message('分析超時，請改用單一影音連結。',true)
    else if(!c.signal.aborted){
      message(safeMessage(e),true)
      if(e.login)loginHint(input)
      if(e.unreadable&&!text)offerNative(input)
    }
    else message()
  }finally{
    clearTimeout(timer)
    analysis=null
    scanning(false)
  }
}
$('go').onclick=e=>{if(analysis){e.preventDefault();analysis.abort()}}
$('analyse').onsubmit=e=>{e.preventDefault();analyse($('url').value.trim())}
for(const b of document.querySelectorAll('.sample'))b.onclick=()=>{
  $('url').value=''
  analyse(sample(b.dataset.name))
}
$('import').onclick=()=>$('local').click()
$('local').onchange=async e=>{
  const file=e.target.files[0]
  e.target.value=''
  if(!file)return
  if(file.size>4*1024**2)return message('清單上限為 4 MB。',true)
  const base=$('url').value.trim()
  if(!base)return message('先喺上面填入清單嘅原始 HTTPS 網址，方便解析相對路徑，再匯入檔案。')
  try{await analyse(base,await file.text())}catch{message('未能開啟檔案。',true)}
}

const jobs=[]
let active,lock
function counts(){
  $('empty').hidden=!!jobs.length
  $('count').hidden=!jobs.length
  $('count').textContent=jobs.length
  $('removeDone').hidden=!jobs.some(j=>j.file)
}
function unique(name,ext){
  let i=1,full=name+'.'+ext
  while(jobs.some(j=>j.name===full))full=name+' ('+(++i)+').'+ext
  return full
}
$('add').onclick=()=>{
  const pick=selected.filter(x=>x.box.checked)
  if(!pick.length)return
  if(jobs.length+pick.length>32)return message('最多保留 32 項，請先儲存及清除舊項目。',true)
  if(pick.some(x=>x.item.live)&&(pick.length!==1||jobs.some(j=>j.pending||j===active)))
    return message('請等其他任務完成，再單獨開始一條直播。',true)
  if(active?.item.live)return message('請先結束直播。',true)
  for(const {item,name} of pick){
    const convert=item.ext==='ts'&&$('convert').checked
    const job={item,source:currentSource,pending:true,convert,name:unique(clean(name.value),convert?'mp4':item.ext),
      mime:convert?'video/mp4':item.mime,row:make('div','','job'),state:make('small'),tools:make('div','','tools')}
    job.state.textContent='等候處理'
    job.tools.append(button('移除',()=>remove(job)))
    job.row.append(make('b',job.name),job.state,job.tools)
    $('jobs').append(job.row)
    jobs.push(job)
  }
  for(const x of pick)x.box.checked=false
  selectedState()
  counts()
  page(true)
  $('downloads').focus({preventScroll:true})
  next()
}
async function remove(j){
  if(j===active)return
  const i=jobs.indexOf(j)
  if(i===-1)return
  jobs.splice(i,1)
  j.row.querySelector('video,audio')?.pause()
  j.row.remove()
  if(j.href)URL.revokeObjectURL(j.href)
  counts()
  await j.temp?.clear()
}
$('removeDone').onclick=()=>{
  if(confirm('已經另存檔案？清除後無法從呢個頁面復原。'))
    for(const j of [...jobs])if(j.file)remove(j)
}
function ready(j){
  j.href=URL.createObjectURL(j.file)
  j.state.textContent='可儲存 · '+size(j.file.size)
  const save=button('儲存',()=>{
    const a=make('a')
    a.download=j.name
    a.href=j.href
    document.body.append(a)
    a.click()
    a.remove()
    j.state.textContent='已請求儲存 · 請核對「檔案」或使用分享'
  },'primary')
  j.tools.replaceChildren(save)
  if(navigator.canShare?.({files:[j.file]}))j.tools.append(button('分享',async()=>{
    try{await navigator.share({files:[j.file]})}
    catch(e){if(e.name!=='AbortError')j.state.textContent='分享失敗，請改用儲存。'}
  }))
  if(j.mime!=='video/mp2t')j.tools.append(button('試播',()=>{
    const old=j.row.querySelector('video,audio')
    if(old){old.pause();old.remove();return}
    const player=make(j.mime.startsWith('audio')?'audio':'video')
    player.controls=true
    player.playsInline=true
    player.src=j.href
    player.onerror=()=>{j.state.textContent='瀏覽器唔支援試播呢個格式。'}
    j.row.append(player)
    player.play().catch(()=>{})
  }))
  j.tools.append(button('刪除',()=>{if(confirm('移除暫存檔案？'))remove(j)},'danger'))
}
async function wake(){
  if(!active||!navigator.wakeLock||document.hidden||lock)return
  try{
    const owner=active,held=await navigator.wakeLock.request('screen')
    if(active!==owner||lock){await held.release();return}
    lock=held
    held.addEventListener('release',()=>{if(lock===held)lock=null})
  }catch{}
}
document.addEventListener('visibilitychange',wake)
async function next(){
  if(active)return
  const j=jobs.find(job=>job.pending)
  if(!j)return
  active=j
  j.pending=false
  j.controller=new AbortController()
  j.total=0
  j.stop=false
  const signal=j.controller.signal
  j.state.textContent='正在連線…'
  j.tools.replaceChildren(button('取消',()=>j.controller.abort(),'danger'))
  if(j.item.live)j.tools.prepend(button('結束並保留',e=>{
    j.stop=true
    e.currentTarget.disabled=true
    j.state.textContent='完成目前分段後停止…'
  },'primary'))
  wake()
  try{
    const temp=j.temp=await openTemp(j)
    const bar=make('progress')
    bar.setAttribute('aria-label','下載進度')
    j.row.insertBefore(bar,j.tools)
    const progress=text=>{
      j.state.textContent=text+(j.total?' · '+size(j.total):'')
      const parts=text.match(/(\d+)\s*\/\s*(\d+)/), percent=text.match(/(\d+)%/)
      if(parts)bar.value=Number(parts[1])/Number(parts[2])
      else if(percent)bar.value=Number(percent[1])/100
    }
    const net=network(signal)
    // A failed segment has not reached the writer yet. Keep earlier segments in place.
    const read=net.bytes
    if(!j.item.live)net.bytes=async(...args)=>{
      for(;;){
        try{return await read(...args)}
        catch(e){
          if(!e.retry||signal.aborted)throw e
          j.state.textContent='分段讀取失敗 · 已保留 '+size(j.total)+'，請檢查網絡'
          const resume=button('繼續下載',()=>{},'primary')
          j.tools.prepend(resume)
          await new Promise(resolve=>{
            const finish=()=>{
              signal.removeEventListener('abort',finish)
              resolve()
            }
            resume.onclick=finish
            signal.addEventListener('abort',finish,{once:true})
          })
          resume.remove()
          signal.throwIfAborted()
          j.state.textContent='重試目前分段…'
        }
      }
    }
    await j.item.run({...net,write:j.convert?transmux(temp.write):temp.write,
      progress,stopped:()=>j.stop})
    signal.throwIfAborted()
    j.file=await temp.finish()
    signal.throwIfAborted()
    ready(j)
  }catch(e){
    await j.temp?.clear()
    j.file=null
    j.state.textContent=signal.aborted?'已取消':safeMessage(e)
    j.tools.replaceChildren(button('重試',()=>{
      j.convert=j.item.ext==='ts'&&$('convert').checked
      if(j.item.ext==='ts'){
        j.name=j.name.replace(/\.\w+$/,j.convert?'.mp4':'.ts')
        j.mime=j.convert?'video/mp4':j.item.mime
        j.row.firstChild.textContent=j.name
      }
      j.pending=true
      j.state.textContent='等候重試'
      j.tools.replaceChildren(button('移除',()=>remove(j)))
      next()
    }),button('移除',()=>remove(j),'danger'))
  }finally{
    j.row.querySelector('progress')?.remove()
    active=null
    lock?.release().catch(()=>{})
    lock=null
    counts()
    next()
  }
}
window.addEventListener('beforeunload',e=>{
  if(active||jobs.some(j=>j.file)){e.preventDefault();e.returnValue=true}
})
window.addEventListener('pagehide',e=>{
  if(!e.persisted)for(const j of jobs)if(j.file)j.temp.clear()
})
counts()
cleanup()
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{})
