const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function main() {
  const session = {watched: {'7': true}, captures: []};
  let lesson = '課堂標題';
  const deliveries = [];
  const listeners = {};
  let attached = false;
  const context = vm.createContext({
    URL, AbortSignal, importScripts() {}, enableNetwork:async()=>{},
    fetch: async (url, options) => {
      deliveries.push(JSON.parse(options.body));
      assert.equal(options.headers['X-StreamLesson-Token'], 'test-token');
      return {ok: true};
    },
    chrome: {
      storage: {
        local: {get: async () => ({token: 'test-token'})},
        session: {get: async () => session, set: async values => Object.assign(session, values)},
        onChanged:{addListener(){}}
      },
      scripting: {executeScript: async () => [{frameId:0,result:{click:{at:1,title:lesson}}}]},
      tabs: {get: async () => ({url: 'https://course.example/lesson', title: '頁面標題'}),
             sendMessage:async()=>{},
             onRemoved: {addListener: listener => listeners.remove = listener}},
      action: {setBadgeText: async () => {}},
      debugger: {getTargets:async()=>[{tabId:7,attached}],attach:async()=>{attached=true;},
        detach:async()=>{attached=false;},sendCommand:async()=>{},onEvent:{addListener(){}},onDetach:{addListener(){}}},
      webRequest: {onBeforeRequest:{addListener:listener=>listeners.before=listener},onCompleted:{addListener(){}},onErrorOccurred:{addListener(){}},onHeadersReceived: {addListener: listener => listeners.capture = listener}},
      runtime: {onMessage: {addListener: listener => listeners.message = listener}}
    }
  });
  const handlers = {};
  class LessonButton {
    constructor(text) { this.innerText = text; }
    matches(selector) { return selector.startsWith('button,'); }
  }
  let clock = 0;
  const page = vm.createContext({
    URL,
    chrome: {runtime:{sendMessage:async()=>({active:true}),onMessage:{addListener(fn){handlers.message=fn}}}},
    Element:LessonButton, Date:{now:()=>clock}, location:{href:'https://course.example/lesson',origin:'https://course.example',pathname:'/lesson'},
    document:{title:'同一頁',querySelector:()=>null,addEventListener:(name,fn)=>handlers[name]=fn}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/lesson.js'),'utf8'),page);
  await new Promise(resolve=>setImmediate(resolve));
  for(const [at,title] of [[100,'第一課'],[200,'第二課']]){
    clock=at;
    handlers.click({isTrusted:true,composedPath:()=>[new LessonButton(title)]});
  }
  assert.deepEqual(Array.from(page.streamLessonClicks,x=>x.title),['第一課','第二課']);
  const media={localName:'audio',readyState:1,duration:75,title:'Audio',currentSrc:'https://media.example/item.mp3'};
  page.document.querySelectorAll=selector=>selector==='audio,video' ? [
    media, {...media,mediaKeys:{}}, {...media,duration:Infinity}, {...media,controlsList:{contains:()=>true}},
    {...media,currentSrc:'https://media.example/chunk-200.mp4'}, {...media,currentSrc:'blob:https://media.example/123'},
    {...media,currentSrc:'https://media.example/video.mp4?range=0-2'},
    {...media,localName:'video',videoWidth:720,currentSrc:'https://media.example/movie.webm'}
  ] : [];
  assert.deepEqual(Array.from(page.scattrFiles(),x=>x.ext),['mp3','webm']);
  media.currentSrc='https://media.example/listen';
  handlers.message({action:'fileType',url:media.currentSrc,ext:'m4a'});
  assert.deepEqual(Array.from(page.scattrFiles(),x=>x.ext),['m4a','webm']);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../extension/background.js'), 'utf8'), context);
  await new Promise(resolve=>setImmediate(resolve));
  listeners.before({requestId:'unwatched',tabId:8,frameId:0,timeStamp:50});
  assert.equal(vm.runInContext('starts.has("unwatched")',context),false);
  async function send(url, tabId = 7, statusCode = 200, contentType = 'application/vnd.apple.mpegurl') {
    listeners.capture({url, tabId, statusCode, responseHeaders: [{name: 'Content-Type', value: contentType}]});
    await vm.runInContext('serial', context);
  }
  await send('https://cdn.example/master.m3u8', 8);
  assert.equal(deliveries.length, 0);
  await send('https://cdn.example/master.m3u8');
  await send('https://cdn.example/master.m3u8');
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].title, '課堂標題');
  await send('https://cdn.example/opaque-source', 7, 200, 'application/dash+xml');
  assert.equal(deliveries.length, 2);
  await send('https://cdn.example/video.mp4?range=10-100', 7, 200, 'video/mp4');
  await send('https://cdn.example/video.mp4', 7, 206, 'video/mp4');
  assert.equal(deliveries.length, 2);
  await send('https://cdn.example/failing.m3u8', 7, 403);
  assert.equal(deliveries.length, 2);
  await new Promise(resolve => {
    listeners.message({action: 'resend'}, {}, reply => { assert.equal(reply.ok, true); resolve(); });
  });
  assert.equal(deliveries.length, 4);
  lesson = '第二課';
  await send('https://cdn.example/master.m3u8');
  assert.equal(deliveries.at(-1).title, lesson);
  assert.equal(session.captures.length, 3);
  context.chrome.scripting.executeScript=async ({func,args}) => [{
    frameId:0,result:vm.runInContext('('+func.toString()+')('+args[0]+')',page)
  }];
  assert.equal(await vm.runInContext('pageTitle(7,150,0)',context),'第一課');
  assert.equal(await vm.runInContext('pageTitle(7,250,0)',context),'第二課');
  page.location.href='https://course.example/lesson?id=2';
  assert.equal(await vm.runInContext('pageTitle(7,250,0)',context),'第二課');
  clock=300;
  handlers.click({isTrusted:true,composedPath:()=>[new LessonButton('請求開始時')]});
  listeners.before({requestId:'delayed',tabId:7,frameId:0,timeStamp:300,type:'xmlhttprequest'});
  clock=400;
  handlers.click({isTrusted:true,composedPath:()=>[new LessonButton('另一條影片')]});
  listeners.capture({requestId:'delayed',url:'https://cdn.example/delayed.m3u8',tabId:7,
    frameId:0,statusCode:200,responseHeaders:[]});
  await vm.runInContext('serial',context);
  assert.equal(deliveries.at(-1).title,'請求開始時');
  await new Promise(resolve=>listeners.message({action:'reset',tabId:7},{},r=>{assert.equal(r.ok,true);resolve();}));
  assert.equal(session.captures.length,0);
  await send('https://cdn.example/master.m3u8');
  assert.equal(deliveries.at(-1).url,'https://cdn.example/master.m3u8');
  await new Promise(resolve=>listeners.message({action:'deep',tabId:7,enabled:true},{},r=>{assert.equal(r.ok,true);resolve();}));
  assert.equal(attached,true);
  await new Promise(resolve=>listeners.message({action:'deep',tabId:7,enabled:false},{},r=>{assert.equal(r.stopped,true);resolve();}));
  assert.equal(attached,false);
  listeners.remove(7);
  await vm.runInContext('serial', context);
  assert.equal(session.captures.length, 0);
  assert.equal(session.watched['7'], undefined);
  const selected = {text:'✔\n星級昇華・齊打爆！\n07:04', className:'selected',
    getBoundingClientRect:()=>({width:120,height:40,left:800}), matches:()=>true,
    cloneNode(){return {innerText:this.text,querySelectorAll:()=>[]};}};
  const scanPage = vm.createContext({URL,innerWidth:1000,location:{href:'https://course.example/watch?id=1'},
    chrome:{runtime:{sendMessage:async()=>({active:true}),onMessage:{addListener(){}}}},
    performance:{getEntriesByType:()=>[{name:'https://cdn.example/playlist.json?x=1'}]},
    document:{querySelectorAll:selector=>selector.startsWith('a,button')?[selected]:[],addEventListener(){}}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/lesson.js'),'utf8'),scanPage);
  const scanned=vm.runInContext('streamLessonScan()',scanPage);
  assert.equal(scanned.title,'星級昇華・齊打爆！');
  assert.equal(scanned.urls.length,1);
  selected.text='✔\n另一條片\n08:11';
  scanPage.location.href='https://course.example/watch?id=2';
  assert.equal(vm.runInContext('streamLessonScan().title',scanPage),'另一條片');
  const deepFound=[];
  const deepContext=vm.createContext({URL,Date,atob,serial:Promise.resolve(),capture:async d=>deepFound.push(d),
    chrome:{storage:{session:{get:async()=>({watched:{7:true}}),set:async()=>{}}},
      debugger:{onEvent:{addListener(){}},onDetach:{addListener(){}},
        sendCommand:async()=>({body:JSON.stringify({video:[{init_segment:'aW5pdA==',segments:[{url:'part.m4s'}]}]})})}}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../extension/deep.js'),'utf8'),deepContext);
  const target={tabId:7};
  await vm.runInContext('handleNetwork',deepContext)(target,'Network.responseReceived',
    {requestId:'json',response:{status:200,url:'https://cdn.example/opaque',mimeType:'application/json'}});
  await vm.runInContext('handleNetwork',deepContext)(target,'Network.loadingFinished',
    {requestId:'json',encodedDataLength:120});
  await vm.runInContext('serial',deepContext);
  assert.equal(deepFound[0].url,'https://cdn.example/opaque');
  assert.equal(deepFound[0].jsonPlaylist,true);
  handlers.message({action:'watchChanged',active:false});
  assert.equal(page.scattrFiles().length,0);
  console.log('PASS: selected-tab capture, delayed titles, right-column scan, JSON discovery, reset and recapture.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
