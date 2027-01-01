// Keep click history inside the document so each network request can use its start time.
(() => {
  if (globalThis.streamLessonClicks) return;
  globalThis.streamLessonClicks = [];
  let enabled = false;
  const encrypted = new WeakSet();
  const mediaTypes = new Map();
  // Inspect the selected frame's loaded media elements, never segment traffic.
  // URLs only leave the frame on a popup scan, never in badge notifications.
  globalThis.scattrFiles = () => {
    if (!enabled) return [];
    const files = [];
    for (const media of document.querySelectorAll('audio,video')) {
      if (!media.currentSrc || media.srcObject || media.mediaKeys || encrypted.has(media) ||
          media.controlsList?.contains('nodownload') || media.error || media.readyState < 1 ||
          !Number.isFinite(media.duration) || media.duration <= 0) continue;
      let url;
      try { url = new URL(media.currentSrc); } catch { continue; }
      if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 8192) continue;
      url.hash = '';
      const ext = url.pathname.match(/\.(mp3|m4a|wav|ogg|oga|opus|flac|mp4|m4v|webm|mov|ogv)$/i)?.[1] ||
        (!/\.(?:ts|m4s|m3u8|mpd|json)$/i.test(url.pathname) && mediaTypes.get(url.href));
      if (!ext || /(?:^|[\/_.-])(?:init|chunk|frag(?:ment)?|seg(?:ment)?|part)[-_.]?\d*\./i.test(url.pathname) ||
          /[?&](?:range|bytestart|byteend|segment|part)=/i.test(url.search)) continue;
      const label = media.title || media.getAttribute('aria-label') || document.title || '';
      const title = /https?:\/\/|\?[^ ]+=/i.test(label) ? 'Scattr' : label || 'Scattr';
      files.push({url:url.href, ext:ext.toLowerCase(), title:title.slice(0,128),
        seconds:Math.round(media.duration), audio:media.localName==='audio'||!media.videoWidth});
      if (files.length === 40) break;
    }
    return files;
  };
  let directTimer;
  function directChange(event) {
    if (!enabled || !event.isTrusted || !(event.target instanceof HTMLMediaElement)) return;
    if (event.type === 'encrypted') encrypted.add(event.target);
    if (event.type === 'emptied') encrypted.delete(event.target);
    if (!directTimer) directTimer=setTimeout(()=>{
      directTimer=null;
      if (enabled) chrome.runtime.sendMessage({action:'directChanged'}).catch(()=>{});
    },150);
  }
  for (const name of ['loadedmetadata','encrypted','emptied','error'])
    document.addEventListener(name,directChange,true);
  chrome.runtime.sendMessage({action:'watchState'}).then(reply => {enabled = Boolean(reply?.active);}).catch(() => {});
  chrome.runtime.onMessage.addListener(message => {
    if (message.action === 'fileType' && enabled) {
      mediaTypes.set(message.url,message.ext);
      if(mediaTypes.size>40)mediaTypes.delete(mediaTypes.keys().next().value);
    }
    if (message.action === 'watchChanged') {
      enabled = Boolean(message.active);
      if(!enabled)mediaTypes.clear();
      if (!enabled) globalThis.streamLessonClicks.length = 0;
    }
  });
  function record(event) {
    if (!enabled) return;
    if (!event.isTrusted) return;
    const path = event.composedPath().filter(node => node instanceof Element);
    if (path.some(node => node.matches('video,audio,[role="slider"],.vjs-control-bar,.plyr__controls'))) return;
    const control = path.find(node => node.matches('button,a,[role="button"],[role="tab"],[role="option"],[role="menuitem"],[onclick],li,summary,[data-lesson-id],[data-video-id]')) ||
      path.slice(0, 4).find(node => getComputedStyle(node).cursor === 'pointer');
    if (!control) return;
    const label = (control.innerText?.trim() || control.getAttribute('aria-label') ||
      control.title || '').replace(/[✓✔☑▶►●]/g, '').replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '')
      .replace(/\s+/g, ' ').trim();
    if (!label || label.length > 240 || /^(play|pause|mute|fullscreen|settings|播放|暫停|靜音|全螢幕|設定)$/i.test(label)) return;
    globalThis.streamLessonClicks.push({title: label, at: Date.now(), page: location.href});
    if (globalThis.streamLessonClicks.length > 30) globalThis.streamLessonClicks.shift();
  }
  document.addEventListener('pointerdown', record, true);
  document.addEventListener('click', record, true);
})();

globalThis.streamLessonScan = (onlyTitle = false) => {
  const clean = text => (text || '').split(/\n/).map(line => line.replace(/[✓✔☑▶►●]/g, '')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '').replace(/\s+/g, ' ').trim())
    .filter(line => line && !/^(已完成|播放中)$/.test(line)).join(' ').trim();
  const candidates = [...document.querySelectorAll('a,button,li,[role="option"],[aria-current],[aria-selected="true"],.active,.selected')]
    .filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left > innerWidth * 0.6 &&
        (el.matches('[aria-current]:not([aria-current="false"]),[aria-selected="true"],.active,.selected') ||
          /(?:^|\s)(?:active|selected|current|playing)(?:\s|$)/i.test(el.className || ''));
    }).map(el => {
      const copy = el.cloneNode(true);
      copy.querySelectorAll('svg, i, time, [aria-hidden="true"]').forEach(node => node.remove());
      return clean(copy.innerText || copy.textContent);
    }).filter(text => text.length > 2 && text.length < 100 && !/下載|課程資源|學習進度/.test(text))
    .sort((a, b) => a.length - b.length);
  const title = candidates[0] || '';
  if (onlyTitle) return {title, urls:[]};
  const urls=new Set();
  const add=value=>{
    if(typeof value!=='string') return;
    if(/\.m3u8(?:[?#]|$)|\.mpd(?:[?#]|$)|playlist\.json(?:[?#]|$)/i.test(value)){
      try {const u=new URL(value,location.href);if(/^https?:$/.test(u.protocol))urls.add(u.href);}catch{}
    }
  };
  for(const el of document.querySelectorAll('[src],[href],[data-src]')){
    add(el.getAttribute('src'));add(el.getAttribute('href'));add(el.getAttribute('data-src'));
  }
  for(const entry of performance.getEntriesByType('resource'))add(entry.name);
  function walk(value,depth=0){
    if(depth>12 || urls.size>100)return;
    if(typeof value==='string')add(value);
    else if(value && typeof value==='object')for(const item of Object.values(value).slice(0,500))walk(item,depth+1);
  }
  for(const script of document.querySelectorAll('script[type="application/json"],script[type="application/ld+json"]')){
    if(script.textContent.length>2000000)continue;
    try{walk(JSON.parse(script.textContent));}catch{}
  }
  return {title,urls:[...urls]};
};
