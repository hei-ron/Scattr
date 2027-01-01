import {hls} from './hls.js'
import {network,size} from './media.js'
import {openTemp} from './storage.js'
const $=id=>document.getElementById(id)
const tabId=Number(location.hash.slice(1))
const say=text=>$('status').textContent=text
let sources=[],tracks=[],active,checked,stop=false,ready,revision=0
const source=()=>sources[Number($('source').value)]
function reset(){
  tracks=[]
  checked=null
  $('panel').hidden=true
}
async function refresh(){
  const seq=++revision
  const {watched={},captures=[]}=await chrome.storage.session.get(['watched','captures'])
  if(seq!==revision)return
  const previous=source()
  sources=watched[tabId]?captures.filter(x=>x.tabId===tabId&&x.kind==='HLS · M3U8'&&x.url.startsWith('https://')).reverse():[]
  const keep=sources.findIndex(s=>s.url===previous?.url)
  $('source').replaceChildren(...sources.map((s,i)=>new Option((i+1)+' · '+new URL(s.url).hostname+' · '+
    (/https?:|\?/.test(s.title)?'HLS':s.title.slice(0,75)),String(i))))
  if(keep>=0)$('source').selectedIndex=keep
  else{
    reset()
    if(active?.recording)stop=true
    else active?.controller.abort()
  }
  if(!active&&!ready)say(!watched[tabId]?'原分頁已停止監察。':!sources.length?'等候原分頁播放 HLS…':sources.length+' 個 HLS 候選，請檢查直播。')
  $('check').disabled=!!active||!!ready||!sources.length
}
chrome.storage.onChanged.addListener((changes,area)=>{
  if(area==='session'&&(changes.captures||changes.watched))refresh()
})
$('source').onchange=()=>{reset();say('請檢查新片源。')}
function controls(){
  $('check').disabled=!!active||!!ready||!sources.length
  $('source').disabled=$('track').disabled=$('start').disabled=!!active||!!ready
  $('stop').hidden=!active?.recording
  $('cancel').hidden=!active
  $('save').hidden=$('discard').hidden=!ready
}
function message(e){
  if(e.name==='AbortError')return '已取消。'
  if(e.name==='QuotaExceededError')return '裝置可用空間不足。'
  return e.constructor===Error&&/[\u3400-\u9fff]/.test(e.message)&&!e.message.includes('://')?e.message:'來源無法使用。'
}
$('check').onclick=async()=>{
  reset()
  const url=source().url
  const controller=new AbortController()
  active={controller}
  controls()
  say('正在檢查直播…')
  const timer=setTimeout(()=>controller.abort(),45000)
  try{
    const ctx=network(controller.signal)
    const options=await hls(url,await ctx.readText(url),ctx)
    controller.signal.throwIfAborted()
    if(url!==source()?.url)return
    tracks=options.filter(o=>o.live)
    if(!tracks.length)return say('此清單已完結，請用一般下載佇列。')
    checked=url
    $('track').replaceChildren(...tracks.map((o,i)=>new Option(o.title+' · '+o.info,String(i))))
    $('panel').hidden=false
    say('已找到直播，請確認錄製權限。')
  }catch(e){say(message(e))}
  finally{clearTimeout(timer);active=null;controls()}
}
$('stop').onclick=()=>{stop=true;say('等候目前分段完成…')}
$('cancel').onclick=()=>active?.controller.abort()
$('start').onclick=async()=>{
  const track=tracks[Number($('track').value)]
  if(!track||checked!==source()?.url||active||ready)return
  const job=active={controller:new AbortController(),recording:true,total:0,
    name:'Scattr-'+Date.now()+'.'+track.ext,mime:track.mime}
  stop=false
  controls()
  say('正在等候第一個完整分段…')
  const signal=job.controller.signal
  let temp
  try{
    temp=await openTemp(job)
    await track.run({...network(signal),write:temp.write,stopped:()=>stop,progress:text=>say(text+' · '+size(job.total))})
    signal.throwIfAborted()
    const file=await temp.finish()
    signal.throwIfAborted()
    $('save').href=URL.createObjectURL(file)
    $('save').download=job.name
    ready=temp
    say('已錄製 '+size(file.size)+'，請先另存再離開。')
  }catch(e){await temp?.clear();say(message(e))}
  finally{active=null;controls()}
}
$('discard').onclick=async()=>{
  if(!ready||!confirm('已另存檔案？移除後無法復原。'))return
  URL.revokeObjectURL($('save').href)
  $('save').removeAttribute('href')
  await ready.clear()
  ready=null
  controls()
  say('暫存已清除。')
}
window.addEventListener('beforeunload',e=>{
  if(active?.recording||ready){e.preventDefault();e.returnValue=true}
})
window.addEventListener('pagehide',()=>{active?.controller.abort();ready?.clear()})
refresh()
