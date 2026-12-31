// Copied into Shortcuts. No external code, network requests, storage or form access.
function capture(){
  const media=new Map(),pages=new Map(),frames=new Set(),seen=new Set()
  const stats={players:0,frames:0,blobs:0,blocked:0,partial:0}
  const suffix=/\.(?:m3u8|mpd|mp4|mov|webm|m4a|mp3|flac|ogg|opus|wav|aac)$/i
  const sensitive=/^(?:access_token|authorization|password|cookie|sessionid)$/i
  let budget=16000,jsonBudget=1500000
  function inspect(root){
    if(!root||seen.has(root)||seen.size>=48||budget<=0)return
    seen.add(root)
    const doc=root.ownerDocument||root
    function add(raw,kind,explicit=false){
      if(typeof raw!=='string'||!raw||raw.length>8192||raw.startsWith('#'))return
      try{
        const u=new URL(raw,doc.baseURI)
        u.hash=''
        if(u.protocol!=='https:'||u.username||u.password||u.href.length>8192||
           [...u.searchParams.keys()].some(k=>sensitive.test(k)))return
        const p=u.pathname
        if(/\.(?:ts|m4s|vtt|jpe?g|png|gif|webp|svg|css|js|key)$/i.test(p)||
          /\/(?:seg(?:ment)?|chunk|fragment|init|part)[-_.]?\d*\./i.test(p))return
        if(kind==='episode'){
          if(pages.size<12&&u.origin===doc.location.origin&&
            /^\/(?:[\w.-]+\/)*(?:watch|episodes?|lessons?|videos?|play)\/[\w.-]+\/?$/i.test(p)&&
            !u.search&&!/logout|delete|purchase|account|checkout|action|subscribe|remove/i.test(p))
            pages.set(u.href,kind)
          return
        }
        if(!explicit&&!suffix.test(p)&&! /\/(?:manifest|playlist|player|stream|master)(?:[-_]\w+)?\.json$/i.test(p))return
        if(media.size<60&&!media.has(u.href))media.set(u.href,kind)
      }catch{}
    }
    function embedded(node){
      if(node.textContent.length>jsonBudget)return
      jsonBudget-=node.textContent.length
      try{
        const stack=[JSON.parse(node.textContent)]
        while(stack.length&&budget>0&&media.size<60){
          const obj=stack.pop()
          if(!obj||typeof obj!=='object'||obj.drm||obj.encrypted||obj.contentProtection||obj.encryption)continue
          for(const [key,v] of Object.entries(obj)){
            if(--budget<0)return
            if(/^(?:segments|fragments|keys|license|cookies|headers|session|token|user)$/i.test(key))continue
            if(typeof v==='string'&&/^(?:contentUrl|url|file|src|source|hls|dash|manifest|playlist|videoUrl|audioUrl|playbackUrl|\d+)$/i.test(key))
              add(v,'json',/^(?:contentUrl|hls|dash|manifest|playlist|videoUrl|audioUrl|playbackUrl)$/i.test(key))
            else if(v&&typeof v==='object')stack.push(v)
          }
        }
      }catch{}
    }
    const players=root.querySelectorAll('video,audio')
    stats.players+=players.length
    if([...players].some(el=>el.mediaKeys||el.webkitKeys||/\bnodownload\b/i.test(el.getAttribute('controlslist'))||el.srcObject)){
      stats.blocked++
      return
    }
    for(const el of players){
      if([el.currentSrc,el.src].some(s=>s?.startsWith('blob:')))stats.blobs++
      add(el.currentSrc,'player',true)
      add(el.getAttribute('src'),'player',true)
      for(const s of el.querySelectorAll('source[src]'))add(s.src,'player',true)
    }
    if(root===doc){
      const entries=doc.defaultView?.performance?.getEntriesByType('resource')||[]
      for(const e of entries.slice(-1000).reverse()){
        if(/\.(?:mpd|m3u8)(?:[?#]|$)|\/(?:manifest|playlist)(?:[/?#]|$)/i.test(e.name))add(e.name,'network',true)
        else if(/^(video|audio|fetch|xmlhttprequest)$/i.test(e.initiatorType))add(e.name,'network')
      }
    }
    for(const el of root.querySelectorAll('meta[property^="og:video"],meta[property^="og:audio"],meta[itemprop="contentUrl"],link[as="video"],link[as="audio"]')){
      if(!/:(?:width|height|type)$/.test(el.getAttribute('property')||''))add(el.content||el.href,'metadata',true)
    }
    for(const el of root.querySelectorAll('iframe,frame')){
      try{
        if(el.contentDocument){inspect(el.contentDocument);continue}
      }catch{}
      stats.frames++
      if(frames.size>=6||!el.src)continue
      try{
        const u=new URL(el.src)
        if(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&
          /^\/(?:[\w-]+\/)*(?:embed|video|player|watch)\/[\w-]{1,80}\/?$/i.test(u.pathname))
          frames.add(u.href)
      }catch{}
    }
    for(const node of root.querySelectorAll('script[type="application/ld+json"],script[type="application/json"]'))embedded(node)
    for(const el of root.querySelectorAll('*')){
      if(--budget<0)break
      if(el.shadowRoot)inspect(el.shadowRoot)
      if(el.tagName==='A'){
        add(el.getAttribute('href'),'link')
        if(/episode|lesson|第.{1,8}[集課話]|播放|\bep\s*\d/i.test(el.textContent.slice(0,120)))add(el.getAttribute('href'),'episode')
      }
      for(const k of ['data-video','data-playlist','data-src','data-hls','data-mpd','data-video-url','data-stream','data-m3u8','data-url']){
        if(el.hasAttribute(k))add(el.getAttribute(k),'link')
      }
    }
  }
  try{inspect(document)}catch{stats.partial=1}
  if(budget<=0||seen.size>=48||media.size>=60)stats.partial=1
  const items=[...media,...pages].slice(0,60)
  completion('SCATTR2:'+JSON.stringify({items,stats,frames:[...frames]}))
}
export const shortcutCode='('+capture.toString()+')()'

// A Safari bookmark has no Shortcuts completion handler. Copy only on explicit activation.
function copyReport(text){
  const manual=()=>prompt('請複製掃描結果，然後返回 Scattr 貼上。',text)
  if(!navigator.clipboard?.writeText)return manual()
  navigator.clipboard.writeText(text).then(()=>alert('已複製掃描結果。請返回 Scattr，按「貼上」。'),manual)
}
export const bookmarkCode='javascript:'+encodeURIComponent('void (function(completion){'+shortcutCode+'})('+copyReport.toString()+')')
