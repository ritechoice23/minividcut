import { projection, type Point } from './edit-vision.ts'

function renderer(){
  const canvas=document.createElement('canvas')
  const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true})
  if(!gl)return
  const program=gl.createProgram()!
  function compile(kind:number,code:string){
    const shader=gl!.createShader(kind)!
    gl!.shaderSource(shader,'#version 300 es\n'+code)
    gl!.compileShader(shader)
    gl!.attachShader(program,shader)
    gl!.deleteShader(shader)
  }
  compile(gl.VERTEX_SHADER,`uniform mat3 H; out vec2 uv;
    void main(){
      uv=vec2(float(gl_VertexID%2),float(gl_VertexID/2));
      vec3 p=H*vec3(uv,1.);
      gl_Position=vec4(2.*p.x-p.z,p.z-2.*p.y,0.,p.z);
    }`)
  compile(gl.FRAGMENT_SHADER,`precision highp float; in vec2 uv; uniform sampler2D image; out vec4 color;
    void main(){color=texture(image,uv);}`)
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))return
  gl.useProgram(program)
  const matrix=gl.getUniformLocation(program,'H')
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,1)
  return (source:HTMLCanvasElement,points:Point[])=>{
    if(canvas.width!==source.width||canvas.height!==source.height){canvas.width=source.width;canvas.height=source.height}
    gl.viewport(0,0,canvas.width,canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.uniformMatrix3fv(matrix,false,projection(points))
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source)
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4)
    if(gl.isContextLost())throw Error('The graphics card stopped responding.')
    return canvas
  }
}
let project:ReturnType<typeof renderer>
export function surfacePicture(source:HTMLCanvasElement,points:Point[]){
  project??=renderer()
  if(!project)throw Error('Four-corner pinning needs WebGL 2.')
  try{return project(source,points)}
  catch{
    // A graphics card that was reset needs a new renderer. A second failure is a real one.
    project=renderer()
    if(!project)throw Error('The graphics card stopped responding.')
    return project(source,points)
  }
}
