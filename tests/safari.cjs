const {chromium,webkit}=require('playwright'),path=require('node:path')
const dir=path.resolve(__dirname,'../web/dist')
const assert=require('node:assert/strict')
async function checkScanner(fixture,code){
 await fixture.route('**/*.mp4',r=>r.abort())
 await fixture.route('**/*.mp3',r=>r.abort())
 await fixture.evaluate(()=>performance.clearResourceTimings())
 await fixture.route('https://other.test/**',r=>r.fulfill({body:'<video src="private.mp4"></video>',contentType:'text/html'}))
 await fixture.setContent(
  '<iframe srcdoc="<video preload=none src=/frame.mp4></video>"></iframe>'+
  '<iframe src="https://other.test/embed/123"></iframe>'+
  '<div id="host"></div><a href="/watch/1">Episode 1</a><a href="/logout">Episode 2</a>'+
  '<script type="application/ld+json">{"contentUrl":"https://films.test/content","drmItem":{"drm":true,"file":"https://films.test/skip.mp4"}}</script>'+
  '<a href="/html.elements.video.json">documentation</a><a href="/seg42.mp4">segment</a>'+
  '<video src="blob:https://scattr.test/fake"></video>')
 await fixture.evaluate(()=>{
   document.querySelector('#host').attachShadow({mode:'open'}).innerHTML='<audio preload="none" src="/sound.mp3"></audio>'
 })
 await fixture.evaluate(code)
 const result=JSON.parse((await fixture.evaluate(()=>window.result)).slice(8))
 assert.deepEqual(result.items.map(x=>new URL(x[0]).pathname).sort(),['/content','/frame.mp4','/sound.mp3','/watch/1'])
 assert.equal(result.stats.frames,1)
 assert.deepEqual(result.frames,['https://other.test/embed/123'])
 assert.equal(result.stats.blobs,1)
 await fixture.setContent('<video controlslist="nodownload" src="hidden.mp4"></video>')
 await fixture.evaluate(code)
 assert.equal(JSON.parse((await fixture.evaluate(()=>window.result)).slice(8)).items.length,0)
}
async function exercise(page,paste){
 await paste('SCATTR2:bad')
 assert.match(await page.textContent('#msg'),/不完整/)
 await paste('SCATTR2:'+JSON.stringify({items:[],stats:{frames:1,blobs:1},frames:['https://other.test/embed/123','https://other.test/logout','https://other.test/embed/123?session=test']}))
 assert.equal(await page.locator('#players a').count(),1)
 assert.match(await page.textContent('#diagnosis'),/嵌入.*blob/)
 await paste('SCATTR1:["https://one.test/a.mp4","https://two.test/b.mp4","https://two.test/b.mp4"]')
 assert.equal(await page.locator('#choices .item').count(),2)
 await page.route('https://two.test/**',route=>route.abort())
 await page.selectOption('#domains','https://two.test')
 await page.click('#batch')
 await page.waitForSelector('#choices a')
 assert.equal(await page.locator('#choices a').getAttribute('href'),'https://two.test/b.mp4')
 await page.click('#back')
 await page.click('#settings')
 await page.selectOption('#theme','dark')
 assert.equal(await page.getAttribute('html','data-mode'),'dark')
 await page.uncheck('#convert')
 await page.check('#convert')
 await page.click('#help')
 await page.waitForSelector('#limits')
 await page.click('#done')
 await page.click('#install')
 await page.waitForSelector('#guide')
 await page.click('#done')
 const init=Buffer.from([0,0,0,9,109,111,111,118,0])
 const part=Buffer.from([0,0,0,9,109,111,111,102,1,0,0,0,9,109,100,97,116,2])
 const files={
  '/init.mp4':init,'/part.m4s':part,
  '/movie.mpd':'<MPD mediaPresentationDuration="PT2S"><Period><AdaptationSet mimeType="video/mp4"><Representation id="r"><SegmentList><Initialization sourceURL="init.mp4"/><SegmentURL media="part.m4s"/></SegmentList></Representation></AdaptationSet></Period></MPD>',
  '/parts.json':JSON.stringify({duration:2,video:[{format:'dash',init_segment:init.toString('base64'),segments:[{url:'part.m4s'}]}]}),
  '/live.m3u8':'#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:2\n#EXTINF:2,\nstream.ts',
  '/stream.ts':require('fs').readFileSync(path.join(dir,'demo/tide0.ts')),
  '/bad.m3u8':'#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\n#EXTINF:2,\nstream.ts\n#EXT-X-ENDLIST'
 }
 await page.route('https://asset.test/**',r=>{
  const file=new URL(r.request().url()).pathname
  return r.fulfill({body:files[file],headers:{'Access-Control-Allow-Origin':'*'}})
 })
 await page.fill('#url','https://asset.test/bad.m3u8')
 await page.click('#go')
 await page.waitForFunction(()=>document.querySelector('#msg').classList.contains('error'))
 for(const file of ['/movie.mpd','/parts.json','/live.m3u8']){
  await page.fill('#url','https://asset.test'+file)
  if(file==='/parts.json')await page.setInputFiles('#local',{name:'parts.json',mimeType:'application/json',buffer:Buffer.from(files[file])})
  else await page.click('#go')
  await page.waitForSelector('#choices input[type=checkbox]')
  await page.click('#add')
  const job=page.locator('.job').last()
  if(file.includes('live')){
   await page.waitForFunction(()=>document.querySelector('#jobs .job:last-child small').textContent.includes('已錄製'))
   await job.getByText('結束並保留').click()
  }
  await job.getByText('儲存',{exact:true}).waitFor()
  await page.click('#home')
 }
 await page.click('#downloads')
 page.on('dialog',d=>d.accept())
 await page.click('#removeDone')
 await page.waitForSelector('#empty')
 await page.click('#begin')
 for(const [site,help] of [['youtu.be','support.google.com'],['www.instagram.com','help.instagram.com'],['open.spotify.com','support.spotify.com']]){
  await page.fill('#url','https://'+site+'/placeholder')
  await page.click('#go')
  await page.waitForSelector('#login')
  const link=new URL(await page.getAttribute('#login','href'))
  assert.equal(link.hostname,help)
  assert.ok(!link.href.includes('placeholder'))
 }
 let attempts=0
 await page.route('https://retry.test/**',route=>{
  if(++attempts===2)return route.fulfill({status:503})
  return route.fulfill({body:files['/stream.ts'],contentType:'audio/mpeg',headers:{'Access-Control-Allow-Origin':'*'}})
 })
 await page.fill('#url','https://retry.test/invalid.mp3')
 await page.click('#go')
 await page.waitForSelector('#choices input[type=checkbox]')
 await page.fill('#choices input[type=text]','test:filename')
 await page.click('#add')
 await page.getByText('重試',{exact:true}).click()
 await page.waitForFunction(()=>document.querySelector('.job small').textContent.includes('格式不符'))
 await page.getByText('移除',{exact:true}).click()
 await page.click('#home')
 await page.route('https://slow.test/**',r=>new Promise(resolve=>setTimeout(()=>{r.abort().catch(()=>{});resolve()},700)))
 await page.fill('#url','https://slow.test/page')
 await page.click('#go')
 await page.getByText('取消分析').click()
 await page.waitForSelector('#go[aria-busy=false]')
 console.log('diagnostics, fallback, preferences, DRM, MPD, JSON, HLS live, clear and abort OK')
}
;(async()=>{
 let browser
 try{
 browser=process.env.WEBKIT?await webkit.launch():await chromium.launch({channel:'chrome'})
 for(const width of [390,320,1024]){
 const page=await browser.newPage({serviceWorkers:'block',viewport:{width,height:844},isMobile:width<500,colorScheme:width===390?'light':'dark'})
 page.on('pageerror',e=>{throw e})
 await page.route('https://scattr.test/**',route=>route.fulfill({path:dir+(new URL(route.request().url()).pathname==='/'?'/index.html':new URL(route.request().url()).pathname)}))
 await page.goto('https://scattr.test/')
 page.setDefaultTimeout(3000)
 console.log('width',width,await page.evaluate(()=>document.documentElement.scrollWidth))
 await page.click('#safari')
 const code=await page.inputValue('#code')
 const bookmark=await page.inputValue('#bookmark')
 await page.click('#done')
 const fixture=await browser.newPage()
 await fixture.route('https://scattr.test/**',r=>r.fulfill({path:dir+new URL(r.request().url()).pathname}))
 await fixture.goto('https://scattr.test/test.html')
 await fixture.click('#load')
 await fixture.evaluate(()=>{window.completion=x=>window.result=x})
 await fixture.evaluate(code)
 const payload=await fixture.evaluate(()=>window.result)
 if(width===390){
  await fixture.evaluate(href=>{
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
    window.alert=()=>{}
    location.href=href
  },bookmark)
  await fixture.waitForFunction(()=>window.copied===window.result,null,{timeout:4000})
  console.log('bookmark matches shortcut')
 }
 if(width===390)await checkScanner(fixture,code)
 await fixture.close()
 if(JSON.parse(payload.slice(8)).items.length!==2)throw Error('capture')
 const paste=val=>page.evaluate(val=>{
 const data={getData:()=>val}
 document.querySelector('#url').onpaste({clipboardData:data,preventDefault(){}})
 },val)
 await paste('SCATTR1:["http://localhost/test.mp4","javascript:void(0)"]')
 if(await page.isVisible('#results'))throw Error('unsafe')
 await paste(payload)
 await page.click('#batch')
 await page.waitForSelector('#choices input[type=checkbox]')
 await page.click('#all')
 if(width===390){
 let n=0,first=0
 await page.route('**/tide0.ts',r=>{first++;return r.fallback()})
 await page.route('**/tide1.ts',r=>++n<=3?r.fulfill({status:503}):r.fallback())
 await page.click('#add')
 await page.getByText('繼續下載').click({timeout:9000})
 await page.waitForFunction(()=>document.querySelectorAll('.job .primary').length===2)
 console.log('resume',first,n,await page.locator('.job small').allTextContents())
 if(first!==1||n!==4)throw Error('retry')
 await page.click('#home')
 await exercise(page,paste)
 }
 await page.route('https://films.test/**',r=>{
 const path=new URL(r.request().url()).pathname
 const body=path==='/'?'<a href="/episode/1">Episode 1</a><a href="/watch/2"><img alt="Episode 2"></a><a href="/logout">Episode 3</a><button>播放</button>':path==='/login'?'<input type=password>':'<video src="'+path+'.mp4"></video>'
 return r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},body,contentType:'text/html'})
 })
 await page.fill('#url','https://films.test/')
 await page.click('#go')
 await page.click('#batch')
 await page.waitForSelector('#choices input[type=checkbox]')
 if(await page.locator('#choices input[type=checkbox]').count()!==2)throw Error('batch')
 await page.click('#all')
 console.log(await page.textContent('#add'))
 await page.fill('#url','https://films.test/login')
 await page.click('#go')
 await page.waitForSelector('#login')
 console.log('Login detected')
 await page.click('#clear')
 await page.waitForTimeout(510)
 }
 } finally{await browser?.close();}
})()
