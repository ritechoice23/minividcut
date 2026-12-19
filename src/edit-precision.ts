import {isTimed,isVisual,laneOf,findItem,freshId,MAX_EDIT_ITEMS,MIN_ITEM,type EditDocument,type Item} from './edit-doc.ts'
import {lockedChange} from './edit-render.ts'
import {position} from './edit-properties.ts'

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
 if(edge==='out')item.length=cut
 else{
   item.start=at
   item.length-=cut
   if(isTimed(item))item.sourceStart+=cut*(item.props?.rate??1)
   if(isVisual(item))delete item.transition
   if(item.props?.motion?.length)item.props={...item.props,motion:[{...position(item.props,cut),at:0},...item.props.motion.filter(k=>k.at>cut).map(k=>({...k,at:k.at-cut}))]}
 }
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
 const copies:Item[]=[]
 for(const i of originals){
   if (i.link&&!links.has(i.link))links.set(i.link,crypto.randomUUID())
   copies.push({...i,id:freshId({...doc,items:doc.items.concat(copies)}),start:end+i.start-start,...(i.link?{link:links.get(i.link)}:{})})
 }
 return checked(doc,doc.items.concat(copies))
}
