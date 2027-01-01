// One local checkpoint. Frames are written only after the native encoder accepts them.
// An interrupted transaction leaves the previous contiguous prefix intact.
type Chunk = {frames:number;bytes:Uint8Array}
export async function checkpoint(identity:string) {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('minividcut-export',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('frames')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(open.error)
  })
  function transaction<T>(write:boolean,run:(store:IDBObjectStore)=>IDBRequest<T>){
    return new Promise<T>((resolve,reject)=>{
      const tx=db.transaction('frames',write?'readwrite':'readonly')
      const request=run(tx.objectStore('frames'))
      tx.oncomplete=()=>resolve(request.result)
      tx.onabort=()=>reject(tx.error??Error('Could not save export progress.'))
    })
  }
  const clear=()=>transaction(true,store=>store.clear())
  let count=0
  try{
    if(await transaction(false,store=>store.get('identity'))!==identity){
      await transaction(true,store=>{store.clear();return store.put(identity,'identity')})
    }
  }catch(error){db.close();throw error}
  return {
    async replay(send:(bytes:Uint8Array,frames:number)=>Promise<unknown>,signal:AbortSignal,total:number){
      while(count<total){
        signal.throwIfAborted()
        const chunk:Chunk|undefined=await transaction(false,store=>store.get(count))
        if(!chunk)break
        if(!(chunk.bytes instanceof Uint8Array)||!Number.isSafeInteger(chunk.frames)||chunk.frames<1||chunk.frames>total-count){
          await clear()
          throw Error('Saved export progress was damaged. Start the export again.')
        }
        await send(chunk.bytes,chunk.frames)
        count+=chunk.frames
      }
      return count
    },
    async add(bytes:Uint8Array,frames:number){
      await transaction(true,store=>store.put({bytes,frames},count))
      count+=frames
    },
    clear,
    close:()=>db.close()
  }
}
