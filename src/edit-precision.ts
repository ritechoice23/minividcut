import {isTimed,isVisual,laneOf,findItem,freshId,mediaById,pieceSource,MAX_EDIT_ITEMS,MIN_ITEM,type EditDocument,type Item} from './edit-doc.ts'
const round3=(v:number)=>Math.round(v*1000)/1000
import {lockedChange} from './edit-render.ts'
import {animates,earlierMotion,laterMotion} from './edit-motion.ts'
import {laterLevels,laterStart} from './edit-levels.ts'
import {earlierSpeeds,elapsedAt,laterSpeeds,played,rateAt,sourceAt,sourceEnd,sourceLength} from './edit-time.ts'

export function validLanes(items:Item[]){
 if(items.length>MAX_EDIT_ITEMS)return false
 const ends=new Map<string,number>()
 for(const i of [...items].sort((a,b)=>a.start-b.start)){
   if(!Number.isFinite(i.start+i.length)||i.start<0||i.length<MIN_ITEM)return false
   const key=i.track+':'+laneOf(i)
   if(i.start<(ends.get(key)??0)-.0001)return false
   ends.set(key,i.start+i.length)
 }
 return true
}
function checked(doc:EditDocument,items:Item[]){
 const next={...doc,items,updatedAt:Date.now()}
 return validLanes(items)&&!lockedChange(doc,next)?next:doc
}
export function trimAt(doc:EditDocument,id:string,at:number,edge:'in'|'out'){
 const target=findItem(doc,id)
 if(!target)return doc
 const cut=at-target.start
 if(cut<MIN_ITEM||target.length-cut<MIN_ITEM)return doc
 const item={...target}
 if(edge==='out'){
   item.length=cut
   if(isTimed(item)&&isTimed(target)&&(target.props?.reverse||target.props?.freeze))item.sourceStart=pieceSource(target,target.start,cut)
 }
 else{
   item.start=at
   item.length-=cut
   if(isTimed(item)&&isTimed(target))item.sourceStart=pieceSource(target,at,target.length-cut)
   if(isVisual(item))delete item.transition
   if(item.props&&animates(item.props))item.props=laterMotion(item.props,cut,false)
   if(item.props?.levels?.length)item.props={...item.props,levels:laterLevels(item.props.levels,cut)}
   if(item.props?.speeds?.length)item.props={...item.props,speeds:laterSpeeds(item.props.speeds,cut)}
 }
 return checked(doc,doc.items.map(i=>i===target?item:i))
}
/**
 * Drags one edge of an item to `at`, extending into earlier/later source footage where
 * there is any. Shortening is trimAt; extension is clamped by the media bounds (or the
 * timeline start for pictures/text), so a resized item always reloads and exports.
 */
export function resizeItem(doc:EditDocument,id:string,edge:'in'|'out',at:number){
 const target=findItem(doc,id)
 if(!target||!Number.isFinite(at))return doc
 if(edge==='in'&&at>target.start)return trimAt(doc,id,at,'in')
 if(edge==='out'&&at<target.start+target.length)return trimAt(doc,id,at,'out')
 const item={...target}
 if(edge==='in'){
  let ext=target.start-at
  if(ext<=0)return doc
  if(isTimed(item)){
   if(item.props?.freeze){
    // A held frame can be as long as wanted.
   }else if(item.props?.reverse){
    // The start of a reversed item shows the end of its source, so it grows into later footage.
    const media=mediaById(doc,item.media)
    if(!media)return doc
    ext=Math.min(ext,(media.duration-sourceEnd(item))/rateAt(item.props,0))
    if(ext<=0)return doc
   }else if(item.kind==='audio'&&item.loop){
    // Looping music can start earlier freely; its source position wraps at render.
   }else{
    ext=Math.min(ext,item.sourceStart/rateAt(item.props,0))
    if(ext<=0)return doc
    item.sourceStart=round3(sourceAt(item,item.start-ext))
   }
  }else{
   ext=Math.min(ext,item.start)
   if(ext<=0)return doc
  }
  item.start=round3(item.start-ext)
  item.length=round3(item.length+ext)
  if(isTimed(item)&&!(item.kind==='audio'&&item.loop))item.sourceStart=round3(item.sourceStart)
  if(item.props&&animates(item.props))item.props=earlierMotion(item.props,ext)
  if(item.props?.levels?.length)item.props={...item.props,levels:laterStart(item.props.levels,ext)}
  if(item.props?.speeds?.length)item.props={...item.props,speeds:earlierSpeeds(item.props.speeds,ext)}
 }else{
  let ext=at-(target.start+target.length)
  if(ext<=0)return doc
  if(isTimed(item)&&item.props?.reverse){
   // The end of a reversed item shows the start of its source, so it grows into earlier footage.
   ext=Math.min(ext,elapsedAt(item.props,sourceLength(item)+item.sourceStart)-item.length)
   if(ext<=0)return doc
   item.sourceStart=round3(sourceEnd(item)-played(item.props,item.length+ext))
  }else if(isTimed(item)&&!item.props?.freeze&&!(item.kind==='audio'&&item.loop)){
   const media=mediaById(doc,item.media)
   if(!media)return doc
   const room=elapsedAt(item.props,media.duration-item.sourceStart)-item.length
   ext=Math.min(ext,room)
   if(ext<=0)return doc
  }
  item.length=round3(item.length+ext)
 }
 if(item.length<MIN_ITEM)return doc
 return checked(doc,doc.items.map(i=>i===target?item:i))
}
export function selectionIds(doc:EditDocument,ids:string[]){
 const links=new Set(doc.items.filter(i=>ids.includes(i.id)&&i.link).map(i=>i.link))
 return doc.items.filter(i=>ids.includes(i.id)||i.link&&links.has(i.link)).map(i=>i.id)
}
export function linkItems(doc:EditDocument,ids:string[]){
 const chosen=selectionIds(doc,ids)
 if(chosen.length<2)return doc
 const first=findItem(doc,chosen[0])!
 const unlink=first.link&&chosen.every(id=>findItem(doc,id)?.link===first.link)
 const link=unlink?undefined:crypto.randomUUID()
 return checked(doc,doc.items.map(i=>chosen.includes(i.id)?{...i,link}:i))
}
export function shiftItems(doc:EditDocument,ids:string[],delta:number){
 const chosen=selectionIds(doc,ids)
 return checked(doc,doc.items.map(i=>chosen.includes(i.id)?{...i,start:i.start+delta}:i))
}
export function duplicateItems(doc:EditDocument,ids:string[]){
 const chosen=selectionIds(doc,ids)
 const originals=doc.items.filter(i=>chosen.includes(i.id))
 if(!originals.length)return doc
 const start=Math.min(...originals.map(i=>i.start))
 const end=Math.max(...originals.map(i=>i.start+i.length))
 const links=new Map<string,string>()
 const made=new Map<string,string>()
 const copies:Item[]=[]
 for(const i of originals){
   if (i.link&&!links.has(i.link))links.set(i.link,crypto.randomUUID())
   copies.push({...i,id:freshId({...doc,items:doc.items.concat(copies)}),start:end+i.start-start,...(i.link?{link:links.get(i.link)}:{})})
 }
 // Copies of a group follow the copy of its leader, not the original.
 copies.forEach((copy,n)=>made.set(originals[n].id,copy.id))
 const followed=copies.map(copy=>{
  const {partOf:_partOf,...own}=copy.props??{}
  const to=own.follow&&made.get(own.follow.item)
  const loop=own.moves?.loop
  // The music goes on under a copy, unless it was copied too.
  if(loop?.beats&&!originals.some(i=>i.kind==='audio'))own.moves={...own.moves,loop:{...loop,beats:loop.beats.map(beat=>round3(beat-(end-start)))}}
  return copy.props?{...copy,props:to?{...own,follow:{...own.follow!,item:to}}:own}:copy
 }) as Item[]
 return checked(doc,doc.items.concat(followed))
}
