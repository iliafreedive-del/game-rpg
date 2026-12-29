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

// The pinned Holistic 0.5.1675471629 bundle maps world_landmarks to "za".
function poseWorld(result){
 const points=result.poseWorldLandmarks??result.za
 return points?.length===33?points:null
}
let memory=[]
function forecast(raw,t){
 const estimated=[]
 const points=raw.map((p,i)=>{
  const old=memory[i],dt=t-old?.t
  if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??1)>=.38){
   const rate=dt>0&&dt<=200?1/dt:0
   memory[i]={t,x:p.x,y:p.y,vx:rate?(p.x-old.x)*rate:0,vy:rate?(p.y-old.y)*rate:0}
   return p
  }
  if(!(dt>0&&dt<=200))return null
  const factor=Math.min(dt*.65,60,.045/Math.max(.00001,Math.hypot(old.vx,old.vy)))
  estimated.push(i)
  return {x:clamp(old.x+old.vx*factor,0,1),y:clamp(old.y+old.vy*factor,0,1),estimated:true}
 })
 return {points,estimated}
}
const jointGroups=[[11,13,15],[23,25,27],[11,23,25],[13,11,23],[25,27,31]]
const pairNames=['Локти','Колени','Таз','Плечи','Голеностоп']
function angle3(a,b,c){
 if(!a||!b||!c)return null
 const u=a.map((x,i)=>x-b[i]),v=c.map((x,i)=>x-b[i])
 const size=Math.hypot(...u)*Math.hypot(...v)
 if(!Number.isFinite(size)||size<1e-6)return null
 return Math.acos(clamp(u.reduce((sum,x,i)=>sum+x*v[i],0)/size,-1,1))*180/Math.PI
}
function spatialPose(raw,world,t,prev){
 const xyz=raw.map((p,i)=>{
  const v=world?.[i]
  if(!v||!p||(p.visibility??0)<.55||![v.x,v.y,v.z].every(Number.isFinite))return null
  return [v.x,v.y,v.z]
 })
 const degrees=jointGroups.flatMap(ids=>[0,1].map(s=>angle3(...ids.map(i=>xyz[i+s]))))
 const delta=jointGroups.map((_,j)=>{
  const [a,b]=degrees.slice(j*2,j*2+2)
  return a==null||b==null?null:Math.abs(a-b)
 })
 const dt=t-prev?.t
 const speed=degrees.map((a,i)=>{
  const b=prev?.spatial?.degrees[i]
  return a!=null&&b!=null&&dt>0&&dt<=350?(a-b)*1000/dt:null
 })
 return {xyz,degrees,delta,speed}
}
function displaySpace(frame){
 const panel=$('spacePanel')
 panel.hidden=!frame
 if(!frame)return
 const {xyz,degrees,delta}=frame.spatial
 const pretty=x=>x==null?'—':Math.round(x)+'°'
 $('pairs').textContent=pairNames.map((name,i)=>name+'   '+pretty(degrees[2*i])+' / '+pretty(degrees[2*i+1])+'   Δ '+pretty(delta[i])).join('\n')
 $('quality').textContent='3D · '+xyz.filter(Boolean).length+'/33   ·   Прогноз 2D · '+frame.estimated.length
 const canvas=$('spaceView'),g=canvas.getContext?.('2d')
 if(!g)return
 const yaw=Number($('yaw').value||0)*Math.PI/180
 g.clearRect(0,0,320,250)
 const pts=xyz.map(v=>v&&[160+110*(v[0]*Math.cos(yaw)+v[2]*Math.sin(yaw)),130+110*v[1]])
 g.lineWidth=3;g.lineCap='round'
 for(const chain of links)for(let j=1;j<chain.length;j++){
  const i=chain[j],a=pts[chain[j-1]],b=pts[i]
  if(!a||!b)continue
  g.strokeStyle=i%2?'#62eac3':'#95b9ff';g.beginPath();g.moveTo(...a);g.lineTo(...b);g.stroke()
 }
 for(const v of pts)if(v){g.fillStyle='white';g.beginPath();g.arc(...v,2.4,0,Math.PI*2);g.fill()}
}
function reviewSpace(){
 const frame=$('reviewBar').hidden?historyPose.at(-1):historyPose[Number($('reviewAt').value)]
 if(frame)$('reviewTime').textContent='Кадр модели · '+(frame.t/1000).toFixed(1)+' с'
 displaySpace(frame)
}
$('yaw').oninput=reviewSpace
$('reviewAt').oninput=reviewSpace
function finishReview(){
 if(!historyPose.length)return
 $('reviewAt').value=$('reviewAt').max=String(historyPose.length-1)
 $('reviewBar').hidden=false
 reviewSpace()
}
$('spaceCSV').onclick=()=>{
 if(!historyPose.length)return
 const rows=['time_ms,joint,left_deg,right_deg,delta_deg,left_deg_s,right_deg_s']
 for(const {t,spatial:s} of historyPose){
  ;['elbow','knee','hip','shoulder','ankle'].forEach((name,i)=>{
   const j=i*2
   rows.push([t,name,s.degrees[j],s.degrees[j+1],s.delta[i],s.speed[j],s.speed[j+1]].join(','))
  })
 }
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([rows.join('\n')],{type:'text/csv'}))
 a.download='angles3d.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}

function detectPositions(p,t){
 const ids=[11,12,13,14,15,16,23,24,25,26,27,28]
 const both=fn=>[0,1].every(s=>fn(...ids.filter(i=>i%2===1).map(i=>p[i+s])))
 const ready=both((a,e,w,h,k,f)=>a&&h&&k&&f&&f.y>k.y&&k.y>h.y&&f.y-h.y>.06*H&&a.y<k.y)
 const tests={
  reach:(a,e,w,h,k,f)=>w&&w.y>k.y-.22*(f.y-h.y)&&h.y-a.y>.8*(f.y-h.y),
  high:(a,e,w,h,k,f)=>a.y<h.y&&e&&e.y<a.y-.16*(f.y-h.y)&&(!w||w.y<a.y),
  wide:(a,e,w,h,k,f)=>w&&e&&a.y<h.y&&Math.abs(w.y-a.y)<.22*(f.y-h.y)&&
   Math.abs(w.x-a.x)>.42*(f.y-h.y)&&(w.x-a.x)*(a.x-(p[11].x+p[12].x)/2)>0
 }
 for(const [key,test] of Object.entries(tests)){
  const state=workout.positions[key]
  if(!ready){state.since=null;continue}
  const match=both(test)
  if(match===state.on){state.since=null;continue}
  if(state.since==null||t-state.last>400||t<state.last)state.since=t
  state.last=t
  if(t-state.since<(match?120:320))continue
  state.on=match
  if(match){
   state.count++
   workout.hits.push({kind:key,at_ms:state.since})
  }
  state.since=null
 }
}
function positionText(){
 const {reach,wide,high}=workout.positions
 return 'Кисти у колен · '+reach.count+'   Руки в стороны · '+wide.count+'   Руки вверх · '+high.count
}
let rep={},workout
function resetWorkout(){
 memory=[];displaySpace(null);$('reviewBar').hidden=true
 rep={count:0}
 workout={push:0,squat:0,events:[],hits:[],positions:Object.fromEntries(["reach","wide","high"].map(k=>[k,{count:0,on:false}]))}
 $('workout').hidden=true;$('eventLog').hidden=true
}
function totals(){
 return 'Приседания · '+workout.squat+'   Отжимания · '+workout.push
}
window.resetVision=()=>{sceneVision.reset();resetWorkout()}
window.resetVision()
function sampleRep(angle,t,side,compressed=false){
 if(rep.time===t)return
 if(t<rep.time||t-rep.time>550||side!==rep.side)rep={count:rep.count,side}
 rep.time=t
 const phase=compressed?'down':angle>138?'up':angle<115?'down':'mid'
 if(rep.phase==='up'&&phase!=='up'&&rep.start==null)rep.start=t
 if(rep.start!=null){
  rep.minimum=Math.min(rep.minimum??180,angle)
  if(t-rep.start>10000){rep={count:rep.count,side,time:t};return}
 }
 if(rep.pending!==phase){rep.pending=phase;rep.since=t;return}
 if(t-rep.since<70||phase==='mid')return
 if(phase==='up'){
  if(rep.phase==='down'&&t-rep.downAt>180){
   rep.count++
   if(side==='push'||side==='squat'){
    workout[side]++
    $('eventLog').hidden=false
    workout.events.push({kind:side,start_ms:rep.start,down_confirmed_ms:rep.downAt,end_ms:t,min_angle:Math.round(rep.minimum),duration_ms:t-rep.start})
   }
  }
  rep.minimum=rep.start=null
  rep.phase='up'
 }else if(rep.phase==='up'){rep.phase='down';rep.downAt=t}
}
const links=[[0,1,2,3,7],[0,4,5,6,8],[9,10],[11,12,24,23,11],[11,13,15,17,19,15,21],[12,14,16,18,20,16,22],[23,25,27,29,31,27],[24,26,28,30,32,28]]
let historyPose=[],lastSample
function joint(p,i){
 const [a,b,c]=[i,i+2,i+4].map(k=>p[k])
 if(!a||!b||!c)return null
 const len=d(a,b)*d(b,c)
 if(len<.0003*W*H)return null
 return Math.acos(clamp(((a.x-b.x)*(c.x-b.x)+(a.y-b.y)*(c.y-b.y))/len,-1,1))*180/Math.PI
}
function analyzePose(raw,t,kind){
 const p=raw.map(v=>v&&(v.visibility??1)>=.38?xy(v):null)
 const angles=[11,12,23,24].map(i=>joint(p,i))
 if(kind==='body')return angles
 // Front view foreshortens thighs. Require both legs and a standing baseline.
 let compressed=false
 if([11,12,23,24,25,26,27,28].every(i=>p[i])){
  const gap=(i,j)=>(p[i].y+p[i+1].y-p[j].y-p[j+1].y)/2
  const torso=gap(23,11),ratio=gap(27,23)/torso
  if(t-workout.standingAt>4500)delete workout.baseline
  if(torso>.065*H&&gap(25,23)>0&&gap(27,25)>0&&Math.abs(p[11].x-p[12].x)>.40*torso){
   if(ratio>1.3&&ratio<2.1&&angles.slice(2).every(a=>a>138)){
    workout.baseline=workout.baseline ? .9*workout.baseline+.1*ratio:ratio
    workout.standingAt=t
   }
   compressed=ratio<.75*workout.baseline&&gap(25,23)<.72*torso
  }
 }
 if(kind==='auto'){
  detectPositions(p,t)
  const votes=[]
  for(let i=0;i<2;i++){
   const a=p[11+i],h=p[23+i],e=p[13+i],w=p[15+i],f=p[27+i]
   if(!a||!h)continue
   const arm=e&&w?d(a,e)+d(e,w):0
   const gap=h.y-a.y
   if(!(workout.baseline&&p[25+i]&&f&&gap>.065*H&&f.y>h.y+.05*H)&&arm>0&&gap<.72*arm&&gap>-.75*arm&&w.y>h.y+.10*arm&&(!f||f.y<w.y+.45*arm))votes.push('push')
   else if(f&&gap>.45*d(a,h)&&f.y>h.y&&(workout.baseline&&gap>.065*H||compressed||!w||w.y<f.y-.2*d(a,h)))votes.push('squat')
  }
  if(!votes.length||votes[0]!==votes.at(-1))return angles
  kind=votes[0]
 }
 const push=kind==='push',scores=[]
 for(let s=0;s<2;s++){
  const a=p[11+s],w=p[15+s],h=p[23+s],k=p[25+s],f=p[27+s]
  const angle=angles[s+(push?0:2)]
  if(!a||!h||angle==null)continue
  if(push){
   const arm=d(a,p[13+s])+d(p[13+s],w)
   if(w.y<=a.y+.12*arm||h.y-a.y>.78*arm||h.y<a.y-.75*arm)continue
   if(k&&k.y>w.y+.3*arm)continue
  }else if(!f||f.y<=h.y||a.y>=h.y||f.y<=k.y)continue
  scores.push(angle)
 }
 if(scores.length){
  const lo=Math.min(...scores),hi=Math.max(...scores)
  sampleRep(lo<115?lo:hi,t,kind,!push&&compressed)
 }
 return angles
}
function drawSport(r){
 const track=stableTracks.poseLandmarks,t=track?.at,p=r.poseLandmarks,info=$('sportInfo')
 const valid=p&&Number.isFinite(t)&&(window.clipActive||performance.now()-t<350)
 let label=mode==='auto'?totals():mode==='body'?'Всё тело':'Повторов · '+rep.count
 ctx.save()
 if(valid){
  if(lastSample!==t){
   lastSample=t
   const raw=track.raw||p,angles=analyzePose(raw,t,mode)
   const spatial=spatialPose(raw,track.world,t,historyPose.at(-1))
   const {points:overlay,estimated}=forecast(raw,t)
   track.overlay=overlay
   historyPose.push({t,mode,positions:workout.hits.filter(e=>e.at_ms<=t&&e.confirmed==null).map(e=>{e.confirmed=t;return {...e}}),spatial,estimated,push:workout.push,squat:workout.squat,count:rep.count,angles,points:raw.map(v=>[v.x,v.y,v.z??null,v.visibility??null])})
   displaySpace(historyPose.at(-1))
   if(historyPose.length>1500)historyPose.shift()
  }
  const view=(track.overlay||p).map((v,i)=>v?.estimated?v:v?p[i]:null)
  const visible=i=>!!view[i]
  ctx.lineWidth=Math.max(2,W/250);ctx.strokeStyle='#52ffcf'
  for(const chain of links)for(let j=1;j<chain.length;j++){
   const i=chain[j-1],k=chain[j];if(!visible(i)||!visible(k))continue
   const a=pt(view,i),b=pt(view,k);ctx.strokeStyle=view[i].estimated||view[k].estimated?'#aab5c5':'#52ffcf';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke()
  }
  view.forEach((v,i)=>{
   if(!visible(i))return
   const a=xy(v);ctx.fillStyle=v.estimated?'#aab5c5':v.visibility<.65?'#ffc24b':'#61ddff'
   ctx.beginPath();ctx.arc(a.x,a.y,i<11?2:4,0,Math.PI*2);ctx.fill()
  })
  const angles=historyPose.at(-1)?.angles||[]
  ctx.font='bold 14px sans-serif'
  angles.forEach((n,j)=>{
   const i=[13,14,25,26][j];if(n==null||!visible(i))return
   const a=pt(p,i),x=clamp(a.x+(j%2?7:-47),0,W-42),y=clamp(a.y,20,H-4)
   ctx.fillStyle='#06121dcc';ctx.fillRect(x,y-15,42,19);ctx.fillStyle='white';ctx.fillText(Math.round(n)+'°',x+2,y)
  })
  label=mode==='body'?'Точки · '+view.filter(v=>v&&!v.estimated).length+'/33':'Повторов · '+rep.count
  if(mode==='auto'){
   label=totals()
  }else if(mode!=='body')label+=t-rep.time>350||!rep.time?' · Нужна поза':rep.phase==='down'?' · Вверх':rep.phase==='up'?' · Вниз':' · Старт'
 }else {displaySpace(null);if(mode!=='auto')label+=' · Поиск позы'}
 if(['auto','squat','push'].includes(mode)){
  const event=workout.events.at(-1)
  const active=valid&&t-rep.time<350
  const hint=active?(rep.side==='push'?'Упор на руках':'На ногах'):'Поиск позы'
  $('workout').hidden=false
  $('workout').textContent=(mode==='auto'?positionText()+' · ':'')+hint+' · '+totals()+(event?' · Последний повтор '+(event.duration_ms/1000).toFixed(1)+' с · минимум '+event.min_angle+'°':'')
 }
 ctx.fillStyle='#06121de0';ctx.fillRect(10,10,Math.min(W-20,330),36);ctx.fillStyle='white';ctx.font='bold 17px sans-serif'
 ctx.fillText(label,18,34,W-36);ctx.restore();info.textContent=label
}
$('zeroRep').onclick=()=>{resetWorkout();historyPose=[];lastSample=null}
$('eventLog').onclick=()=>{
 if(!workout.events.length)return
 const fields=['kind','start_ms','down_confirmed_ms','end_ms','min_angle','duration_ms']
 const data=[fields.join(','),...workout.events.map(e=>fields.map(k=>e[k]).join(','))].join('\n')
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([data],{type:'text/csv'}))
 a.download='workout.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
function exportPose(csv){
 if(!historyPose.length){$('status').textContent='Сначала включи режим тела или упражнения';return}
 const data=csv?['time_ms,mode,count,push,squat,point,x,y,z,visibility,left_elbow,right_elbow,left_knee,right_knee,world_x,world_y,world_z,predicted_overlay',...historyPose.flatMap(f=>f.points.map((p,i)=>[f.t,f.mode,f.count,f.push,f.squat,i,...p,...f.angles,...(f.spatial.xyz[i]||[null,null,null]),Number(f.estimated.includes(i))].join(',')))].join('\n'):JSON.stringify(historyPose)
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type:csv?'text/csv':'application/json'}));a.download='pose.'+(csv?'csv':'json');a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
}
$('poseCSV').onclick=()=>exportPose(true)
$('poseJSON').onclick=()=>exportPose(false)

window.clearPoseLog=()=>{historyPose=[];lastSample=null;memory=[]}
let clipURL,clipMirror
window.endClip=()=>{
 if(!clipURL)return
 video.pause();video.removeAttribute('src');video.load();video.autoplay=true
 URL.revokeObjectURL(clipURL);clipURL=null;window.clipActive=false
 $('mirror').checked=clipMirror;$('clipInfo').textContent=''
}
function mediaEvent(event,token){
 return new Promise((ok,bad)=>{
  const finish=()=>{
   clearTimeout(timer);video.removeEventListener(event,done);video.removeEventListener('error',fail)
  }
  function done(){finish();token===session?ok():bad(Error('Отменено'))}
  function fail(){finish();bad(Error('Не удалось прочитать видео. Попробуй MP4 с кодеком H.264 в Safari.'))}
  const timer=setTimeout(()=>{finish();bad(Error(event==='seeked'?'Не удалось перейти к следующему кадру. Попробуй короткий MP4.':'Первый кадр не открылся. Открой сайт в Safari и выбери видео из памяти телефона.'))},15000)
  video.addEventListener(event,done);video.addEventListener('error',fail)
 })
}
$('clip').onchange=()=>{
 $('clipProgress').hidden=true
 $('clipInfo').textContent=$('clip').files?.length?'Файл выбран. Нажми «Разобрать видео» для запуска.':''
}
$('analyzeClip').onclick=async()=>{
 const file=$('clip').files?.[0],info=$('clipInfo')
 if(!file){info.textContent='Выбери файл с видео';return}
 const button=$('analyzeClip'),bar=$('clipProgress')
 if(button.disabled)return
 button.disabled=true;$('clip').disabled=true
 button.textContent='Открываю видео…'
 info.textContent='Читаю первый кадр…'
 bar.hidden=false;bar.removeAttribute('value')
 let token
 try{
 await stop()
 token=session
 info.textContent='Читаю первый кадр…'
 if(!['body','squat','push','auto'].includes(mode))setMode('auto')
 window.clearPoseLog();window.clipActive=true
 token=++session
 clipMirror=$('mirror').checked;$('mirror').checked=false
  clipURL=URL.createObjectURL(file)
  video.autoplay=false;video.preload='auto';video.muted=true;video.playsInline=true
  const loaded=mediaEvent('loadeddata',token);video.classList.add('live')
  video.src=clipURL
  video.load()
  // Encourage mobile decoders to deliver a first frame even with restricted preload.
  video.play()?.catch(()=>{})
  await loaded
  if(token!==session)return
  video.pause()
  if(!Number.isFinite(video.duration)||!video.videoWidth)throw Error('Нужен файл с известной длительностью')
  running=true;demo=false;started=performance.now();ui(true);$('flip').disabled=true
  video.classList.add('live');$('camera').textContent='Закрыть видео'
  $('status').textContent=info.textContent='Загрузка модели позы…'
  button.textContent='Загружаю модель…'
  let base=cdns[0]
  try{await loadHolistic(base)}catch(err){
   if(token!==session)return
   info.textContent='Пробую запасной сервер…'
   base=cdns[1];await loadHolistic(base)
  }
  if(token!==session)return
  const active=model=new window.Holistic({locateFile:f=>base+f})
  active.setOptions({modelComplexity:1,smoothLandmarks:true,minDetectionConfidence:.42,minTrackingConfidence:.4})
  let frame,world,detected=0
  button.textContent="Анализирую первый кадр…"
  active.onResults(r=>{frame=r.poseLandmarks;world=poseWorld(r)})
  for(let i=0;i<video.duration*10&&token===session;i++){
   if(i){const sought=mediaEvent('seeked',token);video.currentTime=i/10;await sought}
   frame=null
   await timeout(active.send({image:video}),30000,'Модель не ответила')
   if(token!==session)return
   if(frame?.length)detected++
   if(frame?.length)stableTracks.poseLandmarks={points:frame,raw:frame,world,at:i*100}
   else delete stableTracks.poseLandmarks
   draw({poseLandmarks:frame})
   bar.value=Math.min(99,Math.floor(10*(i+1)/video.duration))
   button.textContent='Разбор · '+bar.value+'%'
   info.textContent=$('status').textContent='Кадр '+(i+1)+' из '+Math.ceil(video.duration*10)+' · с позой '+detected
  }
  if(token===session){
   closeModel();finishReview();bar.value=100
   if(!detected){
    info.textContent=$('status').textContent='Видео обработано. Человек не найден. Попробуй ролик, где тело видно целиком.'
    return
   }
   $('status').textContent=info.textContent='Готово · '+(mode==='auto'?totals()+' · '+positionText():mode==='body'?historyPose.length+' измерений':'повторов '+rep.count)
  }
 }catch(e){
  if(token==null||token===session){
   try{await stop()}catch{}
   bar.hidden=true
   info.textContent='Разбор остановлен. '+(e?.message||'Обнови страницу в Safari и попробуй снова.')
  }
 }finally{
  button.disabled=false;$('clip').disabled=false
  button.textContent='Разобрать видео'
  if(!window.clipActive)bar.hidden=true
 }

}
