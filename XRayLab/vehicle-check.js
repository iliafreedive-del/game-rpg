// Fixed 32x32 crop. Shared by the browser and the offline trainer.
function carFeatures(p){
 const f=new Float64Array(8*16)
 for(let y=1;y<31;y++)for(let x=1;x<31;x++){
  const i=y*32+x,u=p[i+1]-p[i-1],v=p[i+32]-p[i-32]
  const angle=(Math.atan2(v,u)*8/Math.PI+8)%8,j=Math.floor(angle),q=angle-j
  const k=8*((y>>3)*4+(x>>3)),m=Math.sqrt(u*u+v*v)
  f[k+j]+=m*(1-q);f[k+((j+1)%8)]+=m*q
 }
 for(let k=0;k<128;k+=8){
  let n=1600
  for(let i=k;i<k+8;i++)n+=f[i]*f[i]
  for(let i=k;i<k+8;i++)f[i]/=Math.sqrt(n)
 }
 return f
}
if(typeof module!=='undefined')module.exports=carFeatures

function vehicleMargin(p){
 const f=carFeatures(p)
 let score=carWeights[0]
 for(let i=0;i<f.length;i++)score+=f[i]*carWeights[i+1]
 return score
}

function checkVehicle(a,rgba,w,h,dx,dy){
 const width=a.r-a.x,height=a.b-a.y
 if(width<16||height<16||width/height>2.6||height/width>1.5||
    a.x<dx||a.y<dy||a.r>w-dx||a.b>h-dy)return false
 const p=new Uint8Array(1024)
 for(let y=0;y<32;y++)for(let x=0;x<32;x++){
  let sum=0
  for(const yy of [.25,.75])for(const xx of [.25,.75]){
   const i=4*(Math.floor(a.y+(y+yy)*height/32)*w+Math.floor(a.x+(x+xx)*width/32))
   sum+=Math.round(.299*rgba[i]+.587*rgba[i+1]+.114*rgba[i+2])
  }
  p[y*32+x]=Math.round(sum/4)
 }
 return vehicleMargin(p)>=3
}
