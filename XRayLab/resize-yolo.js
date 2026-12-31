// Specialize the verified YOLO11n-seg export. No trained weights are changed.
// Input shape, attention reshapes, DFL and anchor grids must change together.
function resizeYolo(bytes,width,height=width){
 const long=Math.max(width,height),short=Math.min(width,height)
 if(!({320:[192,256,320],512:[320,384,512],640:[384,480]})[long]?.includes(short))throw Error('Unsupported input size')
 const join=chunks=>{
  const out=new Uint8Array(chunks.reduce((n,a)=>n+a.length,0))
  let p=0
  for(const a of chunks){out.set(a,p);p+=a.length}
  return out
 }
 function integer(n){
  const out=[]
  while(n>=128){out.push((n&127)|128);n>>>=7}
  out.push(n);return out
 }
 function field(id,data){return join([integer(id*8+2),integer(data.length),data])}
 // Only walk the top-level protobuf envelopes. Keep other fields byte-for-byte.
 function rewrite(buf,visit){
  let p=0
  function read(){
   let n=0
   for(let shift=0;shift<=28&&p<buf.length;shift+=7){
    const v=buf[p++];n+=(v&127)*2**shift
    if(v<128)return n
   }
   throw Error('Invalid protobuf integer')
  }
  const parts=[]
  while(p<buf.length){
   const start=p,tag=read(),id=tag>>>3,wire=tag&7
   let replacement
   if(wire===2){
    const len=read(),end=p+len
    if(end>buf.length)throw Error('Invalid protobuf size')
    replacement=visit(id,buf.subarray(p,end));p=end
   }else if(wire===0)read()
   else if(wire===1)p+=8
   else if(wire===5)p+=4
   else throw Error('Unexpected wire type')
   if(replacement!==null)parts.push(replacement===undefined?buf.subarray(start,p):field(id,replacement))
  }
  return join(parts)
 }
 const rows=height/32,cols=width/32,n=21*rows*cols
 const grid=new Float32Array(2*n),stride=new Float32Array(n)
 let pos=0
 for(const step of [8,16,32])for(let y=0;y<height/step;y++)for(let x=0;x<width/step;x++){
  grid[pos]=x+.5;grid[n+pos]=y+.5;stride[pos++]=step
 }
 const shapes=new Map([
  ['/model.10/m/m.0/attn/Constant_output_0',[1,2,128,rows*cols]],
  ['/model.10/m/m.0/attn/Constant_3_output_0',[1,128,rows,cols]],
  ['/model.23/dfl/Constant_output_0',[1,4,16,n]],
  ['/model.23/dfl/Constant_1_output_0',[1,4,n]]
 ])
 const grids=new Map([[15,grid],[16,grid],[18,stride]].map(([i,v])=>['/model.23/Constant_'+i+'_output_0',v]))
 const io=new Map([['images',[1,3,height,width]],['output0',[1,116,n]],['output1',[1,32,height/4,width/4]]])
 const decoder=new TextDecoder()
 function nameOf(buf,fieldId){
  let name
  rewrite(buf,(id,value)=>{if(id===fieldId)name=decoder.decode(value)})
  return name
 }
 function graph(id,buf){
  if(id===13)return null // cached intermediate shapes
  if(id===11||id===12){
   const name=nameOf(buf,1),dims=io.get(name)
   if(!dims)throw Error('Unknown YOLO input/output')
   io.delete(name)
   const shape=join(dims.map(d=>field(1,[8,...integer(d)])))
   return rewrite(buf,k=>k===2?field(1,join([[8,1],field(2,shape)])):undefined)
  }
  if(id!==5||buf.length>70000)return
  const name=nameOf(buf,8)
  if(shapes.has(name)){
   const raw=new Uint8Array(new BigInt64Array(shapes.get(name).map(BigInt)).buffer)
   shapes.delete(name)
   return rewrite(buf,k=>k===9?raw:undefined)
  }
  if(grids.has(name)){
   const raw=new Uint8Array(grids.get(name).buffer)
   grids.delete(name)
   // TensorProto.dims is an unpacked repeated int64 in this export.
   const dims=name.endsWith('_18_output_0')?[1,n]:[1,2,n]
   return join([...dims.map(d=>[8,...integer(d)]),[16,1],field(8,new TextEncoder().encode(name)),field(9,raw)])
  }
 }
 const result=rewrite(bytes,idGraph)
 function idGraph(id,value){if(id===7)return rewrite(value,graph)}
 if(shapes.size||grids.size||io.size)throw Error('Unexpected YOLO layout')
 return result
}
if(typeof module!=='undefined')module.exports=resizeYolo
