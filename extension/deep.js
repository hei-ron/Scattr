// Read responses already received by the selected browser tab.
const pendingBodies = new Map();
async function enableNetwork(target) {
  await chrome.debugger.sendCommand(target, 'Network.enable', {
    maxResourceBufferSize: 2 * 1024 * 1024, maxTotalBufferSize: 8 * 1024 * 1024
  });
  await chrome.debugger.sendCommand(target, 'Target.setAutoAttach', {
    autoAttach:true, waitForDebuggerOnStart:false, flatten:true,
    filter:[{type:'iframe',exclude:false}]
  });
}
function manifestLinks(body, base) {
  const found = new Set();
  const trimmed = body.trim();
  if (trimmed.startsWith('#EXTM3U') || /<(?:\w+:)?MPD[\s>]/.test(trimmed)) {
    return [base];
  }
  function visit(value, key='', depth=0) {
    if (depth > 16 || found.size >= 40) return;
    if (typeof value === 'string') {
      if (/\.m3u8(?:[?#]|$)|\.mpd(?:[?#]|$)/i.test(value) ||
          (/^(hls|dash|manifest|playlist)(url)?$/i.test(key) && /^https?:\/\//.test(value))) {
        try { const url = new URL(value,base); if (/^https?:$/.test(url.protocol)) found.add(url.href); } catch {}
      }
    } else if (Array.isArray(value)) {
      for (const item of value.slice(0,300)) visit(item,key,depth+1);
    } else if (value && typeof value === 'object') {
      for (const [name,item] of Object.entries(value).slice(0,300)) visit(item,name,depth+1);
    }
  }
  try { visit(JSON.parse(body)); } catch {}
  return [...found];
}
chrome.debugger.onEvent.addListener((target, method, params) => {
  handleNetwork(target,method,params).catch(error => {
    chrome.storage.session.set({lastError:'深入偵測 '+error.message});
  });
});
async function handleNetwork(target, method, params) {
  const {watched={}} = await chrome.storage.session.get('watched');
  if (!watched[target.tabId]) return;
  if (method==='Target.attachedToTarget') {
    await enableNetwork({...target,sessionId:params.sessionId}); return;
  }
  const key = target.tabId+':'+(target.sessionId || '')+':'+params.requestId;
  if (method==='Network.responseReceived') {
    const r=params.response;
    if(r.status>=400 || !/^https?:/.test(r.url)) return;
    if(!/json|text|xml|mpegurl|octet-stream|dash/i.test(r.mimeType || '')) return;
    if(pendingBodies.size>=200) pendingBodies.delete(pendingBodies.keys().next().value);
    pendingBodies.set(key,{url:r.url,at:Date.now()});
  }
  if (method==='Network.loadingFailed') pendingBodies.delete(key);
  if(method!=='Network.loadingFinished') return;
  const item=pendingBodies.get(key); pendingBodies.delete(key);
  if(!item || params.encodedDataLength>2*1024*1024) return;
  let response;
  try { response=await chrome.debugger.sendCommand(target,'Network.getResponseBody',{requestId:params.requestId}); }
  catch { return; }
  if(response.body.length>3*1024*1024) return;
  const body=response.base64Encoded ? atob(response.body) : response.body;
  let jsonPlaylist = false;
  try {
    const parsed = JSON.parse(body);
    jsonPlaylist = Array.isArray(parsed.video) && parsed.video.some(t=>t.init_segment && Array.isArray(t.segments));
  } catch {}
  const links=jsonPlaylist ? [item.url] : manifestLinks(body,item.url);
  for(const url of links) {
    const details={url,jsonPlaylist,tabId:target.tabId,started:item.at,statusCode:200,
      manifestLink:true, responseHeaders:[{name:'Content-Type',value:
        body.trimStart().startsWith('#EXTM3U')?'application/vnd.apple.mpegurl':
        /<(?:\w+:)?MPD[\s>]/.test(body)?'application/dash+xml':''}]};
    serial=serial.then(()=>capture(details)).catch(()=>{});
  }
}
chrome.debugger.onDetach.addListener(target=>{
  for(const key of pendingBodies.keys()) if(key.startsWith(target.tabId+':')) pendingBodies.delete(key);
});
