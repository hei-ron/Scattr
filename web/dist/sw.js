// Never cache authenticated HTML, source URLs, media, or network responses from other sites.
// Let the host handle sign-in even at launch from the Home Screen.
const assets=['style.css','wave.webp','icon-180.png','icon-192.png','icon-512.png','demo/tide.jpg','demo/chime.jpg']
  .map(path=>new URL(path,self.registration.scope).href)
const key='scattr-art-2.1.0'
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys())if(name.startsWith('scattr-art-')&&name!==key)await caches.delete(name)
  await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
  const req=event.request
  if(req.method!=='GET'||!assets.includes(req.url))return
  event.respondWith((async()=>{
    try{
      const result=await fetch(req)
      if(result.ok&&!result.redirected&&/^(image\/|text\/css)/.test(result.headers.get('content-type'))){
        const copy=result.clone()
        try{await (await caches.open(key)).put(req,copy)}catch{}
      }
      return result
    }catch(e){
      const cached=await caches.match(req)
      if(cached)return cached
      throw e
    }
  })())
})
