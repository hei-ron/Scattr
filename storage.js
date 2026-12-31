// Only opaque random temporary names on disk. No source URLs in persistent storage.
const MiB=1024**2
let memory=0
async function directory(){
  const root=await navigator.storage.getDirectory()
  return root.getDirectoryHandle('scattr-temp',{create:true})
}

export async function cleanup(){
  try{
    const dir=await directory()
    for await (const [key,h] of dir.entries()){
      if(!/^[0-9a-f-]{36}$/.test(key)||h.kind!=='file')continue
      if(Date.now()-(await h.getFile()).lastModified>86400000)await dir.removeEntry(key)
    }
  }catch{}
}

export async function openTemp(job){
  const key=crypto.randomUUID()
  let dir,handle,writer,parts=[],used=0,closed=false
  try{
    dir=await directory()
    handle=await dir.getFileHandle(key,{create:true})
    writer=await handle.createWritable()
  }catch{
    if(handle)await dir.removeEntry(key).catch(()=>{})
  }
  const clear=async()=>{
    if(!closed && writer)await writer.abort().catch(()=>{})
    if(writer)await dir.removeEntry(key).catch(()=>{})
    else memory-=used
    parts=[]
    used=0
    closed=true
  }
  return {
    clear,
    async write(chunk){
      job.controller.signal.throwIfAborted()
      if(writer){
        if(used+chunk.length>2048*MiB)throw Error('超出每項 2 GB 暫存上限。')
        await writer.write(chunk)
      }else{
        if(memory+chunk.length>128*MiB)throw Error('瀏覽器未提供磁碟暫存，記憶體上限為 128 MB。請清除已儲存項目。')
        parts.push(chunk)
        memory+=chunk.length
      }
      used+=chunk.length
      job.total=used
    },
    async finish(){
      if(!used)throw Error('未收到影音資料。')
      if(writer)await writer.close()
      closed=true
      const file=new File(writer?[await handle.getFile()]:parts,job.name,{type:job.mime})
      parts=[]
      if(file.size!==used)throw Error('寫入不完整，請檢查裝置空間。')
      return file
    }
  }
}
