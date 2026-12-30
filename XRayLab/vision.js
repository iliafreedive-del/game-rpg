'use strict';
const traffic=(()=>{
 const types={2:'Авто',3:'Мотоцикл',5:'Автобус',7:'Грузовик'}
 let states=new Map(),events=[],generation=0,worker,reading=false,err=false
 function normalize(text){
  const s=text.toUpperCase().replace(/[^A-Z0-9]/g,'')
  const m=s.match(/^([ABEKMHOPCTYX])([0-9O]{3})([ABEKMHOPCTYX]{2})([0-9O]{2,3})(?:RUS)?$/)
  if(!m)return ''
  return (m[1]+m[2].replaceAll('O','0')+m[3]+m[4].replaceAll('O','0')).replace(/[A-Z]/g,c=>'АВЕКМНОРСТУХ'['ABEKMHOPCTYX'.indexOf(c)])
 }
 function summary(){
  const down=events.filter(e=>e.direction==='Вниз').length
  return 'Проездов '+events.length+' · вниз '+down+' · вверх '+(events.length-down)
 }
 function show(){
  $('gateCount').textContent=summary()
  $('gateList').textContent=events.slice(-8).reverse().map(e=>[e.time,e.direction,e.type,e.plate||'не прочитан'].join(' · ')).join('\n')
  $('gateCSV').disabled=!events.length
 }
 function reset(){generation++;states.clear();events=[];err=false;show();$('gateStatus').textContent=''}
 function observe(a,y,t,time){
  let s=states.get(a.id)
  if(!s||t-s.t>2){s={votes:new Map(),plate:'',rows:[]};states.set(a.id,s)}
  s.t=t
  const offset=y-(Number($('gateLine').value)||50)/100
  const side=Math.abs(offset)<.025?0:Math.sign(offset)
  if(side&&s.side&&side!==s.side){
   const row={time,direction:side>0?'Вниз':'Вверх',type:types[a.k],id:a.id,plate:s.plate}
   events.push(row);s.rows.push(row);show()
  }
  if(side)s.side=side
  return s
 }
 function vote(s,value){
  if(!value)return
  const count=(s.votes.get(value)||0)+1;s.votes.set(value,count)
  const best=[...s.votes].sort((a,b)=>b[1]-a[1])
  s.plate=best[0][1]>=2&&best[0][1]>(best[1]?.[1]||0)?best[0][0]:''
  for(const row of s.rows)row.plate=s.plate
  show()
 }
 async function init(){
  if(!window.Tesseract)await new Promise((ok,bad)=>{
   const script=document.createElement('script')
   script.src='https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
   script.onload=ok;script.onerror=bad;document.head.appendChild(script)
  })
  const w=await Tesseract.createWorker('eng',1)
  await w.setParameters({tessedit_char_whitelist:'ABEKMHOPCTYX0123456789',tessedit_pageseg_mode:'11'})
  return w
 }
 // Locate a bright, elongated plate before single-line recognition.
 function cropPlate(c){
  const g=c.getContext('2d'),w=c.width,h=c.height,data=g.getImageData(0,0,w,h).data
  let best=0,box
  for(let y=0;y<h;y+=2){
   let start=-1
   for(let x=0;x<=w;x++){
    if(x<w&&data[(y*w+x)*4+1]>175){if(start<0)start=x;continue}
    const len=x-start
    if(start>=0&&len>best&&len>w*.14&&len<w*.9){
     best=len;box=[start,y]
    }
    start=-1
   }
  }
  if(!box)return c
  const [x,y]=box
  let top=y,bottom=y
  const bright=j=>{
   let count=0
   for(let i=x;i<x+best;i+=3)if(data[(j*w+i)*4+1]>145)count++
   return count>best*.13
  }
  while(top>0&&bright(top-1))top--
  while(bottom<h-1&&bright(bottom+1))bottom++
  if(best/(bottom-top)<2.6||best/(bottom-top)>7)return c
  const out=document.createElement('canvas')
  out.width=best+24;out.height=bottom-top+24
  const ctx=out.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,out.width,out.height)
  ctx.drawImage(c,x,top,best,bottom-top,12,12,best,bottom-top)
  return out
 }
 async function read(c,s,gen){
  reading=true
  try{
   $('gateStatus').textContent='Читаю номера…'
   worker??=timeout(init(),30000,'OCR')
   const w=await worker
   const input=cropPlate(c)
   await w.setParameters({tessedit_pageseg_mode:input===c?'11':'7'})
   const {data}=await timeout(w.recognize(input),12000,'OCR')
   if(gen!==generation)return
   const plate=data.text.split('\n').map(normalize).find(Boolean)
   vote(s,plate)
   $('gateStatus').textContent=s.plate?'Номер · '+s.plate:plate?'Проверяю второй кадр…':'Нет уверенного чтения'
  }catch(error){console.warn(error)
   worker=null
   if(gen===generation){err=true;$('gateStatus').textContent='Чтение номеров недоступно. Подсчёт продолжается.'}
  }finally{reading=false}
 }
 function update(layer,source,t,file){
  const {items,dx,dy,sw,sh}=layer

  for(const [id,s] of states)if(t-s.t>2)states.delete(id)
  const cars=[]
  $("gateNow").textContent="Транспорт в кадре · "+items.filter(a=>types[a.k]).length
  for(const a of items){
   if(!types[a.k])continue
   const y=((a.y+a.b)/2-dy)/sh
   const s=observe(a,y,t,file?t.toFixed(2)+' с':new Date().toLocaleString('ru-RU'))
   const width=(a.r-a.x)/sw*source.width,height=(a.b-a.y)/sh*source.height
   if(width>=140&&height>=60&&!s.plate&&t-(s.last??-10)>.22)cars.push({a,s,width,height})
  }
  if(!cars.length||reading||err||!$('readPlate').checked)return
  const {a,s,width,height}=cars.sort((a,b)=>(a.s.last??-10)-(b.s.last??-10))[0]
  s.last=t
  const c=document.createElement('canvas')
  c.width=Math.min(1200,Math.round(width*2));c.height=Math.min(1200,Math.round(c.width*height*.62/width))
  const g=c.getContext('2d');g.filter='grayscale(1) contrast(160%)'
  g.drawImage(source,(a.x-dx)*source.width/sw,(a.y-dy)*source.height/sh+.38*height,width,.62*height,0,0,c.width,c.height)
  return read(c,s,generation)
 }
 $('gateReset').onclick=reset
 $('gateLine').oninput=()=>{states.clear();$('gatePercent').textContent=$('gateLine').value+'%'}
 $('gateCSV').onclick=()=>{
  const rows=['Время;Направление;Транспорт;ID;Госномер',...events.map(e=>[e.time,e.direction,e.type,e.id,e.plate||'не прочитан'].join(';'))]
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob(['\ufeff'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'}))
  link.download='traffic.csv';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000)
 }
 return {plate:id=>states.get(id)?.plate,detach(){generation++;states.clear();$("gateNow").textContent="Транспорт в кадре · —"},observe,normalize,reset,vote,summary,update,show}
})()
const sceneVision=(()=>{
 const cdn='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/'
 const url='https://huggingface.co/mantaur/yolo11n-seg/resolve/main/yolo11n-seg.onnx'
 const labels='Человек Велосипед Авто Мотоцикл Самолёт Автобус Поезд Грузовик Лодка Светофор Гидрант Стоп Паркомат Скамья Птица Кот Собака Лошадь Овца Корова Слон Медведь Зебра Жираф Рюкзак Зонт Сумка Галстук Чемодан Фрисби Лыжи Сноуборд Мяч Змей Бита Перчатка Скейт Сёрф Ракетка Бутылка Бокал Чашка Вилка Нож Ложка Миска Банан Яблоко Сэндвич Апельсин Брокколи Морковь Хот-дог Пицца Пончик Торт Стул Диван Растение Кровать Стол Унитаз Телевизор Ноутбук Мышь Пульт Клавиатура Телефон Микроволновка Духовка Тостер Раковина Холодильник Книга Часы Ваза Ножницы Медведь-игрушка Фен Щётка'.split(' ')
 let model,busy=false,last=-Infinity,tracks=[],serial=0,epoch=0,layer,stamp,failed=false
 let samples=0,previousStamp=null,lastFrame=-1
 function reset(){samples=0;previousStamp=null;lastFrame=-1;$('inference').textContent='Жду первый кадр';traffic.detach();epoch++;tracks=[];serial=0;last=-Infinity;layer=null;failed=false}
 async function init(){
  if(!window.ort)await new Promise((ok,bad)=>{
   const s=document.createElement('script');s.src=cdn+'ort.wasm.min.js';s.onload=ok;s.onerror=bad;document.head.appendChild(s)
  })
  ort.env.wasm.numThreads=1;
  ort.env.wasm.proxy=typeof Worker!=='undefined';
  ort.env.wasm.wasmPaths=cdn
  const response=await fetch(url)
  if(!response.ok)throw Error('weights')
  const bytes=await response.arrayBuffer()
  if(mode==='objects')$('carsHUD').textContent='Веса получены · запускаю YOLO…'
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
  if(digest!=='2a35e71f92bd9a5005b70581f841a3db84807bd0c9e6e8c66304483ba3a6cf5f')throw Error('version')
  const create=()=>ort.InferenceSession.create(new Uint8Array(bytes.slice(0)),{executionProviders:['wasm']})
  try{return await create()}catch(e){if(!ort.env.wasm.proxy)throw e;ort.env.wasm.proxy=false;return create()}
 }
 function iou(a,b){
  const area=Math.max(0,Math.min(a.r,b.r)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.b,b.b)-Math.max(a.y,b.y))
  return area/((a.r-a.x)*(a.b-a.y)+(b.r-b.x)*(b.b-b.y)-area)
 }
 function gray(source){
  const c=surface(128),g=c.getContext('2d')
  g.drawImage(source,0,0,128,128)
  const p=g.getImageData(0,0,128,128).data
  return Uint8Array.from({length:16384},(_,i)=>(p[i*4]+2*p[i*4+1]+p[i*4+2])/4)
 }
 // Match small patches against the original detection, never accumulate drift.
 function motion(ref,current,a){
  const l=Math.max(1,a.x),t=Math.max(1,a.y),r=Math.min(127,a.r),b=Math.min(127,a.b)
  const sx=Math.max(1,Math.min(2,Math.floor((r-l)/14))),sy=Math.max(1,Math.min(2,Math.floor((b-t)/14)))
  let best={x:0,y:0,error:Infinity}
  function check(x,y){
   let n=0,sum=0,total=0
   for(let j=t;j<b;j+=sy)for(let i=l;i<r;i+=sx){
    total++
    if(i+x<0||j+y<0||i+x>=128||j+y>=128)continue
    sum+=Math.abs(ref[j*128+i]-current[(j+y)*128+i+x]);n++
   }
   const error=sum/n+.65*(Math.abs(x)+Math.abs(y))
   if(n>=total*.75&&error<best.error)best={x,y,error}
  }
  check(0,0)
  if(best.error>5){
   for(let y=-8;y<=8;y+=2)for(let x=-8;x<=8;x+=2)check(x,y)
   const p=best
   for(let y=p.y-1;y<=p.y+1;y++)for(let x=p.x-1;x<=p.x+1;x++)check(x,y)
  }
  return best
 }
 // Near-frontal rectangular faces. Require four supported edges and contrast.
 function cartons(p){
  const candidates=[]
  const edge=(i,s)=>Math.abs(p[i+s]-p[i-s])>19
  function support(i,n,step,s){
   let hits=0
   for(let j=0;j<n;j++,i+=step)if(edge(i,s)||edge(i-s,s)||edge(i+s,s))hits++
   return hits/n
  }
  for(let y=2;y<118;y++)for(let x=2;x<116;x++){
   const i=y*128+x
   if(!edge(i,128)||!edge(i,1))continue
   for(let w=9;w<=46&&x+w<126;w++){
    if(!edge(i+w,1)||support(i,w,1,128)<.8)continue
    for(let h=Math.max(7,Math.round(w*.46));h<=w*1.52&&y+h<126;h++){
     const j=i+h*128
     if(!edge(j,128))continue
     const sides=[support(i,h,128,1),support(i+w,h,128,1),support(j,w,1,128)]
     if(Math.min(...sides)<.72)continue
     let noise=0,light=0
     for(let v=2;v<h-1;v++)for(let u=2;u<w-1;u++){
      const k=i+128*v+u
      light+=p[k]
      if(edge(k,1)||edge(k,128))noise++
     }
     if(light/(w-3)/(h-3)<65||noise/(w-3)/(h-3)>.32)continue
     candidates.push({x,y,r:x+w,b:y+h,q:sides.reduce((a,b)=>a+b)+support(i,w,1,128)+w*.004})
     if(candidates.length>=500)return []
    }
   }
  }
  const out=[]
  for(const a of candidates.sort((a,b)=>b.q-a.q)){
   if(!out.some(b=>iou(a,b)>.25))out.push(a)
   if(out.length===8)break
  }
  return out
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
  return assign(found)
 }
 function assign(found){
  const pool=tracks.slice()
  for(const a of found){
   let best=.23,index=-1
   pool.forEach((b,j)=>{if(a.k===b.k&&iou(a,b)>best){best=iou(a,b);index=j}})
   const old=index<0?null:pool.splice(index,1)[0]
   a.id=old?old.id:++serial
   a.hits=old&&!old.misses?(old.hits||1)+1:1
  }
  tracks=found.concat(pool.filter(a=>(a.misses||0)<2).map(a=>({...a,misses:(a.misses||0)+1})))
  return found
 }
 function reliable(a){
  if(a.k===0)return a.hits>=3&&a.score>=.84
  return [2,3,5,7].includes(a.k)||a.score>=.63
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
   const items=decode(data).filter(reliable),mask=surface(160),g=mask.getContext('2d')
   const vehicle=new Uint8Array(160*160)
   for(const a of items){
    const color=[0,2,4].map(p=>Math.round(140+110*Math.cos(a.id*2.4+p)))
    const single=g.createImageData(160,160)
    const coeff=Array.from({length:32},(_,j)=>data[(84+j)*8400+a.i])
    for(let y=Math.max(0,Math.floor(a.y/4));y<Math.min(160,a.b/4);y++)
     for(let x=Math.max(0,Math.floor(a.x/4));x<Math.min(160,a.r/4);x++){
      const i=y*160+x;let logit=0
      for(let j=0;j<32;j++)logit+=coeff[j]*proto[j*25600+i]
      if(logit>0){single.data.set(color,4*i);single.data[4*i+3]=142;if([2,3,5,7].includes(a.k))vehicle[i]=1}
     }
    if([2,3,5,7].includes(a.k))for(let i=0;i<25600;i++){const p=4*i+3,d=single.data;if(d[p]===142&&(!d[p-4]||!d[p+4]||!d[p-640]||!d[p+640]))d.fill(255,p-3,p+1)}
    a.patch=surface(160)
    a.patch.getContext('2d').putImageData(single,0,0)
    a.color='rgb('+color.join(',')+')'
   }
   const binary=surface(160),white=g.createImageData(160,160)
   for(let i=0;i<vehicle.length;i++)if(vehicle[i]){
    white.data.fill(255,i*4,i*4+4)
   }
   binary.getContext('2d').putImageData(white,0,0)
   return {items,mask,binary,source,dx,dy,sw,sh}
  }
 }
 async function backup(){
  $('carsHUD').textContent=$('sceneInfo').textContent=$('status').textContent='Загружаю резервный детектор…'
  async function script(path){
   for(const base of ['https://cdn.jsdelivr.net/npm/','https://unpkg.com/']){
    try{
     await timeout(new Promise((ok,bad)=>{
      const s=document.createElement('script');s.src=base+path;s.onload=ok;s.onerror=bad;document.head.appendChild(s)
     }),9000,'cdn')
     return
    }catch{}
   }
   throw Error('Нет доступа к библиотекам детектора')
  }
  if(!window.tf)await script('@tensorflow/tfjs@4.22.0/dist/tf.min.js')
  if(!window.cocoSsd)await script('@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js')
  await tf.ready()
  return cocoSsd.load({base:'lite_mobilenet_v2'})
 }
 async function fallbackFrame(frame){
  const found=await model.detect(frame,30,.4)
  const ids={person:0,bicycle:1,car:2,motorcycle:3,airplane:4,bus:5,train:6,truck:7,boat:8,'traffic light':9}
  return ()=>{
   const items=[]
   for(const obj of found){
    if(ids[obj.class]==null)continue
    const [x,y,w,h]=obj.bbox
    items.push({x,y,r:x+w,b:y+h,k:ids[obj.class],score:obj.score,color:'#6fffd4'})
   }
   return {items:assign(items).filter(reliable),dx:0,dy:0,sw:frame.width,sh:frame.height}
  }
 }
 async function run(now,file=false){
  const id=epoch;busy=true;last=now
  try{
   if(!model){
    $('carsHUD').textContent=$('status').textContent=$('sceneInfo').textContent='Загружаю детектор машин…'
    try{model=await timeout(init(),45000,'YOLO')}
    catch{if(id!==epoch)return;model=await timeout(backup(),45000,'Резервная модель не загрузилась')}
   }
   if(id!==epoch)return
   const began=performance.now()
   lastFrame=video.currentTime
   if(!samples)$('carsHUD').textContent='Модель загружена · анализ первого кадра…'
   const frame=surface(video.videoWidth)
   frame.height=video.videoHeight
   frame.getContext('2d').drawImage(video,0,0)
   const ref=gray(frame)
   let result
   try{result=model.detect?await fallbackFrame(frame):await infer(frame,frame.width,frame.height)}
   catch(error){
    if(model.detect||id!==epoch)throw error
    model=await timeout(backup(),45000,'Резервная модель не загрузилась')
    result=await fallbackFrame(frame)
   }
   if(id!==epoch)return
   layer=result();stamp=performance.now()
   layer.ref=ref;layer.started=began
   layer.boxes=$('shelves').checked?cartons(ref):[]
   for(const a of layer.items){
    a.region={x:Math.round((a.x-layer.dx)*128/layer.sw),r:Math.round((a.r-layer.dx)*128/layer.sw),y:Math.round((a.y-layer.dy)*128/layer.sh),b:Math.round((a.b-layer.dy)*128/layer.sh)}
   }
   samples++
   const rate=previousStamp!=null&&stamp>previousStamp?(1000/(stamp-previousStamp)).toFixed(1)+' кадр/с · ':''
   previousStamp=stamp
   $('inference').textContent='Обработано '+samples+' · '+rate+Math.round(stamp-began)+' мс'
   $('inference').style.color='#64efbf'
   $('carView').disabled=!layer.mask
   const task=traffic.update(layer,frame,file?video.currentTime:now/1000,file)
   if(file)await task
   if(id!==epoch)return
   $('carsHUD').textContent=$('status').textContent=(model.detect?'Резерв · только рамки · ':'YOLO · ')+'Транспорт в кадре · '+layer.items.filter(a=>[2,3,5,7].includes(a.k)).length+' · '+traffic.summary()
   $('sceneInfo').textContent='В кадре · '+layer.items.length+'   /   '+Math.round(stamp-last)+' мс'
  }catch(e){if(id===epoch){failed=true;model=null;$('carsHUD').textContent=$('status').textContent=$('sceneInfo').textContent='Сбой детектора · '+String(e.message||'ошибка загрузки').slice(0,110)+' · Выбери режим повторно.';console.warn(e);if(file)throw Error("Не удалось запустить детектор транспорта. Проверь интернет.")}}
  finally{busy=false}
 }
 function draw(){
  if(demo){$('sceneInfo').textContent='Включи камеру для поиска объектов';return}
  function line(){
   if(!$('lineVisible').checked)return
   ctx.save();ctx.fillStyle='#ffcb56';ctx.fillRect(0,H*Number($('gateLine').value)/100,W,3);ctx.restore()
  }
  if(layer&&!window.clipActive&&performance.now()-layer.started>650&&!failed)$('carsHUD').textContent='Обновляю кадр… Держи камеру неподвижно'
  if(!window.clipActive&&!busy&&!failed&&performance.now()-last>=16&&video.readyState>=2&&video.currentTime!==lastFrame)run(performance.now())
  if(!layer||failed||(!window.clipActive&&performance.now()-layer.started>650)){
   $('inference').style.color='#ffcb56'
   line();return
  }
  const {items,mask,dx,dy,sw,sh}=layer,m=$('mirror').checked
  ctx.save();if(m){ctx.translate(W,0);ctx.scale(-1,1)}
  const view=mask?$('carView').value:'boxes'
  if(!window.clipActive&&video.readyState>=2&&layer.checkedTime!==video.currentTime){
   layer.checkedTime=video.currentTime
   const current=gray(video)
   for(const a of [...items,...layer.boxes]){
    if(a.gone)continue
    const d=motion(layer.ref,current,a.region||a)
    a.gone=d.error>26
    a.mx=d.x/128;a.my=d.y/128
   }
  }
  if(view==='binary'||view==='isolate'){
   if(items.some(a=>[2,3,5,7].includes(a.k)&&a.gone)){ctx.restore();return}
   ctx.drawImage(layer.binary,dx/4,dy/4,sw/4,sh/4,0,0,W,H)
   if(view==='isolate'){
    ctx.globalCompositeOperation='source-in'
    ctx.drawImage(layer.source,0,0,W,H)
   }
   ctx.globalCompositeOperation='destination-over'
   ctx.fillStyle='#000';ctx.fillRect(0,0,W,H)
   ctx.restore();return
  }
  if(mask&&view!=='boxes')for(const a of items){
   if(!a.gone)ctx.drawImage(a.patch,dx/4,dy/4,sw/4,sh/4,(a.mx||0)*W,(a.my||0)*H,W,H)
  }
  if($('shelves').checked){
   ctx.strokeStyle='#ffce62';ctx.lineWidth=2;ctx.setLineDash([6,3])
   for(const a of layer.boxes)if(!a.gone)ctx.strokeRect((a.x/128+(a.mx||0))*W,(a.y/128+(a.my||0))*H,(a.r-a.x)*W/128,(a.b-a.y)*H/128)
  }
  ctx.restore();line()
  ctx.save();ctx.font='bold '+Math.max(15,Math.round(W/32))+'px sans-serif';ctx.lineWidth=2
  const tag=Math.max(21,Math.round(W/24))
  const placed=[]
  if($('shelves').checked)for(const a of layer.boxes)if(!a.gone){
   const x=(m?1-a.r/128-(a.mx||0):a.x/128+(a.mx||0))*W,y=(a.y/128+(a.my||0))*H
   ctx.fillStyle='#ffce62';ctx.fillRect(x,y-tag,ctx.measureText('Коробка?').width+6,tag)
   ctx.fillStyle='#101820';ctx.fillText('Коробка?',x+3,y-4)
  }
  for(const a of items){
   if(a.gone)continue
   const x=(m?1-(a.r-dx)/sw:(a.x-dx)/sw)*W+(m?-1:1)*(a.mx||0)*W,y=(a.y-dy)*H/sh+(a.my||0)*H
   ctx.strokeStyle=a.color;ctx.strokeRect(x,y,(a.r-a.x)*W/sw,(a.b-a.y)*H/sh)
   const title=(traffic.plate(a.id)||labels[a.k])+' #'+a.id+' '+Math.round(a.score*100)+'%',width=ctx.measureText(title).width+10
   const tx=Math.max(0,Math.min(W-width,x));let ty=Math.max(tag,y)
   const overlaps=()=>placed.some(([l,r,b])=>tx<r&&tx+width>l&&Math.abs(ty-b)<tag+1)
   while(ty>=2*tag+1&&overlaps())ty-=tag+2
   while(ty<H&&overlaps())ty+=tag+2
   if(ty>=H)continue
   placed.push([tx,tx+width,ty])
   ctx.fillStyle='#06121de0';ctx.fillRect(tx,ty-tag,width,tag);ctx.fillStyle='white';ctx.fillText(title,tx+5,ty-4)
  }
  ctx.restore()
 }
 return {draw,reset,decode,run,cartons,motion,reliable}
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
 if(!['objects','body','squat','push','auto'].includes(mode))setMode('auto')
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
  if(mode==='objects'){
   traffic.reset()
   info.textContent='Загрузка детектора транспорта…'
   button.textContent='Загружаю модель…'
   const frames=Math.ceil(video.duration*6)
   for(let i=0;i<frames;i++){
    if(i||video.currentTime>.01){
     const seek=mediaEvent('seeked',token);video.currentTime=i/6;await seek
    }
    await timeout(sceneVision.run(performance.now(),true),125000,'Нет ответа детектора')
    if(token!==session)return
    draw({})
    bar.value=Math.floor(100*(i+1)/frames)
    button.textContent='Разбор · '+bar.value+'%'
    info.textContent='Кадр '+(i+1)+' из '+frames+' · '+traffic.summary()
   }
   info.textContent=$('status').textContent='Готово · '+traffic.summary()
   return
  }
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

const defaultTitle=$('introTitle').textContent,defaultText=$('introText').textContent
window.updateCarsUI=()=>{
 const active=mode==='objects'
 $('cars').textContent=active?'Машины · перезапустить детектор':'Машины · включить распознавание'
 $('viewTools').hidden=!active
 $('carsHUD').hidden=!active
 $('carsHUD').textContent=running?'Запускаю детектор…':'Режим машин · включи камеру или выбери файл ниже'
 $('introTitle').textContent=active?'Транспорт · 0.2.9':defaultTitle
 $('introText').textContent=active?'Рамки показывают машины. Жёлтая линия считает проезды при неподвижной камере.':defaultText
 $('start').textContent=active?'Включить камеру для машин':'Включить камеру'
}
function selectCars(){
 if(window.clipActive){$('carsHUD').hidden=false;$('carsHUD').textContent='Сначала закрой видео';return}
 if(!running){facing='environment';$('mirror').checked=false}
 setMode('objects')
}
$('cars').onclick=selectCars
if(window.location?.hash==='#cars')selectCars()
window.addEventListener('hashchange',()=>{if(window.location?.hash==='#cars')selectCars()})

$('carView').onchange=$('lineVisible').onchange=()=>{
 if(mode==='objects'&&window.clipActive&&running)draw({})
}
