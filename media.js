import {hls} from './hls.js'
import {dash, segmented, checkMp4} from './lists.js'

const MiB = 1024 ** 2
const media = {mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm',m4a:'audio/mp4',
  mp3:'audio/mpeg',aac:'audio/aac',ogg:'audio/ogg',opus:'audio/ogg',flac:'audio/flac',wav:'audio/wav'}
const manifests = ['m3u8','mpd','json']
const demo = new URL('./demo/', location.href).href
export const sample = name => demo + name
const isDemo = url => url.startsWith(demo) && /^(tide(?:\.m3u8|[012]\.ts)|chime\.mp3)$/.test(url.slice(demo.length))
export const size = n => n >= MiB ? (n / MiB).toFixed(1)+' MB' : Math.ceil(n / 1024)+' KB'
function fail(s){throw new Error(s)}
export function safe(url) {
  let u
  try { u = new URL(url) } catch { fail('請貼上完整 HTTPS 網址。') }
  u.hash = ''
  if (isDemo(u.href)) return u.href
  const h = u.hostname.replace(/\.$/,'')
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.origin === location.origin ||
      u.href.length > 8192 || !h.includes('.') || /(?:^|\.)(?:local|localhost|internal|home|lan|arpa)$|^[\d.]+$|:/.test(h))
    fail('只接受公開 HTTPS 網域，請勿加入帳戶資料或內部網址。')
  if (/(^|\.)(spotify\.com|youtube\.com|youtu\.be|instagram\.com)$/.test(h))
    fail('未能直接讀取呢個平台。請使用平台提供嘅下載或資料匯出功能。')
  return u.href
}
function extOf(url) {return new URL(url).pathname.split('.').pop().toLowerCase()}
export function nativeFile(input){
  try{
    const url=safe(input)
    if(!isDemo(url)&&Object.hasOwn(media,extOf(url)))return new URL(url)
  }catch{}
}
export function label(url) {
  const u = new URL(url)
  let name = u.pathname.split('/').pop() || u.hostname
  try {name = decodeURIComponent(name)} catch {}
  return name.length > 65 || /[A-Za-z0-9_-]{28}/.test(name) ? u.hostname : name
}
export function clean(s) {
  return s.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().replace(/^\.+|\.+$/g,'').slice(0,90) || 'Scattr'
}

// Fetches stay on the device. Only bundled demo files may use the Site session.
async function request(url, signal, range, consume) {
  url = safe(url)
  signal.throwIfAborted()
  const ac = new AbortController()
  const cancel = () => ac.abort()
  signal.addEventListener('abort',cancel,{once:true})
  let timer
  const reset = () => {clearTimeout(timer); timer=setTimeout(cancel,20000)}
  reset()
  try {
    const res = await fetch(url, {signal:ac.signal, mode:'cors', redirect:'error',
      credentials:isDemo(url)?'same-origin':'omit',cache:'no-store',referrerPolicy:'no-referrer',
      headers:range ? {Range:'bytes='+range.start+'-'+range.end} : {}})
    if (!res.ok) {
      const e = new Error('來源回應 HTTP '+res.status+'，請確認連結有效同可公開讀取。')
      e.login = res.status===401||res.status===403
      e.retry = [408,429,500,502,503,504].includes(res.status)
      throw e
    }
    if (!res.body || (range ? res.status!==206 : res.status!==200)) fail('來源未提供所需嘅完整內容或分段範圍。')
    const cr=res.headers.get('Content-Range')
    if(range && cr && !cr.startsWith('bytes '+range.start+'-'+range.end+'/')) fail('來源回傳嘅分段位置不符。')
    const length=res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length'))
    const type=(res.headers.get('content-type')||'').toLowerCase().split(';')[0].trim()
    return await consume({type,length,read:async(limit,progress=()=>{})=>{
      if(length>limit)fail('檔案太大，請改用電腦版。')
      const reader=res.body.getReader(), chunks=[]
      let n=0
      for(;;){
        reset()
        const {done,value}=await reader.read()
        if(done)break
        n+=value.length
        if(n>limit)fail('檔案超出手機處理上限。')
        chunks.push(value)
        progress(n,length)
      }
      if(!n || (range && n!==range.end-range.start+1) || (length && n!==length && /^(video|audio)\//.test(type)))
        throw Object.assign(Error('分段大小不符或內容為空。'),{retry:true})
      const data=new Uint8Array(n)
      let off=0
      for(const chunk of chunks){data.set(chunk,off);off+=chunk.length}
      return data
    }})
  } catch(e) {
    signal.throwIfAborted()
    if (ac.signal.aborted || e instanceof TypeError) {
      const err = new Error(ac.signal.aborted?'來源 20 秒未有回應。':'無法讀取。請檢查網絡、跨網站存取權限（CORS）或重新導向。')
      err.unreadable=true
      err.retry=true
      throw err
    }
    throw e
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
    ac.abort()
  }
}
const decoder=new TextDecoder()
export function network(signal){
  return {
    signal,
    readText:url=>request(url,signal,null,async r=>decoder.decode(await r.read(4*MiB))),
    bytes:async(url,range)=>{
      for(let i=0;;i++){
        try{return await request(url,signal,range,r=>r.read(32*MiB))}
        catch(e){
          if(!e.retry || i>=2 || signal.aborted)throw e
          await new Promise(resolve=>setTimeout(resolve,600*(i+1)))
        }
      }
    }
  }
}

function direct(url, ext, length){
  const mime=media[ext]
  return {title:label(url),length,info:[mime.startsWith('audio')?'音訊':'影片',ext.toUpperCase(),length?size(length):'',new URL(url).hostname].filter(Boolean).join(' · '),
    ext,mime,live:false,preview:url,
    async run({signal,write,progress}){
      const bytes=await request(url,signal,null,r=>r.read(96*MiB,(n,l)=>progress(l?Math.round(100*n/l)+'%':'讀取 '+size(n))))
      const head=new TextDecoder('latin1').decode(bytes.subarray(0,16))
      if(['mp4','m4a','mov'].includes(ext))checkMp4(bytes,'file')
      else if(ext==='webm'){
        if(!head.startsWith('\x1aEß£') || new TextDecoder('latin1').decode(bytes.subarray(0,65536)).includes('\x50\x35\x81'))
          fail('WebM 格式不符或包含內容保護。')
      } else if(!({mp3:/^(?:ID3|\xff[\xe0-\xff])/,aac:/^(?:ID3|\xff[\xf0-\xff])/,flac:/^(?:fLaC|ID3)/,
          wav:/^RIFF....WAVE/s,ogg:/^OggS/,opus:/^OggS/})[ext]?.test(head))fail('聲音檔案格式不符。')
      await write(bytes)
    }}
}

// Extract candidates without executing markup or fetching embedded resources.
function links(text,object,base,smart=false){
  const found=new Map()
  function add(value,title){
    if(typeof value!=='string'||found.size>=60||value.length>8192)return
    try{
      const url=safe(new URL(value.replace(/&amp;/gi,'&'),base).href)
      const ext=extOf(url)
      if(url===base || !(Object.hasOwn(media,ext)||manifests.includes(ext)) ||
          /(?:^|\/)(?:seg(?:ment)?|chunk|fragment|init|part)[-_]?\d*\./i.test(new URL(url).pathname))return
      if(!found.has(url))found.set(url,{url,title:typeof title==='string'&&title&&!/https?:|\?/.test(title)?title.slice(0,100):label(url),ext})
    }catch{}
  }
  let login=false,interactive=0
  if(smart&&text){
    // Template content never enters the document. No scripts, clicks, forms or remote images.
    const tpl=document.createElement('template')
    tpl.innerHTML=text
    const root=tpl.content
    login=!!root.querySelector('input[type=password],input[autocomplete="current-password"]')
    const episode=/\b(?:ep(?:isode)?|lesson|chapter|part|season)\s*[.#:-]?\s*\d+|第\s*[零一二三四五六七八九十百\d]+\s*[集話課期章]|播放|\b(?:watch|play)\b/i
    const nodes=root.querySelectorAll('a[href],button,[role=button],video,audio,source,[data-src],[data-video],[data-url],[data-href],[data-playlist]')
    for(const node of Array.from(nodes).slice(0,2000)){
      if(found.size>=60)break
      const img=node.querySelector('img')
      const name=(node.getAttribute('aria-label')||node.title||node.textContent.trim()||img?.alt||'').replace(/\s+/g,' ').slice(0,100)
      const raw=node.getAttribute('data-video')||node.getAttribute('data-playlist')||node.getAttribute('data-src')||
        node.getAttribute('data-url')||node.getAttribute('data-href')||node.getAttribute('href')||node.getAttribute('src')
      const likely=episode.test(name)||!!img
      if(!raw||raw.startsWith('#')||/^javascript:/i.test(raw)){if(likely)interactive++;continue}
      try{
        const url=safe(new URL(raw,base).href)
        add(url,name)
        if(found.has(url)||url===base||new URL(url).origin!==new URL(base).origin)continue
        const u=new URL(url)
        if(!likely&&!/\/(?:episodes?|lessons?|watch|videos?|play)\//i.test(u.pathname))continue
        if(!/^\/(?:[\w.-]+\/)*[\w.-]*$/.test(u.pathname)||/delete|remove|logout|signout|purchase|order|cart|subscribe|payment|checkout|confirm|action|account/i.test(u.pathname))continue
        if([...u.searchParams.keys()].some(k=>! /^(id|v|ep|episode|lesson|video|season|part)$/i.test(k)))continue
        if(!/\/(?:episodes?|lessons?|chapters?|watch|videos?|play|courses?)(?:[./_-]|$)/i.test(u.pathname)&&!episode.test(name))continue
        found.set(url,{url,title:name||label(url),page:true})
      }catch{}
    }
  }
  if(object){
    const todo=[object]
    for(let n=0;todo.length&&n<20000;n++){
      const item=todo.pop()
      if(!item||typeof item!=='object'||item.drm||item.encrypted||item.contentProtection||item.encryption)continue
      for(const [key,v] of Object.entries(item)){
        if(/^(segments|fragments|keys|headers|cookies|license)$/i.test(key))continue
        if(typeof v==='string')add(v,item.title||item.name)
        else if(v&&typeof v==='object'&&todo.length<20000)todo.push(v)
      }
    }
  } else {
    const normalized=text.replace(/\\\//g,'/').replace(/\\u0026/gi,'&')
    if(/contentprotection|encrypted-media|controlslist\s*=\s*["'][^"']*nodownload/i.test(normalized))fail('網頁有內容保護或限制下載標記。')
    for(const m of normalized.matchAll(/["']([^"'<>\\\s]{1,4096}\.(?:m3u8|mpd|mp4|m4a|mov|mp3|flac|aac|wav|ogg|opus|webm|json)(?:\?[^"'<>\\\s]*)?)["']/ig)){
      add(m[1])
      if(found.size>=60)break
    }
  }
  if(!found.size&&login)throw Object.assign(Error('偵測到登入表格。請到原站登入，Scattr 無法沿用另一分頁嘅登入狀態。'),{login:true})
  if(!found.size&&interactive)fail('發現可能嘅播放按鈕，但未提供連結。請喺原站播放，再用 Safari 掃描或 Chrome 選定分頁偵測。')
  if(!found.size)fail('搵唔到支援嘅影音連結。動態網頁請改用 Safari 掃描或 Chrome 選定分頁偵測。')
  const result=[...found.values()].map(({url,title,ext,page})=>page?
    {title,expand:url,page:true,info:'候選集數 · 尚未確認'}:Object.hasOwn(media,ext)?
    {...direct(url,ext),title}:{title,expand:url,info:ext.toUpperCase()+' · '+new URL(url).hostname})
  result.login=login
  result.interactive=interactive
  return result
}

export async function scan(input,signal,localText,smart=true){
  const url=safe(input)
  let text=localText
  if(text===undefined){
    const result=await request(url,signal,null,async r=>{
      const ext=extOf(url)
      const detected=Object.keys(media).find(k=>media[k]===r.type)
      if(!/mpegurl|dash\+xml|json|text\//.test(r.type) && !manifests.includes(ext) && (detected||Object.hasOwn(media,ext)))
        return direct(url,Object.hasOwn(media,ext)?ext:detected,r.length)
      return decoder.decode(await r.read(4*MiB))
    })
    if(typeof result!=='string')return [result]
    text=result
  }
  text=text.trim()
  if(text.startsWith('#EXTM3U'))return hls(url,text,network(signal))
  if(/<MPD(?:\s|>)/i.test(text))return dash(url,text)
  if(/^[\[{]/.test(text)){
    let obj
    try{obj=JSON.parse(text)}catch{fail('JSON 格式有誤。')}
    const tracks=segmented(url,obj)
    if(tracks.length)return tracks
    return links('',obj,url)
  }
  return links(text,null,url,smart)
}

// A TS segment must produce a stable set of tracks throughout the recording.
export function transmux(write){
  const mux=new globalThis.muxjs.Transmuxer({remux:true})
  let output=[],kind
  mux.on('data',part=>output.push(part))
  return async data=>{
    output=[]
    mux.push(data)
    mux.flush()
    if(output.length!==1 || (kind&&kind!==output[0].type)) fail('無法轉成 MP4，請關閉轉換後再試。')
    const part=output[0]
    if(!kind){
      kind=part.type
      checkMp4(part.initSegment,'init')
      await write(part.initSegment)
    }
    checkMp4(part.data,'fragment')
    await write(part.data)
  }
}
