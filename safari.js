// Self-contained so the Shortcuts action can run offline on the selected page.
function capture(){
  const found=new Map()
  function add(raw,player=false){
    if(!raw||found.size>=60)return
    try{
      const url=new URL(raw,document.baseURI)
      url.hash=''
      if(url.protocol!=='https:'||url.username||url.password||url.href.length>8192)return
      if(/\/(?:seg(?:ment)?|chunk|fragment|init|part)[-_]?\d*\./i.test(url.pathname))return
      if(!player&&!/\.(m3u8|mpd|mp4|mov|webm|m4a|mp3|flac|ogg|opus|wav|aac)$/i.test(url.pathname))return
      found.set(url.href,url.href)
    }catch{}
  }
  for(const el of document.querySelectorAll('video,audio')){
    if(el.mediaKeys)continue
    add(el.currentSrc,true)
    add(el.getAttribute('src'),true)
    for(const source of el.querySelectorAll('source[src]'))add(source.src,true)
  }
  for(const entry of performance.getEntriesByType('resource').reverse()){
    if(/\.(m3u8|mpd)(?:[?#]|$)/i.test(entry.name))add(entry.name)
  }
  for(const el of document.querySelectorAll('a[href],[data-video],[data-playlist],[data-src]')){
    for(const attr of ['href','data-video','data-playlist','data-src'])add(el.getAttribute(attr))
  }
  completion('SCATTR1:'+JSON.stringify([...found.values()]))
}
export const shortcutCode='('+capture.toString()+')()'
