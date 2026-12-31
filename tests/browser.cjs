// Invoked by tests/smoke.py with STREAMLESSON_BROWSER=1 and Playwright on NODE_PATH.
const {chromium}=require('playwright');
const path=require('node:path'), assert=require('node:assert/strict');
const [origin,folder,port]=process.argv.slice(2);
const extension=path.resolve('extension');
async function main(){
  const context=await chromium.launchPersistentContext('',{channel:'chrome',headless:true,args:[
    '--disable-extensions-except='+extension,'--load-extension='+extension,
    '--disable-features=DisableLoadExtensionCommandLineSwitch,DisableDisableExtensionsExceptCommandLineSwitch'
  ]});
  try {
    const worker=context.serviceWorkers().find(w=>w.url().endsWith('/background.js')) ||
      await context.waitForEvent('serviceworker',{timeout:8000,predicate:w=>w.url().endsWith('/background.js')});
    const site=context.pages()[0];
    await site.goto(origin);
    const tab=await worker.evaluate(async ({origin,token,port})=>{
      const send=globalThis.fetch;
      globalThis.fetch=(url,init)=>send(String(url).replace('127.0.0.1:48763','127.0.0.1:'+port),init);
      await chrome.storage.local.set({token});
      return (await chrome.tabs.query({})).find(t=>t.url.startsWith(origin));
    },{origin,token:process.env.TEST_PAIR,port});
    assert.ok(tab);
    const popup=await context.newPage();
    await popup.setViewportSize({width:462,height:600});
    // A standalone popup page needs the player tab and the isolated test helper.
    await popup.addInitScript(({tab,port})=>{
      chrome.tabs.query=async()=>[tab];
      chrome.runtime.sendNativeMessage=async()=>({ok:false,error:'Offline test'});
      const send=window.fetch;
      window.fetch=(url,init)=>send(String(url).replace('127.0.0.1:48763','127.0.0.1:'+port),init);
    },{tab,port});
    popup.setDefaultTimeout(15000);
    popup.on('pageerror',e=>console.log('popup error',e.name));
    await popup.goto(new URL('popup.html',worker.url()).href);
    await popup.locator('#engine:has-text("已連線")').waitFor();
    await popup.click('#theme');
    await popup.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    await popup.locator('#connection summary').click();
    await popup.click('#reconnect');
    await popup.getByText('Offline test').waitFor();
    await popup.click('#pair');
    await popup.getByText('已手動連接。').waitFor();
    await popup.click('#scan');
    async function selectSource(kind){
      const option=popup.locator('#src option').filter({hasText:kind}).first();
      await popup.selectOption('#src',await option.getAttribute('value'));
    }
    await selectSource('playlist.json');
    await popup.locator('#probeText:has-text("約 00:00:08")').waitFor();
    await popup.locator('#free:has-text("成品約"):has-text("可用")').waitFor();
    await popup.screenshot({path:'output/playwright/json.png',fullPage:true});
    await selectSource('master.m3u8');
    await popup.waitForFunction(()=>!document.querySelector('#queue').disabled);
    assert.equal(await popup.inputValue('#name'),'Test Clip');
    await popup.fill('#name','Browser clip');
    await popup.fill('#folder',path.join(folder,'missing'));
    await popup.click('#browse');
    await popup.locator('#folderStatus[data-error="true"]').waitFor();
    assert.ok(await popup.isDisabled('#choose'));
    await popup.click('#dismiss');
    await popup.fill('#folder',path.join(folder,'本月精選'));
    await popup.click('#browse');
    await popup.click('#drives');
    await popup.locator('#folderList button').first().waitFor();
    await popup.click('#recent');
    await popup.locator('#folderList button').first().click();
    await popup.locator('#up:enabled').click();
    await popup.locator('#folderList button').first().waitFor();
    await popup.screenshot({path:'output/playwright/folders.png'});
    await popup.fill('#filter','素材');
    await popup.locator('#folderList button').click();
    await popup.locator('#choose:enabled').waitFor();
    await popup.click('#dismiss');
    assert.equal(await popup.inputValue('#folder'),path.join(folder,'本月精選'));
    await popup.click('#browse');
    await popup.locator('#up:enabled').click();
    await popup.getByText('剪輯素材',{exact:true}).waitFor();
    await popup.click('#choose');
    await popup.locator('#picker').waitFor({state:'hidden'});
    assert.equal(await popup.inputValue('#folder'),folder);
    assert.equal(await popup.inputValue('#name'),'Browser clip');
    await popup.reload();
    await popup.waitForFunction(f=>document.querySelector('#folder').value===f,folder);
    await selectSource('master.m3u8');
    assert.equal(await popup.locator('html').getAttribute('data-theme'),'dark');
    await popup.fill('#name','Browser clip');
    await popup.waitForFunction(()=>document.querySelector('#suggest option[value="第三期"]'));
    assert.equal(await popup.inputValue('#name'),'Browser clip');
    for(const value of ['Local player','lesson3','第三期']){
      await popup.selectOption('#suggest',value);
      assert.equal(await popup.inputValue('#name'),value);
    }
    await popup.fill('#name','Browser clip');
    await popup.locator('details:has(#rate) summary').click();
    assert.equal(Number(await popup.inputValue('#budget')),0);
    assert.equal(Number(await popup.inputValue('#parallel')),32);
    await popup.fill('#budget','0.4');
    await popup.click('#limits');
    await popup.getByText('已套用流量設定。').waitFor();
    await popup.selectOption('#mode','percent');
    await popup.fill('#percent','30');
    await popup.locator('#estimate:has-text("0.120")').waitFor();
    await popup.screenshot({path:'output/playwright/budget.png',fullPage:true});
    await popup.locator('details:has(#rate) summary').click();
    await popup.locator('#preview').waitFor();
    assert.equal(await popup.inputValue('#name'),'Browser clip');
    await popup.screenshot({path:'output/playwright/capture.png',fullPage:true});
    await popup.click('#theme');
    await popup.waitForFunction(()=>document.documentElement.dataset.theme==='light');
    await popup.screenshot({path:'output/playwright/light.png',fullPage:true});
    assert.ok(await popup.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.querySelector('#queue').getBoundingClientRect().bottom<=innerHeight));
    await popup.click('#queue');
    await popup.getByText('上限 0.12 MiB/s').waitFor();
    await popup.waitForFunction(()=>document.querySelector('progress')?.value>0, null, {timeout:30000});
    await popup.screenshot({path:'output/playwright/queue.png'});
    await popup.getByRole('button',{name:'暫停'}).click();
    await popup.getByRole('button',{name:'繼續'}).click();
    await popup.getByText('下載中',{exact:true}).waitFor({timeout:30000});
    console.log('PASS Chrome themes, 30% limit, pause/resume; closing isolated Chrome during download');
  } finally { await context.close(); }
}
main().catch(e=>{console.error(e.message.slice(0,450));process.exitCode=1;});
