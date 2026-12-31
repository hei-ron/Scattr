import {network,scan,clean,size,sample,transmux,nativeFile,safe,label} from './media.js?v=2.5.0'
import {shortcutCode,bookmarkCode} from './safari.js?v=2.5.0'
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
$('rescan').onclick=$('safari').onclick=()=>sheet('shortcut','Safari 掃描')
function copySetup(id,field,code,success){
  const btn=$(id),box=$(field)
  box.value=code
  btn.disabled=false
  btn.onclick=async()=>{
    try{
      await navigator.clipboard.writeText(code)
      btn.textContent=success
    }catch{
      box.closest('details').open=true
      box.select()
      btn.textContent='請長按程式碼複製'
    }
  }
}
copySetup('copyCode','code',shortcutCode,'已複製 · 貼入捷徑')
copySetup('copyBookmark','bookmark',bookmarkCode,'已複製 · 貼入書籤網址')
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
    e.message:'無法處理此來源，請確認格式及可用空間。'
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
  const origins=new Set(items.filter(x=>x.expand).map(x=>new URL(x.expand).origin))
  const origin=new URL(source).origin
  $('domains').replaceChildren()
  for(const key of origins){
    const option=make('option',new URL(key).hostname)
    option.value=key
    option.selected=key===origin
    $('domains').append(option)
  }
  $('domainRow').hidden=origins.size<2
  function updateBatch(){
    const count=items.filter(x=>x.expand&&new URL(x.expand).origin===$('domains').value).length
    $('batch').hidden=!count
    $('batch').textContent='檢查 '+Math.min(12,count)+' 個連結 · '+($('domains').selectedOptions[0]?.textContent||'')
  }
  $('domains').onchange=updateBatch
  updateBatch()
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
    const direct=item.external&&nativeFile(item.expand)||item.length>96*1024**2&&nativeFile(item.preview)
    if(direct){
      const link=make('a','長按連結下載')
      link.href=direct.href
      link.target='_blank'
      link.rel='noopener noreferrer'
      wrap.append(make('small',item.external?'請核對網域，再使用 Safari 嘗試儲存。':'超過 96 MB · '+direct.hostname),link)
      row.append(wrap)
      if(item.external)row.append(button('重試',()=>analyse(item.expand,undefined,true)))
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
  $('login').textContent='開啟原網站 · '+u.hostname
  $('login').hidden=false
  message('可能需要登入或網站授權。請在原網站完成驗證。Scattr 不會讀取其他分頁的登入狀態。')
}
function officialHelp(platform){
  const [title,url]=platform==='spotify.com'?
    ['Spotify 離線收聽','https://support.spotify.com/article/listen-offline/']:
    platform==='instagram.com'?
    ['Instagram 匯出個人資料','https://help.instagram.com/181231772500920']:
    ['YouTube 下載自己上載的影片','https://support.google.com/youtube/answer/56100?hl=zh-Hant']
  $('login').href=url
  $('login').textContent=title+' ↗'
  $('login').hidden=false
}
$('batch').onclick=()=>analyse($('domains').value,undefined,true,true)
async function batchScan(base,signal){
  const origin=new URL(base).origin
  const waiting=list.filter(x=>x.expand&&new URL(x.expand).origin===origin).sort((a,b)=>Number(!!a.failed)-Number(!!b.failed)).slice(0,12)
  const out=[],seen=new Set(list.filter(x=>!x.expand).map(x=>x.preview).filter(Boolean))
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
      out.push({...item,failed:true,external:!!e.unreadable,info:(e.login?'需要登入或存取權限':e.unreadable?'跨站限制或網絡錯誤':'未能確認')+' · '+new URL(item.expand).hostname})
    }
  }
  out.login=login
  out.summary='本次檢查 '+waiting.length+' 項 · 未能確認 '+failed+' 項'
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
  $('report').hidden=true
  $('players').replaceChildren()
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
const types=new Map(Object.entries({
  player:'播放器',network:'載入記錄',metadata:'影音標記',json:'JSON 資料',link:'網頁連結',episode:'候選集數'
}))
function receive(value){
  if(!/^SCATTR[12]:/.test(value)){
    $('url').value=value
    reset()
    return
  }
  $('url').value=''
  reset()
  const items=[],seen=new Set(),notes=[]
  const legacy=value.startsWith('SCATTR1:')
  try{
    if(value.length>600000)throw Error()
    const raw=JSON.parse(value.slice(8))
    const rows=legacy&&Array.isArray(raw)?raw.map(x=>[x,'link']):raw.items
    if(!Array.isArray(rows)||rows.length>60)throw Error()
    const stats=raw.stats||{}
    if(legacy)notes.push('舊版捷徑無法提供診斷。請在「Safari 掃描」複製新版程式，替換原有 JavaScript。')
    else{
      if(Number.isSafeInteger(stats.players))notes.push('偵測到 '+stats.players+' 個播放器。')
      if(stats.blocked)notes.push('已略過含播放限制或即時媒體物件的區域。')
      if(stats.frames)notes.push('部分嵌入頁面無法讀取。請使用網站提供的連結，在原播放器頁面再次掃描。')
      if(stats.blobs)notes.push('播放器使用臨時 blob 網址，無法直接儲存。')
      if(stats.partial)notes.push('部分內容未能完成掃描。')
      // A cross-origin player is offered for manual navigation only.
      if(Array.isArray(raw.frames))for(const frame of raw.frames.slice(0,6)){
        if(typeof frame!=='string')continue
        try{
          const u=new URL(safe(frame))
          if(u.search||!/^\/(?:[\w-]+\/)*(?:embed|video|player|watch)\/[\w-]{1,80}\/?$/i.test(u.pathname))continue
          const link=make('a','開啟播放器 '+($('players').childElementCount+1)+' · '+u.hostname+' ↗')
          link.href=u.href
          link.target='_blank'
          link.rel='noopener noreferrer'
          $('players').append(link)
        }catch{}
      }
    }
    for(const row of rows){
      if(!Array.isArray(row)||typeof row[0]!=='string'||!types.has(row[1]))continue
      const [rawUrl,kind]=row
      let url
      try{url=safe(rawUrl)}catch{continue}
      if(seen.has(url))continue
      seen.add(url)
      const u=new URL(url)
      const page=kind==='episode'
      if(page&&(u.search||!/^\/(?:[\w.-]+\/)*(?:watch|episodes?|lessons?|videos?|play)\/[\w.-]+\/?$/i.test(u.pathname)||
         /logout|delete|purchase|account|checkout|action|subscribe|remove/i.test(u.pathname)))continue
      const title=url===sample('tide.m3u8')?'潮汐':url===sample('chime.mp3')?'晨鐘':label(url)
      items.push({expand:url,page,title,info:types.get(kind)+' · '+u.hostname})
    }
    if(rows.length>items.length)notes.push('已略過重複或不支援的連結。')
  }catch{return message('掃描結果不完整，請重新執行捷徑。',true)}
  $('report').hidden=false
  $('diagnosis').textContent=notes.join(' ')
  if(!items.length)return message('沒有可用來源。請檢查下方的掃描報告。',true)
  show(items,items[0].expand)
  message('已匯入 '+items.length+' 個候選來源。請核對網域後展開，或按網域批次檢查。')
}
$('url').onpaste=e=>{
  const value=e.clipboardData?.getData('text/plain').trim()
  if(/^SCATTR[12]:/.test(value)){e.preventDefault();receive(value)}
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
  if(expand&&!batch&&history.length>=5)return message('清單層數太多，請直接輸入播放清單網址。',true)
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
    if(expand){
      if(history.length>=5)history.shift()
      history.push([list,currentSource])
    }
    if(input===sample('tide.m3u8'))items[0].title='潮汐'
    if(input===sample('chime.mp3'))items[0].title='晨鐘'
    message(items.summary||'')
    show(items,input)
  }catch(e){
    if(timeout)message('分析超時，請改用單一影音連結。',true)
    else if(!c.signal.aborted){
      message(safeMessage(e),true)
      if(e.login)loginHint(input)
      if(e.platform)officialHelp(e.platform)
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
for(const b of document.querySelectorAll('.sample[data-name]'))b.onclick=()=>{
  $('url').value=''
  analyse(sample(b.dataset.name))
}
$('muxSample').onclick=()=>{
  $('url').value='https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
  analyse($('url').value)
}
$('import').onclick=()=>$('local').click()
$('local').onchange=async e=>{
  const file=e.target.files[0]
  e.target.value=''
  if(!file)return
  if(file.size>4*1024**2)return message('清單上限為 4 MB。',true)
  const base=$('url').value.trim()
  if(!base)return message('請先在上方輸入清單的原始 HTTPS 網址，方便解析相對路徑，再匯入檔案。')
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
    return message('請等待其他任務完成，再單獨開始一項直播。',true)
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
  if(confirm('是否已另存檔案？清除後無法從此頁面復原。'))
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
    player.onerror=()=>{j.state.textContent='瀏覽器不支援試播此格式。'}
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
