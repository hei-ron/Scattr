const $ = id => document.getElementById(id);
let tab, token, sourceId = '', snapshot, previewDone = '', busy = false;
let connectionAttempt = 0;
let folderIdeas=[], lookupTimer, freeSpace=null;
const probesRequested = new Set();
function notice(text, error=false) { $('notice').textContent = text; $('notice').dataset.error=error; }
function showJobs(open) {
  $('jobsPanel').hidden=!open; $('capturePanel').hidden=open;
  $('jobsTab').ariaPressed=String(open); $('captureTab').ariaPressed=String(!open);
}
$('jobsTab').onclick=()=>showJobs(true);
$('captureTab').onclick=()=>showJobs(false);
function engine(ok) {
  $('engine').textContent=ok?'● 已連線':'未連線';
  $('engine').dataset.off=!ok;
  if (!ok) { $('connection').open=true; $('queue').disabled=true; }
}
function jobCard(job, resumable) {
  const card=document.createElement('div'); card.className='card';
  const row=document.createElement('div'); row.className='row';
  const name=document.createElement('strong'); name.textContent=job.name;
  const status=document.createElement('span'); status.textContent=job.slow?'下載偏慢':job.status; card.dataset.slow=!!job.slow;
  row.append(name,status); card.append(row);
  const detail=document.createElement('small');
  detail.textContent=job.progress.replace('ETA Unknown','估算剩餘時間中').replace('ETA ','剩餘 ');
  card.append(detail);
  if(job.status==='下載中' && job.limit!==undefined) {
    const cap=document.createElement('small');
    cap.textContent=job.limit?(job.percent?job.percent+'% · ':'')+'上限 '+job.limit.toFixed(3).replace(/0$/,'')+' MiB/s':'不限速';
    card.append(cap);
  }
  if (job.status==='下載中') {
    const bar=document.createElement('progress');
    const match=job.progress.match(/([\d.]+)%|^(\d+)\/(\d+) 段/);
    if(match) bar.value=match[1] ? Number(match[1])/100 : match[2]/match[3];
    bar.ariaLabel='下載進度'; card.append(bar);
  }
  function button(action,label) {
    const b=document.createElement('button'); b.textContent=label;
    b.onclick=()=>run(async()=>{
      if(action==='cancel' && resumable && !confirm('取消會刪除此項任務的暫存分段。確定取消？')) return;
      b.disabled=true;
      try { await api(action,{id:job.id}); } finally { b.disabled=false; }
    });
    card.append(b);
  }
  if(['失敗','已取消','已暫停'].includes(job.status)) button('retry',job.status==='已暫停'?'繼續':'重試');
  else if(resumable && ['排隊中','準備中','下載中'].includes(job.status)) button('pause','暫停');
  if(!['已完成','已取消'].includes(job.status) && (resumable || job.status!=='失敗')) button('cancel','取消');
  button('open','開啟資料夾');
  return card;
}
async function api(action, data = {}, credential = token) {
  const response = await fetch('http://127.0.0.1:48763/control', {
    method:'POST', headers:{'Content-Type':'application/json','X-StreamLesson-Token':credential},
    body:JSON.stringify({action, ...data}),signal:AbortSignal.timeout(action==='browse'?125000:7000)
  });
  const reply = await response.json();
  if (!response.ok) throw Error(reply.error || '請檢查本機配對，或重新啟動新版助手。');
  return reply;
}
function options(element, pairs, selected) {
  const key = JSON.stringify(pairs);
  if (element.dataset.items !== key) {
    element.replaceChildren(...pairs.map(([value,label]) => new Option(label,value)));
    element.dataset.items = key;
  }
  if (selected !== undefined) element.value = selected;
}
function suggestions() {
  const source=snapshot?.sources.find(s=>s.id===sourceId);
  const choices=new Map([['','檔名建議']]);
  const add=(label,value)=>{ if(value && !choices.has(value)) choices.set(value,label+' · '+value); };
  add('影片',source?.title);
  add('網頁',source?.pageTitle);
  for(const name of folderIdeas) add('資料夾',name);
  for(const name of snapshot?.names||[]) add('最近使用',name);
  options($('suggest'),[...choices],'');
  options($('names'),[...choices.keys()].slice(1).map(x=>[x,x]));
}
function capacity(bytes) {
  if(bytes>=1073741824) return (bytes/1073741824).toFixed(2)+' GiB';
  return bytes>=1048576 ? (bytes/1048576).toFixed(1)+' MiB' : Math.ceil(bytes/1024)+' KiB';
}
function storageInfo(element,free) {
  const probe=snapshot?.sources.find(s=>s.id===sourceId)?.probe;
  const size=probe?.sizes?.[$('quality').value];
  const parts=[];
  if(size) parts.push('成品約 '+capacity(size),'預留約 '+capacity(size*2));
  if(Number.isFinite(free)) parts.push('可用 '+capacity(free));
  const low=!!size && Number.isFinite(free) && free<size*2;
  element.dataset.low=low;
  element.textContent=(low?'空間可能不足　':'')+parts.join(' · ');
}
$('quality').onchange=()=>storageInfo($('free'),freeSpace);
function lookupFolder() {
  freeSpace=null;
  storageInfo($('free'),freeSpace);
  $('folder').title=$('folder').value;
  folderIdeas=[]; suggestions();
  if(!snapshot?.resume) return;
  const folder=$('folder').value.trim();
  clearTimeout(lookupTimer);
  lookupTimer=setTimeout(async()=>{
    try {
      const result=await api('folder_names',{folder});
      if(folder===$('folder').value.trim()) {
        freeSpace=result.free;
        storageInfo($('free'),freeSpace);
        folderIdeas=result.names;
        suggestions();
      }
    } catch { /* Removable and offline folders still allow manual naming. */ }
  },350);
}
$('folder').oninput=()=>{
  $('folder').value=$('folder').value.replace(/[\r\n]/g,'');
  lookupFolder();
};
$('suggest').onchange=()=>{
  if($('suggest').value) $('name').value=$('suggest').value;
  $('suggest').value='';
};
function allocation() {
  const budget=Number($('budget').value), parallel=Number($('parallel').value);
  const share=budget/parallel;
  $('allocation').textContent=share>0 ? '自動分配每槽 '+share.toFixed(3)+' MiB/s。' : '不限速，由系統分配可用頻寬。';
  const percent=$('mode').value==='percent', fixed=$('mode').value==='fixed';
  if(snapshot) speedSummary(snapshot);
  $('fixedField').hidden=!fixed;
  $('slider').hidden=$('shareField').hidden=!percent;
  $('estimate').textContent=percent ? (!budget || budget!==snapshot?.budget ?
    '請先設定並套用總上限，先可以按百分比分配。' :
    '此影片上限 '+(budget*Number($('percent').value)/100).toFixed(3)+' MiB/s，額度不足時會排隊。') :
    fixed ? '單片限速不會超過每槽額度。' : '按總設定分配。';
}
function speedSummary(state) {
  const custom=$('mode').value==='percent'?$('percent').value+'%':$('mode').value==='fixed'?$('rate').value+' MiB/s':'';
  $('speed').textContent='頻寬設定　'+(state.budget?state.budget+' MiB/s':'不限速')+' ／ '+state.parallel+' 項'+(custom?'　單片 '+custom:'');
}
$('rate').oninput=allocation;
$('parallel').oninput=$('budget').oninput=$('mode').onchange=allocation;
$('percent').oninput=()=>{ $('slider').value=$('percent').value; allocation(); };
$('slider').oninput=()=>{ $('percent').value=$('slider').value; allocation(); };
$('done').onclick=()=>{ $('traffic').open=false; $('queue').focus(); };
$('theme').onclick=()=>run(async()=>{
  const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';
  await api('theme',{theme});
  document.documentElement.dataset.theme=theme;
});
function selectedSource(id) {
  sourceId = id;
  previewDone = '';
  const source = snapshot.sources.find(s => s.id === id);
  $('name').value = source?.title || '';
  $('mediaTitle').textContent=source?.title || '等緊影片播放';
  suggestions();
  $('preview').hidden = true;
  $('preview').removeAttribute('src');
  $('previewText').textContent = source ? '正在抽取預覽…' : '也可以掃描已載入的頁面。';
}
async function refresh() {
  if (busy || !tab || !token) return;
  busy = true;
  try {
    const state = await api('state');
    if ($('engine').dataset.off==='true') notice('已恢復連線。');
    engine(true);
    $('browse').disabled=false;
    const initial = !snapshot;
    snapshot = state;
    if(state.theme) document.documentElement.dataset.theme=state.theme;
    const slow=state.jobs.filter(j=>j.slow).length;
    $('warning').hidden=!slow;
    $('warning').textContent=slow?slow+' 項下載持續偏慢，建議調低並行數量或暫停部分任務。':'';
    const sources = state.sources.filter(s => s.tab === tab.id).reverse();
    const id = sources.some(s => s.id === sourceId) ? sourceId : sources[0]?.id || '';
    options($('src'),sources.length ? sources.map(s=>[s.id,s.title+' · '+(s.kind || '播放清單')+' · '+s.path]) :
      [['','尚未找到片源']],id);
    $('sourceCount').textContent=sources.length+' 個片源';
    const currentProbe=sources.find(s=>s.id===id)?.probe;
    $('probe').disabled=!id || currentProbe?.status==='pending' || !!currentProbe?.estimating;
    if (initial || id !== sourceId) selectedSource(id);
    const source = sources.find(s=>s.id === id);
    if (source && !source.probe && !probesRequested.has(id)) {
      await api('probe',{id}); probesRequested.add(id);
    }
    const legacy = source && !Object.hasOwn(source, 'probe');
    $('probeText').textContent = source?.probe?.text || (legacy ?
      (source.qualities?.length ? '已驗證畫質：'+source.qualities.join('、')+'；此引擎未提供時長。' :
        '正檢查畫質；此引擎未提供進度。如失敗，請重新擷取片源。') : source ? '正在檢查影片時長同規格…' : '先監察目前分頁，再播放影片。');
    $('queue').disabled = !source || !(source.probe?.status === 'ok' || legacy && source.qualities?.length);
    options($('quality'), ['最高可用', ...(source?.qualities || [])].map(x=>[x,x]));
    storageInfo($('free'),freeSpace);
    if($('picker').open && listing) storageInfo($('disk'),listing.free);
    speedSummary(state);
    if (initial) {
      $('folder').value=state.folder;
      $('folder').scrollTop=$('folder').scrollHeight;
      $('parallel').value=state.parallel; $('budget').value=state.budget;
      $('slow').value=state.slow??256;
      allocation(); lookupFolder();
    }
    const resumable=state.resume===true;
    $('resumeHint').textContent=resumable?'暫停會保留分段，取消會清除。片源過期請重新擷取。':'舊助手未支援暫停。下載完成後請重啟助手。';
    $('jobsTab').textContent='下載佇列 · '+state.jobs.filter(j=>!['已完成','已取消'].includes(j.status)).length;
    $('empty').hidden=!!state.jobs.length;
    const jobsKey = JSON.stringify([resumable,state.jobs]);
    if ($('jobs').dataset.key !== jobsKey) {
      $('jobs').replaceChildren(...state.jobs.map(job=>jobCard(job,resumable)));
      $('jobs').dataset.key=jobsKey;
    }
    if (source && previewDone !== id) {
      const preview=await api('preview',{id});
      if (sourceId===id && !preview.pending) {
        previewDone=id;
        if (preview.image) { $('preview').src=preview.image; $('preview').hidden=false; }
        $('previewText').textContent=preview.error || '影片開頭預覽';
      }
    }
  } catch(error) { notice(error.message,true); engine(false); }
  finally { busy=false; }
}
async function run(task) { try { await task(); await refresh(); } catch(error) { notice(error.message,true); } }
$('src').onchange=()=>{ selectedSource($('src').value); refresh(); };
$('queue').onclick=()=>run(async()=>{
  const source=snapshot?.sources.find(s=>s.id===sourceId);
  if (!(source?.probe?.status === 'ok' || source && !Object.hasOwn(source,'probe') && source.qualities?.length))
    throw Error('請先等影片規格檢查完成。');
  const percent=$('mode').value==='percent'?Number($('percent').value):0;
  if($('mode').value==='percent' && (!Number.isInteger(percent)||percent<1||percent>100||!snapshot.budget||Number($('budget').value)!==snapshot.budget||snapshot.slow===undefined))
    throw Error('請先套用總上限，再選擇 1–100%。');
  $('queue').disabled=true;
  await api('enqueue',{id:sourceId,name:$('name').value,folder:$('folder').value,
    format:$('format').value,quality:$('quality').value,percent,rate:$('mode').value==='fixed'?$('rate').value:0});
  notice('已加入佇列，關閉 Chrome 後仍會繼續下載。');
  $('rate').value='0'; $('mode').value='auto'; allocation(); $('traffic').open=false;
  showJobs(true);
});
$('probe').onclick=()=>run(async()=>{await api('probe',{id:sourceId}); notice('正在檢查，可用解像度會顯示在畫質選單。');});
let listing, folderRequest=0;
function showEntries() {
  const query=$('filter').value.trim().toLowerCase();
  const names=listing.folders.filter(name=>name.toLowerCase().includes(query));
  const list=$('folderList');
  list.replaceChildren();
  list.scrollTop=0;
  const count=names.length;
  $('folderStatus').textContent=count>200 ? '顯示首 200 項，請輸入名稱縮窄範圍。' :
    count ? count+' 個位置' : query ? '找不到相符的資料夾。' : '此處沒有子資料夾。';
  for(const name of names.slice(0,200)) {
    const button=document.createElement('button');
    button.textContent=name;
    const path=listing.path ? listing.path.replace(/[\\/]$/,'')+'\\'+name : name;
    button.onclick=()=>goFolder(path);
    list.append(button);
  }
}
async function goFolder(path) {
  const key=++folderRequest;
  const status=$('folderStatus');
  listing=null;
  $('disk').textContent='';
  $('filter').value='';
  $('filter').disabled=$('up').disabled=$('choose').disabled=true;
  $('currentPath').textContent=path ?? '最近位置';
  $('folderList').replaceChildren();
  status.dataset.error=false;
  status.textContent='讀取中…';
  try {
    const next=path===null ? {path:'',folders:[...new Set([snapshot.folder,...snapshot.folders].filter(Boolean))]} :
      await api('list_folders',{folder:path});
    if(key!==folderRequest) return;
    listing=next;
    storageInfo($('disk'),next.free);
    $('currentPath').textContent=next.path || (path===null?'最近位置':'本機磁碟與 USB');
    $('up').disabled=$('choose').disabled=!next.path;
    $('filter').disabled=false;
    showEntries();
  } catch(error) {
    if(key!==folderRequest) return;
    status.dataset.error=true;
    status.textContent='未能開啟此位置。請改選本機磁碟或最近位置。';
  }
}
$('browse').onclick=()=>run(async()=>{
  if(!snapshot?.folderBrowser) {
    if(snapshot?.background) throw Error('請在下載完成後重啟助手，啟用資料夾瀏覽。');
    const r=await api('browse');
    if(r.folder) { $('folder').value=r.folder; lookupFolder(); }
    return;
  }
  $('picker').showModal();
  await goFolder($('folder').value.trim());
});
$('drives').onclick=()=>goFolder('');
$('recent').onclick=()=>goFolder(null);
$('up').onclick=()=>goFolder(listing.parent);
$('filter').oninput=showEntries;
$('dismiss').onclick=()=>$('picker').close();
$('picker').onclose=()=>{ folderRequest++; };
$('picker').oncancel=event=>{ if($('picker').inert) event.preventDefault(); };
$('choose').onclick=async()=>{
  const picker=$('picker');
  const folder=listing.path;
  picker.inert=true;
  try {
    await api('choose_folder',{folder});
    $('folder').value=folder;
    $('folder').scrollTop=$('folder').scrollHeight;
    lookupFolder();
    picker.close();
    notice('已更新儲存資料夾。');
  } catch(error) {
    $('folderStatus').dataset.error=true;
    $('folderStatus').textContent=error.message;
  } finally { picker.inert=false; }
};
$('limits').onclick=()=>run(async()=>{await api('limits',{parallel:$('parallel').value,budget:$('budget').value,slow:$('slow').value});snapshot.budget=Number($('budget').value); allocation(); notice('已套用流量設定。');});
async function connect(mode) {
  const attempt=++connectionAttempt;
  try {
    let candidate='';
    if(mode==='manual') {
      candidate=$('token').value.trim();
      if(!candidate) throw Error('請輸入配對碼。');
      await api('state',{},candidate);
    } else if(mode==='initial') {
      candidate=(await chrome.storage.local.get('token')).token;
      if(candidate) {
        try { await api('state',{},candidate); } catch { candidate=''; }
      }
    }
    if(attempt!==connectionAttempt) return;
    if(!candidate) {
      notice('正在連接背景下載引擎…');
      const result=await Promise.race([
        chrome.runtime.sendNativeMessage('com.streamlesson.helper',{action:'connect'}),
        new Promise((_,reject)=>setTimeout(()=>reject(Error('自動連接逾時。請使用手動連接。')),15000))]);
      if(!result?.ok || !result.token) throw Error(result?.error || '自動連接失敗。');
      candidate=result.token;
    }
    if(attempt!==connectionAttempt) return;
    token=candidate;
    $('token').value=token;
    $('connection').open=false;
    notice(mode==='manual'?'已手動連接。':'');
    await chrome.storage.local.set({token});
    await refresh();
  } catch(error) {
    if(attempt!==connectionAttempt) return;
    if(!token) engine(false);
    $('connection').open=true;
    notice(error.message,true);
  }
}
$('pair').onclick=()=>connect('manual');
$('reconnect').onclick=()=>connect('auto');
$('resend').onclick=()=>run(async()=>{const r=await chrome.runtime.sendMessage({action:'resend'});notice(r.ok?'已重送。':r.error);});
let files=[], directRequest=0;
function describeFile() {
  const file=files[$('file').value];
  if(file) $('directInfo').textContent=new URL(file.url).hostname+' · 按另存為會由 Chrome 使用網站現有 Cookie。只限獲授權、無加密檔案。';
}
async function currentFiles() {
  const {watched={}}=await chrome.storage.session.get('watched');
  if(!watched[tab.id]) return [];
  const frames=await chrome.scripting.executeScript({
    target:{tabId:tab.id,allFrames:true},func:()=>globalThis.scattrFiles?.() || []
  });
  const entries=frames.flatMap(f=>f.result||[]);
  return [...new Map(entries.map(item=>[item.url,item])).values()].slice(0,100);
}
async function showFiles(active=true) {
  const request=++directRequest;
  const next=active ? await currentFiles().catch(()=>[]) : [];
  if(request!==directRequest) return;
  const previous=files[$('file').value]?.url;
  files=next;
  $('direct').hidden=!files.length;
  if(!files.length) return;
  options($('file'),files.map((file,i)=>[String(i),
    (file.audio?'音訊':'影片')+' · '+file.ext.toUpperCase()+' · '+Math.floor(file.seconds/60)+':'+
    String(file.seconds%60).padStart(2,'0')+' · '+file.title]),String(Math.max(0,files.findIndex(f=>f.url===previous))));
  describeFile();
}
$('file').onchange=describeFile;
$('saveFile').onclick=async()=>{
  const file=files[$('file').value];
  if(!file) return;
  $('saveFile').disabled=true;
  try {
    if(!await chrome.permissions.request({permissions:['downloads']})) {
      $('directInfo').textContent='未授權 Chrome 下載，沒有儲存檔案。';
      return;
    }
    if(!(await currentFiles()).some(f=>f.url===file.url)) {
      await showFiles();
      notice('播放來源已變更，請重新選擇檔案。',true);
      return;
    }
    const name=file.title.replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ')
      .replace(/\.[a-z0-9]{2,5}$/i,'').replace(/^[. ]+|[. ]+$/g,'').slice(0,90);
    const base=/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)?'_'+name:name;
    await chrome.downloads.download({url:file.url,filename:(base||'Scattr')+'.'+file.ext,
      saveAs:true,conflictAction:'uniquify'});
    $('directInfo').textContent='已交由 Chrome 處理，請在瀏覽器下載清單查看進度。';
  } catch {
    $('directInfo').textContent='已取消或未能儲存，請確認來源仍然有效。';
  } finally { $('saveFile').disabled=false; }
};
chrome.runtime.onMessage?.addListener((message,sender)=>{
  if(tab && sender.tab?.id===tab.id && message.action==='directChanged') showFiles();
});
function watchText(active){
  $('live').hidden=!active;
  $('watch').textContent=active?'停止監察':'監察目前分頁';
  $('watch').className=active?'active':'';
  showFiles(active);
}
$('live').onclick=()=>chrome.tabs.create({url:chrome.runtime.getURL('record.html')+'#'+tab.id});
$('watch').onclick=()=>run(async()=>{
  if (!/^https?:/.test(tab.url || '')) throw Error('請在影片分頁開啟助手。');
  const {watched={}}=await chrome.storage.session.get('watched');
  const active=!watched[tab.id];
  if(active) {
    watched[tab.id]=true;
    await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},files:['lesson.js']});
  } else {
    await chrome.runtime.sendMessage({action:'deep',tabId:tab.id,enabled:false}).catch(()=>{});
    delete watched[tab.id];
  }
  await chrome.storage.session.set({watched});
  await chrome.tabs.sendMessage(tab.id,{action:'watchChanged',active}).catch(()=>{}); watchText(active);
  if (active) {
    const deep=await chrome.runtime.sendMessage({action:'deep',tabId:tab.id,enabled:true}).catch(e=>({error:e.message}));
    notice(deep.ok?'監察中，會檢查此分頁的清單及 JSON 回應。Chrome 會顯示偵錯提示列。':
      '一般監察已啟用；深入偵測未能啟動，請在播放後按「掃描頁面／JSON」。');
  } else {
    await chrome.action.setBadgeText({tabId:tab.id,text:''});
    notice('已停止監察。');
  }
});
(async()=>{
  [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  const {watched={}}=await chrome.storage.session.get('watched'); watchText(watched[tab.id]);
  setInterval(refresh,1000);
  if(!connectionAttempt) await connect('initial');
})();

for (const action of ['reset','deep','scan']) {
  $(action).onclick=()=>run(async()=>{
    const result=await chrome.runtime.sendMessage({action,tabId:tab.id});
    if(!result.ok) throw Error(result.error);
    if(!result.stopped) watchText(true);
    if(action==='reset') probesRequested.clear();
    if(action==='reset'){sourceId='';previewDone='';snapshot=null;}
    notice(action==='scan' ? (result.added ? `掃描新增 ${result.added} 個片源，請在清單選擇。` :
      result.found ? '掃描到的片源已在清單；如未見到新影片，請先播放再掃描。' :
      '頁面及已載入資源暫未找到清單。請先播放影片，再掃描或啟用深入偵測。') :
      result.stopped?'已停止深入偵測。':'已準備，請返回頁面重新按課堂按鈕並播放。');
  });
}
