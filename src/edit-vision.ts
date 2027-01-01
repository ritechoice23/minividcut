/** Follow a textured patch between two grayscale frames, rejecting ambiguous matches. */
export function matchPatch(a: Uint8Array,b: Uint8Array,w:number,h:number,x:number,y:number) {
  const inside=(u:number,v:number)=>u>=6&&v>=6&&u<w-6&&v<h-6
  if(!inside(x,y)) throw Error('Choose a point farther from the edge.')
  let best=Infinity, dx=0, dy=0, low=255, high=0
  const offsets:number[]=[]
  for(let j=-6;j<=6;j++) for(let i=-6;i<=6;i++){
    offsets.push(j*w+i)
    const l=a[(y+j)*w+x+i]
    low=Math.min(low,l); high=Math.max(high,l)
  }
  if(high-low<15) throw Error('Choose a point with more contrast.')
  for(let v=-12;v<=12;v++) for(let u=-12;u<=12;u++){
    if(!inside(x+u,y+v)) continue
    let cost=(u*u+v*v)*2
    const from=y*w+x, to=from+v*w+u
    for(const i of offsets){
      cost+=Math.abs(a[from+i]-b[to+i])
      if(cost>=best) break
    }
    if(cost<best){best=cost;dx=u;dy=v}
  }
  if(best>offsets.length*38) throw Error('Lost the point. Choose a clearer detail or shorten the clip.')
  return {x:x+dx,y:y+dy}
}

/**
 * Where a patch of the first frame is now, to a part of a pixel. Each step from frame to frame rounds a
 * little, and this takes back what has added up. Nothing is given when the patch no longer looks the same.
 */
export function settle(first: Uint8Array, now: Uint8Array, w: number, h: number, from: { x: number; y: number }, near: { x: number; y: number }) {
  const inside = (u: number, v: number) => u >= 6 && v >= 6 && u < w - 6 && v < h - 6
  const apart = (x: number, y: number) => {
    if (!inside(x, y)) return Infinity
    let sum = 0
    for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) sum += (first[(from.y + j) * w + from.x + i] - now[(y + j) * w + x + i]) ** 2
    return sum
  }
  if (!inside(from.x, from.y)) return undefined
  let best = Infinity, x = 0, y = 0
  for (let v = -3; v <= 3; v++) for (let u = -3; u <= 3; u++) {
    const sum = apart(near.x + u, near.y + v)
    if (sum < best) { best = sum; x = near.x + u; y = near.y + v }
  }
  // Sharp edges differ a lot when they are half a pixel apart, so the patch is held against its own contrast.
  let sum = 0, squares = 0
  for (let j = -6; j <= 6; j++) for (let i = -6; i <= 6; i++) { const l = first[(from.y + j) * w + from.x + i]; sum += l; squares += l * l }
  if (!(best <= 0.4 * (squares - sum * sum / 169) + 169 * 8 ** 2)) return undefined
  // Between two pixels, the lowest point of a curve through the three nearest.
  const part = (before: number, after: number) => Number.isFinite(before + after) && before + after > 2 * best ? (before - after) / (2 * (before + after - 2 * best)) : 0
  return { x: x + part(apart(x - 1, y), apart(x + 1, y)), y: y + part(apart(x, y - 1), apart(x, y + 1)) }
}

/** Fill a small source rectangle by interpolating the pixels on its four edges. */
export function repair(data:Uint8ClampedArray,w:number,h:number){
  for(let y=1;y<h-1;y++) for(let x=1;x<w-1;x++){
    const left=1/x**2, right=1/(w-1-x)**2, top=1/y**2, bottom=1/(h-1-y)**2
    for(let c=0;c<4;c++) data[4*(y*w+x)+c]=(
      left*data[4*y*w+c]+right*data[4*(y*w+w-1)+c]+top*data[4*x+c]+bottom*data[4*((h-1)*w+x)+c]
    )/(left+right+top+bottom)
  }
}

export type Point={x:number;y:number}
export type Track={at:number;points:Point[]}[]

export function readTrack(value:unknown,count:number):Track {
  if(!Array.isArray(value)||!value.length||value.length>2000)throw Error('Invalid tracking data')
  let last=-1
  return value.map(({at,points})=>{
    if(!Number.isFinite(at)||at<0||at<=last||at>86400||!Array.isArray(points)||points.length!==count)throw Error('Invalid tracking time')
    last=at
    const checked=points.map(({x,y})=>{
      if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>1000||Math.abs(y)>1000)throw Error('Invalid tracked point')
      return {x,y}
    })
    if(count===4)projection(checked)
    return {at,points:checked}
  })
}

export function pointsAt(track:Track,time:number) {
  const i=track.findIndex(frame=>frame.at>=time)
  if(i<=0)return track[i<0?track.length-1:0].points
  const a=track[i-1],b=track[i],f=(time-a.at)/(b.at-a.at)
  return a.points.map(({x,y},j)=>({x:x+(b.points[j].x-x)*f,y:y+(b.points[j].y-y)*f}))
}

// Use the median across the picture so a foreground subject cannot steer the crop.
export function cameraShift(a:Uint8Array,b:Uint8Array,w:number,h:number) {
  const shifts:Point[]=[]
  for(let row=1;row<=3;row++)for(let col=1;col<=5;col++){
    const x=Math.round(w*col/6),y=Math.round(h*row/4)
    try{
      const near=matchPatch(a,b,w,h,x,y)
      // Whole pixels of this small picture are several of the real one, which would show as a tremble.
      const p=settle(a,b,w,h,{x,y},near)??near
      shifts.push({x:p.x-x,y:p.y-y})
    }catch{ /* Ignore flat or occluded patches. */ }
  }
  if(shifts.length<3)throw Error('Too few details to measure camera motion. Choose a shorter shot or a point.')
  const median=(axis:'x'|'y')=>shifts.map(p=>p[axis]).sort((a,b)=>a-b)[Math.floor(shifts.length/2)]
  return {x:median('x'),y:median('y')}
}

// Map the unit square to four clockwise corners using homogeneous coordinates.
export function projection([a,b,c,d]:Point[]){
  const dx=b.x-c.x,dy=b.y-c.y,ex=d.x-c.x,ey=d.y-c.y
  const sx=a.x-b.x+c.x-d.x,sy=a.y-b.y+c.y-d.y
  const det=dx*ey-dy*ex
  if(Math.abs(det)<1e-7)throw Error('The surface is too narrow.')
  const g=(sx*ey-sy*ex)/det,h=(dx*sy-dy*sx)/det
  if(Math.min(1+g,1+h,1+g+h)<.001||det>=0)throw Error('Choose corners clockwise from the top left.')
  return [b.x*(1+g)-a.x,b.y*(1+g)-a.y,g,d.x*(1+h)-a.x,d.y*(1+h)-a.y,h,a.x,a.y,1]
}

// Sample a clean piece of the same picture, feathering the seam on all four sides.
export function clonePatch(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number,donor:Point){
  const sw=ctx.canvas.width,sh=ctx.canvas.height
  const patch=ctx.getImageData(x,y,w,h)
  const clean=ctx.getImageData(Math.max(0,Math.min(sw-w,Math.round(donor.x*sw/100-w/2))),Math.max(0,Math.min(sh-h,Math.round(donor.y*sh/100-h/2))),w,h)
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const alpha=Math.min(1,Math.min(i,j,w-1-i,h-1-j)/Math.max(1,.12*Math.min(w,h)))
    for(let k=4*(j*w+i);k<4*(j*w+i+1);k++)patch.data[k]+=alpha*(clean.data[k]-patch.data[k])
  }
  ctx.putImageData(patch,x,y)
}

/** Find a nearby non-overlapping texture with a matching border. Work on a small
 * neighbourhood, returning the source centre in percentages for clonePatch. */
export function textureSource(ctx:CanvasRenderingContext2D,x:number,y:number,w:number,h:number):Point|undefined{
  const sw=ctx.canvas.width,sh=ctx.canvas.height
  const left=Math.max(0,x-2*w),top=Math.max(0,y-2*h)
  const width=Math.min(sw,x+3*w)-left,height=Math.min(sh,y+3*h)-top
  const pixels=ctx.getImageData(left,top,width,height).data
  const origin=4*((y-top)*width+x-left)
  const border:number[]=[]
  for(let n=0;n<16;n++){
    const i=Math.round((w-1)*n/15),j=Math.round((h-1)*n/15)
    border.push(origin+4*i,origin+4*((h-1)*width+i),origin+4*j*width,origin+4*(j*width+w-1))
  }
  let best=Infinity, donor:Point|undefined
  for(let v=-16;v<=16;v++)for(let u=-16;u<=16;u++){
    const dx=Math.round(u*w/8),dy=Math.round(v*h/8)
    if(Math.abs(dx)<w&&Math.abs(dy)<h)continue
    if(x+dx<0||x+dx+w>sw||y+dy<0||y+dy+h>sh)continue
    const offset=4*(dy*width+dx)
    let score=5*(Math.abs(u)+Math.abs(v))
    for(const i of border){
      for(let k=0;k<3;k++)score+=Math.abs(pixels[i+k]-pixels[i+k+offset])
      if(score>=best)break
    }
    if(score<best){
      best=score
      donor={x:100*(x+dx+w/2)/sw,y:100*(y+dy+h/2)/sh}
    }
  }
  return best<border.length*3*35?donor:undefined
}
