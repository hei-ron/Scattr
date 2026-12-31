const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
async function check(source, expected){
  const elements=new Map(); let probes=0;
  const get=id=>{if(!elements.has(id))elements.set(id,{dataset:{},value:'',textContent:'',replaceChildren(){},removeAttribute(){},append(){}});return elements.get(id);};
  const state={sources:[{id:'one',tab:7,title:'Synthetic',kind:'JSON 分段清單',path:'local',...source}],jobs:[],names:[],folders:[],folder:'',parallel:2,budget:8};
  const ctx=vm.createContext({AbortSignal,setTimeout(){},setInterval(){},Option:function(){},
    document:{documentElement:{dataset:{}},getElementById:get,createElement:()=>({append(){}})},
    chrome:{tabs:{query:async()=>[{id:7}]},runtime:{sendNativeMessage:async()=>({ok:true,token:'synthetic'})},
      storage:{local:{get:async()=>({}),set:async()=>{}},session:{get:async()=>({watched:{}})}}},
    fetch:async(_,options)=>{const action=JSON.parse(options.body).action;if(action==='probe')probes++;return {ok:true,json:async()=>action==='state'?state:action==='preview'?{error:'Synthetic preview error'}:{}};}});
  vm.runInContext(fs.readFileSync('extension/popup.js','utf8'),ctx);
  await new Promise(r=>setImmediate(r));
  await vm.runInContext('refresh()',ctx);
  assert.equal(get('engine').textContent,'● 已連線');
  let finish;
  ctx.chrome.runtime.sendNativeMessage=()=>new Promise(resolve=>{finish=resolve;});
  const pending=get('reconnect').onclick();
  get('token').value='manual';
  await get('pair').onclick();
  finish({ok:true,token:'late'});
  await pending;
  assert.equal(vm.runInContext('token',ctx),'manual');
  assert.equal(get('queue').disabled,expected);
  assert.ok(!get('notice').textContent.includes('版本過舊'));
  assert.ok(probes<=1,'Must not repeatedly probe legacy helpers');
  if(source.probe?.status==='error')assert.equal(get('probeText').textContent,'Failed safely');
}
(async()=>{await check({qualities:['720p']},false);await check({qualities:[]},true);
 await check({probe:{status:'ok',text:'Validated'}},false);
 await check({probe:{status:'error',text:'Failed safely'}},true);
 console.log('PASS popup legacy/current compatibility, automatic connection, errors and probe deduplication');
})().catch(e=>{console.error(e);process.exitCode=1;});
