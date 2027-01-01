const ENDPOINT = 'http://127.0.0.1:48763';
let serial = Promise.resolve();
const resetAt = new Map();
let watchedTabs = new Set();
chrome.storage.session.get('watched').then(({watched={}}) => {
  watchedTabs = new Set(Object.keys(watched).map(Number));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && changes.watched)
    watchedTabs = new Set(Object.keys(changes.watched.newValue || {}).map(Number));
});

async function pageTitle(tabId, started, frameId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: {tabId, allFrames: true},
      args: [started || Date.now()],
      func: time => {
        const clicks = globalThis.streamLessonClicks || [];
        const click = [...clicks].reverse().find(c => c.at <= time && c.at >= time - 30000 &&
          (c.page === location.href || (() => {
            try { const old = new URL(c.page); return old.origin === location.origin && old.pathname === location.pathname; }
            catch { return false; }
          })()));
        const heading = document.querySelector('main h1, article h1, h1');
        let selected = '';
        try { selected = globalThis.streamLessonScan?.(true).title || ''; } catch {}
        return {click: selected ? {title:selected,at:time} : click, fallback: heading?.innerText || document.title};
      }
    });
  const clicks = results.filter(r => r.frameId === frameId || r.frameId === 0)
      .map(r => ({...r.result?.click, frameId:r.frameId})).filter(r => r.title)
      .sort((a, b) => b.at - a.at || Number(b.frameId === frameId) - Number(a.frameId === frameId));
    return clicks[0]?.title || results.find(r => r.frameId === 0)?.result?.fallback || '';
  } catch {
    return '';
  }
}

async function deliver(source) {
  const {token = ''} = await chrome.storage.local.get('token');
  if (!token) throw new Error('請先貼上下載視窗提供的配對碼。');
  const response = await fetch(`${ENDPOINT}/capture`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-StreamLesson-Token': token},
    body: JSON.stringify(source),
    signal: AbortSignal.timeout(4000)
  });
  if (!response.ok) throw new Error('配對失敗，請檢查本機程式及配對碼。');
}

async function capture(details) {
  if (details.started && details.started < (resetAt.get(details.tabId) || 0)) return;
  const {watched = {}} = await chrome.storage.session.get('watched');
  if (!watched[String(details.tabId)]) return;
  const headers = details.responseHeaders || [];
  const mime = headers.find(h => h.name.toLowerCase() === 'content-type')?.value || '';
  const isManifest = /\.m3u8(?:$|[?#])|\.mpd(?:$|[?#])/i.test(details.url) ||
    /mpegurl|dash\+xml/i.test(mime);
  const isJson = /playlist\.json(?:[?#]|$)/i.test(details.url) || details.jsonPlaylist;
  if (!isManifest && !isJson && !details.manifestLink) return;
  const {captures = []} = await chrome.storage.session.get('captures');

  const tab = await chrome.tabs.get(details.tabId);
  const source = {
    url: details.url,
    page: tab.url || '',
    pageTitle: (tab.title || '').slice(0,240),
    title: await (details.titleAtStart || pageTitle(details.tabId, details.started, details.frameId)) || tab.title || '影片',
    tabId: details.tabId,
    kind: isJson ? 'JSON 分段清單' : /\.mpd(?:[?#]|$)/i.test(details.url) || /dash\+xml/i.test(mime) ?
      'DASH · MPD' : /\.m3u8(?:[?#]|$)/i.test(details.url) || /mpegurl/i.test(mime) ? 'HLS · M3U8' : '播放清單'
  };
  if (captures.some(item => item.url === source.url && item.title === source.title && item.tabId === source.tabId)) return;
  captures.push(source);
  await chrome.storage.session.set({captures: captures.slice(-150)});
  try {
    await deliver(source);
    await chrome.storage.session.set({lastError: ''});
  } catch (error) {
    await chrome.storage.session.set({lastError: error.message});
  }
  await chrome.action.setBadgeText({tabId: details.tabId, text: String(captures.filter(x => x.tabId === details.tabId).length)});
}

const starts = new Map();
chrome.webRequest.onBeforeRequest.addListener(d => {
  if (watchedTabs.has(d.tabId) && (d.type === 'media' ||
      (d.type === 'xmlhttprequest' && !/\.(?:m4s|ts|mp4|aac|webm)(?:[?#]|$)/i.test(d.url || '')) ||
      /\.m3u8(?:[?#]|$)|\.mpd(?:[?#]|$)|playlist\.json(?:[?#]|$)/i.test(d.url || '')))
    starts.set(d.requestId, {at:d.timeStamp,
    title:pageTitle(d.tabId,d.timeStamp,d.frameId)});
}, {urls: ['http://*/*', 'https://*/*']});
for (const event of [chrome.webRequest.onCompleted, chrome.webRequest.onErrorOccurred]) {
  event.addListener(d => starts.delete(d.requestId), {urls: ['http://*/*', 'https://*/*']});
}
chrome.webRequest.onHeadersReceived.addListener(details => {
  if (!watchedTabs.has(details.tabId) || details.statusCode >= 400) return;
  if (details.type === 'media' && details.method === 'GET' && [200,206].includes(details.statusCode)) {
    const mime = details.responseHeaders?.find(h=>h.name.toLowerCase()==='content-type')?.value?.split(';')[0].trim().toLowerCase();
    const ext = {'audio/mpeg':'mp3','audio/mp4':'m4a','audio/ogg':'ogg','audio/flac':'flac',
      'audio/wav':'wav','video/mp4':'mp4','video/webm':'webm','audio/webm':'webm'}[mime];
    if (ext && details.url.startsWith('https://') && details.url.length<=8192)
      chrome.tabs.sendMessage(details.tabId,{action:'fileType',url:details.url,ext},
        {frameId:details.frameId}).catch(()=>{});
  }
  const start = starts.get(details.requestId);
  details.started = start?.at || details.timeStamp;
  details.titleAtStart = start?.title;
  serial = serial.then(() => capture(details)).catch(async error => {
    await chrome.storage.session.set({lastError: error.message});
  });
}, {urls: ['http://*/*', 'https://*/*']}, ['responseHeaders']);

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.action === 'directChanged') {
    const tabId = sender.tab?.id;
    if (tabId == null) return;
    serial = serial.then(async () => {
      const {watched={},captures=[]} = await chrome.storage.session.get(['watched','captures']);
      if (!watched[tabId] || captures.some(c=>c.tabId===tabId)) return;
      const frames = await chrome.scripting.executeScript({
        target:{tabId,allFrames:true}, func:()=>Boolean(globalThis.scattrFiles?.().length)
      });
      await chrome.action.setBadgeText({tabId,text:frames.some(f=>f.result) ? '↓' : ''});
    }).catch(()=>{});
    return;
  }
  if (message.action === 'scan') {
    serial=serial.then(async()=>{
      const tabId=message.tabId;
      const {watched={}}=await chrome.storage.session.get('watched');
      watched[tabId]=true;await chrome.storage.session.set({watched});
      await chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['lesson.js']});
      const results=await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:()=>globalThis.streamLessonScan?.()});
      const before = (await chrome.storage.session.get('captures')).captures || [];
      for(const result of results) for(const url of result.result?.urls || []) {
        await capture({tabId,url,statusCode:200,frameId:result.frameId,started:Date.now(),
          titleAtStart:result.result.title ? Promise.resolve(result.result.title) : undefined,responseHeaders:[]});
      }
      const after = (await chrome.storage.session.get('captures')).captures || [];
      reply({ok:true,found:results.reduce((n,r)=>n+(r.result?.urls?.length || 0),0),
        added:after.length-before.length});
    }).catch(error=>reply({ok:false,error:error.message}));
    return true;
  }
  if (['reset','deep'].includes(message.action)) {
    serial = serial.then(async () => {
      const tabId = message.tabId;
      const {captures = [], watched = {}} = await chrome.storage.session.get(['captures','watched']);
      if (message.action === 'reset') {
        const {token = ''} = await chrome.storage.local.get('token');
        const response = await fetch(ENDPOINT+'/control', {method:'POST',
          headers:{'Content-Type':'application/json','X-StreamLesson-Token':token},
          body:JSON.stringify({action:'clear_sources',tab:tabId}),signal:AbortSignal.timeout(7000)});
        if (!response.ok) throw Error('未能清除本機記錄，請啟動新版本機助手。');
        resetAt.set(tabId, Date.now());
        await chrome.storage.session.set({captures:captures.filter(c=>c.tabId!==tabId)});
        await chrome.action.setBadgeText({tabId,text:''});
      } else {
        const targets = await chrome.debugger.getTargets();
        const attached = targets.some(t=>t.tabId===tabId && t.attached);
        if (attached && message.enabled !== true) {
          await chrome.debugger.detach({tabId});
          reply({ok:true,stopped:true}); return;
        }
        if (message.enabled === false) { reply({ok:true,stopped:true}); return; }
        if (!attached && message.enabled !== false) {
          await chrome.debugger.attach({tabId},'1.3');
          await enableNetwork({tabId});
        } else if (attached && message.enabled === true) {
          await enableNetwork({tabId});
        }
      }
      watched[tabId] = true;
      await chrome.storage.session.set({watched});
      await chrome.tabs.sendMessage(tabId,{action:'watchChanged',active:true}).catch(()=>{});
      reply({ok:true});
    }).catch(error=>reply({ok:false,error:error.message}));
    return true;
  }
  if (message.action === 'watchState') {
    chrome.storage.session.get('watched').then(({watched = {}}) => reply({active: Boolean(watched[sender.tab?.id])}));
    return true;
  }
  if (message.action !== 'resend') return;
  (async () => {
    const {captures = []} = await chrome.storage.session.get('captures');
    for (const source of captures) await deliver(source);
    await chrome.storage.session.set({lastError: ''});
    reply({ok: true});
  })().catch(error => reply({ok: false, error: error.message}));
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  serial = serial.then(async () => {
    const {watched = {}, captures = []} = await chrome.storage.session.get(['watched', 'captures']);
    delete watched[String(tabId)];
    await chrome.storage.session.set({watched, captures: captures.filter(x => x.tabId !== tabId)});
  }).catch(() => {});
});

importScripts('deep.js');
