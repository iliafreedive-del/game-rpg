'use strict';
const sceneVision=(()=>{
 const cdn='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/'
 const url='https://huggingface.co/mantaur/yolo11n-seg/resolve/main/yolo11n-seg.onnx'
 const labels='Человек Велосипед Авто Мотоцикл Самолёт Автобус Поезд Грузовик Лодка Светофор Гидрант Стоп Паркомат Скамья Птица Кот Собака Лошадь Овца Корова Слон Медведь Зебра Жираф Рюкзак Зонт Сумка Галстук Чемодан Фрисби Лыжи Сноуборд Мяч Змей Бита Перчатка Скейт Сёрф Ракетка Бутылка Бокал Чашка Вилка Нож Ложка Миска Банан Яблоко Сэндвич Апельсин Брокколи Морковь Хот-дог Пицца Пончик Торт Стул Диван Растение Кровать Стол Унитаз Телевизор Ноутбук Мышь Пульт Клавиатура Телефон Микроволновка Духовка Тостер Раковина Холодильник Книга Часы Ваза Ножницы Медведь-игрушка Фен Щётка'.split(' ')
 let model,busy=false,last=-Infinity,tracks=[],serial=0,epoch=0,layer,stamp,failed=false
 function reset(){epoch++;tracks=[];serial=0;last=-Infinity;layer=null;failed=false}
 async function init(){
  if(!window.ort)await new Promise((ok,bad)=>{
   const s=document.createElement('script');s.src=cdn+'ort.wasm.min.js';s.onload=ok;s.onerror=bad;document.head.appendChild(s)
  })
  ort.env.wasm.numThreads=1;ort.env.wasm.wasmPaths=cdn
  const response=await fetch(url)
  if(!response.ok)throw Error('weights')
  const bytes=await response.arrayBuffer()
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
  if(digest!=='2a35e71f92bd9a5005b70581f841a3db84807bd0c9e6e8c66304483ba3a6cf5f')throw Error('version')
  return ort.InferenceSession.create(new Uint8Array(bytes),{executionProviders:['wasm']})
 }
 function iou(a,b){
  const area=Math.max(0,Math.min(a.r,b.r)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.b,b.b)-Math.max(a.y,b.y))
  return area/((a.r-a.x)*(a.b-a.y)+(b.r-b.x)*(b.b-b.y)-area)
 }
 function decode(data){
  const candidates=[],found=[]
  for(let i=0;i<8400;i++){
   let score=.36,k=-1
   for(let j=0;j<80;j++){const v=data[(4+j)*8400+i];if(v>score){score=v;k=j}}
   if(k<0)continue
   const x=data[i],y=data[i+8400],w=data[i+16800]/2,h=data[i+25200]/2
   if(w>0&&h>0)candidates.push({i,k,score,x:x-w,y:y-h,r:x+w,b:y+h})
  }
  for(const a of candidates.sort((a,b)=>b.score-a.score)){
   if(found.some(b=>a.k===b.k&&iou(a,b)>.48))continue
   found.push(a);if(found.length===30)break
  }
  const pool=tracks.slice()
  for(const a of found){
   let best=.23,index=-1
   pool.forEach((b,j)=>{if(a.k===b.k&&iou(a,b)>best){best=iou(a,b);index=j}})
   a.id=index<0?++serial:pool.splice(index,1)[0].id
  }
  tracks=found
  return found
 }
 function surface(size){const c=document.createElement('canvas');c.width=c.height=size;return c}
 async function infer(source,w,h){
  const input=surface(640),c=input.getContext('2d'),scale=640/Math.max(w,h),sw=w*scale,sh=h*scale
  const dx=(640-sw)/2,dy=(640-sh)/2
  c.fillStyle='#727272';c.fillRect(0,0,640,640);c.drawImage(source,dx,dy,sw,sh)
  const rgba=c.getImageData(0,0,640,640).data,n=640*640,t=new Float32Array(3*n)
  for(let i=0;i<n;i++)for(let j=0;j<3;j++)t[j*n+i]=rgba[i*4+j]/255
  const out=await model.run({images:new ort.Tensor('float32',t,[1,3,640,640])})
  const data=out.output0.data,proto=out.output1.data
  return ()=> {
   const items=decode(data),mask=surface(160),g=mask.getContext('2d'),img=g.createImageData(160,160)
   for(const a of items){
    const color=[0,2,4].map(p=>Math.round(140+110*Math.cos(a.id*2.4+p)))
    const coeff=Array.from({length:32},(_,j)=>data[(84+j)*8400+a.i])
    for(let y=Math.max(0,Math.floor(a.y/4));y<Math.min(160,a.b/4);y++)
     for(let x=Math.max(0,Math.floor(a.x/4));x<Math.min(160,a.r/4);x++){
      const i=y*160+x;let logit=0
      for(let j=0;j<32;j++)logit+=coeff[j]*proto[j*25600+i]
      if(logit>0){img.data.set(color,4*i);img.data[4*i+3]=133}
     }
    a.color='rgb('+color.join(',')+')'
   }
   g.putImageData(img,0,0)
   return {items,mask,dx,dy,sw,sh}
  }
 }
 async function run(now){
  const id=epoch;busy=true;last=now
  try{
   if(!model){$('sceneInfo').textContent='Загрузка модели и движка…';model=await init()}
   if(id!==epoch)return
   const result=await infer(video,W,H)
   if(id!==epoch)return
   layer=result();stamp=performance.now()
   $('sceneInfo').textContent='В кадре · '+layer.items.length+'   /   '+Math.round(stamp-last)+' мс'
  }catch(e){if(id===epoch){failed=true;$('sceneInfo').textContent='Ошибка модели. Проверь интернет и выбери режим ещё раз.';console.warn(e)}}
  finally{busy=false}
 }
 function draw(){
  if(demo){$('sceneInfo').textContent='Включи камеру для поиска объектов';return}
  if(!busy&&!failed&&performance.now()-last>160&&video.readyState>=2)run(performance.now())
  if(!layer||performance.now()-stamp>1200)return
  const {items,mask,dx,dy,sw,sh}=layer,m=$('mirror').checked
  ctx.save();if(m){ctx.translate(W,0);ctx.scale(-1,1)}
  ctx.drawImage(mask,dx/4,dy/4,sw/4,sh/4,0,0,W,H);ctx.restore()
  ctx.save();ctx.font='bold 15px sans-serif';ctx.lineWidth=2
  const placed=[]
  for(const a of items){
   const x=(m?1-(a.r-dx)/sw:(a.x-dx)/sw)*W,y=(a.y-dy)*H/sh
   ctx.strokeStyle=a.color;ctx.strokeRect(x,y,(a.r-a.x)*W/sw,(a.b-a.y)*H/sh)
   const title=labels[a.k]+' #'+a.id+' '+Math.round(a.score*100)+'%',width=ctx.measureText(title).width+10
   const tx=Math.max(0,Math.min(W-width,x));let ty=Math.max(20,y)
   const overlaps=()=>placed.some(([l,r,b])=>tx<r&&tx+width>l&&Math.abs(ty-b)<22)
   while(ty>=43&&overlaps())ty-=23
   while(ty<H&&overlaps())ty+=23
   if(ty>=H)continue
   placed.push([tx,tx+width,ty])
   ctx.fillStyle='#06121de0';ctx.fillRect(tx,ty-20,width,21);ctx.fillStyle='white';ctx.fillText(title,tx+5,ty-4)
  }
  ctx.restore()
 }
 return {draw,reset,decode}
})()

let rep={}
window.resetVision=()=>{sceneVision.reset();rep={count:0}}
window.resetVision()
function sampleRep(angle,t,side){
 if(rep.time===t)return
 if(t-rep.time>550||side!==rep.side)rep={count:rep.count,side}
 rep.time=t
 const phase=angle>155?'up':angle<105?'down':'mid'
 if(rep.pending!==phase){rep.pending=phase;rep.since=t;return}
 if(t-rep.since<70||phase==='mid')return
 if(phase==='up'){
  if(rep.phase==='down'&&t-rep.downAt>180)rep.count++
  rep.phase='up'
 }else if(rep.phase==='up'){rep.phase='down';rep.downAt=t}
}
function drawSport(r){
 const p=r.poseLandmarks,t=stableTracks.poseLandmarks?.at,info=$('sportInfo'),push=mode==='push'
 const missing=()=>{info.textContent='Повторов · '+rep.count+' — покажи тело целиком сбоку'}
 if(!p||!Number.isFinite(t)||performance.now()-t>350)return missing()
 const indices=push?[11,13,15,23,27]:[23,25,27,11]
 const quality=s=>Math.min(...indices.map(i=>p[i+s]?.visibility??0))
 const side=quality(rep.side??0)>.6?(rep.side??0):Number(quality(1)>quality(0))
 if(quality(side)<.55)return missing()
 const [a,b,c,other,end]=indices.map(i=>pt(p,i+side))
 const shoulder=push?a:other,ankle=push?end:c
 if(push?Math.abs(ankle.x-shoulder.x)<1.2*Math.abs(ankle.y-shoulder.y):ankle.y<=shoulder.y)return missing()
 const len=d(a,b)*d(b,c)
 if(len<.001*W*H)return missing()
 const angle=Math.acos(clamp(((a.x-b.x)*(c.x-b.x)+(a.y-b.y)*(c.y-b.y))/len,-1,1))*180/Math.PI
 sampleRep(angle,t,side)
 ctx.save();ctx.strokeStyle='#59ffcc';ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.stroke()
 ctx.fillStyle='#06121de0';ctx.fillRect(10,10,205,36);ctx.fillStyle='white';ctx.font='bold 17px sans-serif'
 const label='Повторов · '+rep.count+'   '+Math.round(angle)+'°'
 ctx.fillText(label,18,34);ctx.restore()
 info.textContent=label+' · '+(rep.phase==='down'?'Поднимись':rep.phase==='up'?'Опустись':'Начни с верхней позиции')
}
