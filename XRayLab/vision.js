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
 function observe(a,y,t,time,paused=false){
  let s=states.get(a.id)
  if(!s||t-s.t>2){s={votes:new Map(),plate:'',rows:[]};states.set(a.id,s)}
  s.t=t
  if(paused){s.side=0;return s}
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
  if(layer.paused)for(const state of states.values())state.side=0

  for(const [id,s] of states)if(t-s.t>2)states.delete(id)
  const cars=[]
  $("gateNow").textContent="Транспорт в кадре · "+items.filter(a=>types[a.k]).length
  for(const a of items){
   if(!types[a.k])continue
   const y=((a.y+a.b)/2-dy)/sh
   const s=observe(a,y,t,file?t.toFixed(2)+' с':new Date().toLocaleString('ru-RU'),layer.paused)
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
let factoryMode=false,roomMode=false
const factoryNames=['Штрихкод','Авто','Коробка','Огонь','Погрузчик','Контейнер','Перчатки','Каска','Лестница','Номер','Человек','QR-код','Знак','Жилет','Дым','Конус','Светофор','Грузовик','Фургон','Паллета']
const sceneVision=(()=>{
 const depotURL='https://huggingface.co/MTerryJack/Element-Detect-WarehouseLogistics/resolve/4b37c4f133cc0b5e13007d272fcfd209700d6615/weights.onnx'
 const depotHash='f695550212d2dd2059928f543f3550690527bc0ed7071dca040e5f12c849e432'
 const cache=new Map()
 const cdn='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/'
 const url='https://huggingface.co/mantaur/yolo11n-seg/resolve/main/yolo11n-seg.onnx'
 const labels='Человек Велосипед Авто Мотоцикл Самолёт Автобус Поезд Грузовик Лодка Светофор Гидрант Стоп Паркомат Скамья Птица Кот Собака Лошадь Овца Корова Слон Медведь Зебра Жираф Рюкзак Зонт Сумка Галстук Чемодан Фрисби Лыжи Сноуборд Мяч Змей Бита Перчатка Скейт Сёрф Ракетка Бутылка Бокал Чашка Вилка Нож Ложка Миска Банан Яблоко Сэндвич Апельсин Брокколи Морковь Хот-дог Пицца Пончик Торт Стул Диван Растение Кровать Стол Унитаз Телевизор Ноутбук Мышь Пульт Клавиатура Телефон Микроволновка Духовка Тостер Раковина Холодильник Книга Часы Ваза Ножницы Медведь-игрушка Фен Щётка'.split(' ')
 let model,busy=false,last=-Infinity,tracks=[],serial=0,epoch=0,layer,stamp,failed=false
 const completionTimes=[]
 function detectorRate(now){
  completionTimes.push(now)
  if(completionTimes.length>8)completionTimes.shift()
  const span=now-completionTimes[0]
  return span>0?(1000*(completionTimes.length-1)/span).toFixed(1)+' кадр/с · ':''
 }
 let samples=0,lastFrame=-1,lateFrames=0
 // A 60 Hz render loop can see a single decoded camera frame several times.
 // Count a new presentation, not wall-clock movement, as new visual evidence.
 let frameCallback=null,frameSerial=0,frameTime=null
 function frameKey(){
  if(window.clipActive||!video.requestVideoFrameCallback)return video.currentTime
  if(frameCallback===null){
   const generation=epoch
   const next=()=>{
    if(generation!==epoch)return
    frameSerial++;frameTime=performance.now()
    frameCallback=video.requestVideoFrameCallback(next)
   }
   frameCallback=video.requestVideoFrameCallback(next)
  }
  return frameTime===null?video.currentTime:'frame-'+frameSerial
 }
 function reset(){
  anchor=null;settledAt=null
  if(frameCallback!==null)video.cancelVideoFrameCallback?.(frameCallback)
  frameCallback=null;frameSerial=0;frameTime=null
  samples=0;lateFrames=0;completionTimes.length=0;lastFrame=-1;$('inference').textContent='Жду первый кадр';traffic.detach();epoch++;tracks=[];serial=0;last=-Infinity;layer=null;failed=false}
 let modelWidth,modelHeight,requestedShape
 function resolution(file){
  if(roomMode)return file?640:512
  if(factoryMode)return 640
  const choice=$('detectSize').value
  return choice==='320'?320:choice==='640'||file?640:512
 }
 function shape(size,w,h,balanced=false){
  if(!w||!h)return [size,size]
  if(size===512||size===640&&balanced){
   const ratio=Math.min(w,h)/Math.max(w,h)
   const pad=ratio<=.6?(size===512?320:384):ratio<=.75?size*.75:size
   return w<h?[pad,size]:[size,pad]
  }
  if(size!==320)return [size,size]
  const short=size*Math.min(w,h)/Math.max(w,h)
  const pad=!balanced&&short<=192?192:short<=256?256:size
  return w<h?[pad,size]:[size,pad]
 }
 async function init(size,width=size,height=size,depot=false){
  if(!window.ort)await new Promise((ok,bad)=>{
   const s=document.createElement('script');s.src=cdn+'ort.wasm.min.js';s.onload=ok;s.onerror=bad;document.head.appendChild(s)
  })
  ort.env.wasm.numThreads=1;
  ort.env.wasm.proxy=typeof Worker!=='undefined';
  ort.env.wasm.wasmPaths=cdn
  const source=depot?depotURL:url
  let weights=cache.get(source)
  if(!weights){
    const response=await fetch(source)
    if(!response.ok)throw Error('weights')
    const bytes=await response.arrayBuffer()
    if(mode==='objects')$('carsHUD').textContent='Веса получены · запускаю YOLO…'
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')
    if(digest!==(depot?depotHash:'2a35e71f92bd9a5005b70581f841a3db84807bd0c9e6e8c66304483ba3a6cf5f'))throw Error('version')
    weights=new Uint8Array(bytes);cache.set(source,weights)
  }
  async function create(n){
   const data=()=>width===640&&height===640?weights.slice():resizeYolo(weights,width,height)
   const start=()=>ort.InferenceSession.create(data(),{executionProviders:['wasm']})
   try{return await start()}catch(e){if(!ort.env.wasm.proxy)throw e;ort.env.wasm.proxy=false;return start()}
  }
  let session
  try{session=await create(size)}catch(e){
   if(width===640&&height===640)throw e
   size=width=height=640;session=await create(size)
  }
  return {session,size,width,height}
 }
 function iou(a,b){
  const area=Math.max(0,Math.min(a.r,b.r)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.b,b.b)-Math.max(a.y,b.y))
  return area/((a.r-a.x)*(a.b-a.y)+(b.r-b.x)*(b.b-b.y)-area)
 }
 let grayContext
 function gray(source){
  const g=grayContext ||=surface(128).getContext('2d',{willReadFrequently:true})
  g.drawImage(source,0,0,128,128)
  const p=g.getImageData(0,0,128,128).data
  const out=new Uint8Array(16384)
  for(let i=0;i<16384;i++)out[i]=(p[i*4]+2*p[i*4+1]+p[i*4+2])>>2
  return out
 }
 function sceneChanged(previous,current){
  if(!previous)return false
  let different=0
  // Sample the whole frame. A few new objects should not invalidate every track.
  for(let i=0;i<current.length;i+=17)
   if(Math.abs(previous[i]-current[i])>42)different++
  const fraction=different/Math.ceil(current.length/17)
  if(fraction>.60)return true
  if(fraction<.30)return false
  // A covered lens can leave the background visible but erase most sharp contours.
  function edges(pixels){
   let count=0
   for(let i=129;i<pixels.length;i+=3){
    if(i%128===0)continue
    if(Math.abs(pixels[i]-pixels[i-1])>20)count++
    if(Math.abs(pixels[i]-pixels[i-128])>20)count++
   }
   return count
  }
  const old=edges(previous)
  return old>150&&edges(current)<old*.25
 }
 // Compare textured blocks with a fixed keyframe, so slow pans accumulate.
 // Local changes such as a vehicle crossing the line can occupy a minority.
 function cameraState(ref,cur){
  if(!ref||!cur)return 'unknown'
  let usable=0,stable=0,quadrants=0
  for(let y=8;y<128;y+=16)for(let x=8;x<128;x+=16){
   let edges=0,same=0
   for(let j=-6;j<=6;j+=2)for(let i=-6;i<=6;i+=2){
    const p=(y+j)*128+x+i
    const a=ref[p+1]-ref[p-1],b=ref[p+128]-ref[p-128]
    if(Math.abs(a)+Math.abs(b)<23)continue
    edges++
    const u=cur[p+1]-cur[p-1],v=cur[p+128]-cur[p-128]
    if(Math.abs(a-u)+Math.abs(b-v)<12+.42*(Math.abs(a)+Math.abs(b)))same++
   }
   if(edges<5)continue
   usable++
   if(same>=edges*.55){stable++;quadrants|=1<<((x>=64?1:0)+(y>=64?2:0))}
  }
  if(usable<7)return 'unknown'
  if(stable>=usable*.58&&quadrants.toString(2).split('1').length>=4)return 'fixed'
  return stable<usable*.34?'shift':'unknown'
 }
 let anchor=null,settledAt=null
 function checkBackground(ref,t,cut){
  const state=cut?'shift':cameraState(anchor,ref)
  if(state!=='fixed'||settledAt===null||t<settledAt){
   anchor=ref;settledAt=t
   return state==='shift'?'Фон сместился': 'Проверяю фон'
  }
  return t-settledAt<.45?'Стабилизация':''
 }
 // Match patches against the original detection to limit drift.
 function motion(ref,current,a,track={}){
  const cx=track.matchX||0,cy=track.matchY||0
  const l=Math.max(1,a.x),t=Math.max(1,a.y),r=Math.min(127,a.r),b=Math.min(127,a.b)
  const sx=Math.max(1,Math.floor((r-l)/22)),sy=Math.max(1,Math.floor((b-t)/22))
  const total=Math.ceil((r-l)/sx)*Math.ceil((b-t)/sy)
  let best={x:0,y:0,error:Infinity}
  function check(x,y){
   if(Math.abs(x)>20||Math.abs(y)>20)return
   const penalty=.45*(Math.abs(x-cx)+Math.abs(y-cy))+.2*(Math.abs(x)+Math.abs(y))
   const limit=(best.error-penalty)*total
   if(limit<=0)return
   let n=0,sum=0
   for(let j=t;j<b;j+=sy)for(let i=l;i<r;i+=sx){
    if(i+x<0||j+y<0||i+x>=128||j+y>=128)continue
    sum+=Math.abs(ref[j*128+i]-current[(j+y)*128+i+x]);n++
    if(sum>=limit)return
   }
   const error=sum/n+penalty
   if(n>=total*.75&&error<best.error)best={x,y,error}
  }
  check(cx,cy)
  if(best.error>5){
   // First search near the last offset. Always compare with the original pixels.
   if(track.mx!=null){
    for(let y=cy-2;y<=cy+2;y++)for(let x=cx-2;x<=cx+2;x++)check(x,y)
   }
   if(best.error>12){
    check(0,0)
    for(let y=cy-8;y<=cy+8;y+=2)for(let x=cx-8;x<=cx+8;x+=2)check(x,y)
   }
   if(track.drive&&track.mx==null&&best.error>19){
    for(let y=-12;y<=12;y+=3)for(let x=-18;x<=18;x+=3)check(x,y)
   }
   const p=best
   for(let y=p.y-1;y<=p.y+1;y++)for(let x=p.x-1;x<=p.x+1;x++)check(x,y)
  }
  return best
 }
 function follow(a,d){
  if(d.error>32){a.gone=true;return}
  a.weak=d.error>23?(a.weak||0)+1:0
  if(a.weak>=2){a.gone=true;return}
  if(!a.weak){a.matchX=d.x;a.matchY=d.y}
  const x=d.x/128,y=d.y/128
  const alpha=a.mx==null||Math.hypot(x-a.mx,y-a.my)>.025?1:.55
  a.mx=(a.mx||0)*(1-alpha)+x*alpha
  a.my=(a.my||0)*(1-alpha)+y*alpha
 }
 function decode(data,count=8400,depot=false,verify=null){
  const candidates=[],found=[]
  for(let i=0;i<count;i++){
   let score=.17,k=-1
   for(let j=0;j<(depot?20:80);j++){const v=data[(4+j)*count+i];if(v>score){score=v;k=j}}
   if(k<0||score<=.36&&(depot||![2,3,5,7].includes(k)))continue
   if(depot)k+=80
   const x=data[i],y=data[i+count],w=data[i+2*count]/2,h=data[i+3*count]/2
   if(w>0&&h>0)candidates.push({i,k,score,x:x-w,y:y-h,r:x+w,b:y+h})
  }
  for(const a of candidates.sort((a,b)=>b.score-a.score)){
   if(found.some(b=>a.k===b.k&&iou(a,b)>.48))continue
   found.push(a);if(found.length===30)break
  }
  if(verify&&!depot)for(const a of found){
   if(a.k===2&&a.score>=.20&&a.score<.52)a.checkedCar=verify(a)
  }
  return assign(found)
 }
 function assign(found){
  // Match strongest pairs first, independently of confidence ordering.
  const pairs=[],matches=new Map(),used=new Set()
  for(const a of found)for(const b of tracks){
   if(a.k!==b.k)continue
   const age=1+(b.misses||0),dx=age*b.vx,dy=age*b.vy
   const predicted={x:b.x+dx,r:b.r+dx,y:b.y+dy,b:b.b+dy}
   const score=Math.max(iou(a,b)*.72,iou(a,predicted))/age**.35
   if(score>.23)pairs.push({a,b,score})
  }
  for(const {a,b} of pairs.sort((u,v)=>v.score-u.score)){
   if(matches.has(a)||used.has(b))continue
   matches.set(a,b);used.add(b)
  }
  const pool=tracks.filter(b=>!used.has(b))
  for(const a of found){
   const old=matches.get(a)
   const dt=2*(1+(old?.misses||0))
   a.vx=old?.vx!=null ? .25*old.vx+.75*(a.x+a.r-old.x-old.r)/dt:0
   a.vy=old?.vy!=null ? .25*old.vy+.75*(a.y+a.b-old.y-old.b)/dt:0
   a.confirmed=!!old?.confirmed&&!old.misses
   // Require consecutive overlapping observations before accepting lower scores.
   a.support=a.score>=.38?(old&&!old.misses?(old.support||0)+1:1):0
   a.stable=!!old?.confirmed&&!old.misses&&old.hits>=3&&iou(a,old)>.32
   a.soft=a.score<.38?(old?.soft||0)+1:0
   a.tentative=[2,3,5,7].includes(a.k)&&a.score<.38
   // Keep weak but repeatable evidence independent of confirmation and counting.
   const floor=[82,85,99].includes(a.k) ? .43 : [2,3,5,7].includes(a.k) ? .26 : Infinity
   a.repeat=a.score>=floor?1+(old&&!old.misses&&!old.gone&&iou(a,old)>=.56?old.repeat||0:0):0
   a.secondLook=!!(a.checkedCar&&old?.checkedCar&&!old.misses&&!old.gone&&iou(a,old)>=.4)
   a.strong=a.score>=.84?(old&&!old.misses?old.strong||0:0)+1:0
   a.id=old?old.id:++serial
   a.hits=old&&!old.misses?(old.hits||1)+1:1
  }
  for(const a of found){
   a.confirmed=reliable(a)
   a.possible=!a.confirmed&&(a.repeat>=4||a.secondLook)
   if(a.possible)a.tentative=true
  }
  tracks=found.concat(pool.filter(a=>(a.misses||0)<2).map(a=>({...a,misses:(a.misses||0)+1})))
  return found
 }
 function reliable(a){
  if(a.k>=80){
   if(a.k===90)return a.confirmed?a.score>=.68:a.hits>=2&&a.score>=.77
   return a.score>=(a.confirmed ? .50:a.hits>=2 ? .60:.86)
  }
  if(a.k===0||a.k===4)return a.confirmed?a.score>=.76:a.strong>=3
  // Avoid one-frame guesses on clutter, especially cupboards mistaken for fridges.
  if([2,3,5,7].includes(a.k)){
   if(a.stable&&a.soft<=2&&a.score>=.18)return true
   if(a.support>=3&&a.score>=.38)return true
   return a.score>=(a.confirmed||a.hits>=2 ? .45 : .52)
  }
  if(a.k===72)return a.score>=(a.confirmed ? .73:.84)&&a.hits>=2
  return a.score>=(a.confirmed ? .54:a.hits>=2 ? .68:.82)
 }
 function surface(width,height=width){const c=document.createElement('canvas');c.width=width;c.height=height;return c}
 let roadCanvas
 function roadBand(w,h){
  const top=Math.round(h*(w<h ? .26 : .12)),bottom=Math.round(h*.70)
  return {top,height:bottom-top}
 }
 function remapRoad(layer,band,full){
  layer.band={top:band.top/full.height,height:band.height/full.height}
  layer.sh/=layer.band.height
  layer.dy-=layer.sh*layer.band.top
  layer.source=full
  return layer
 }
 let inputSurface
 async function infer(source,w,h,depot=false){
  const width=modelWidth,height=modelHeight,mw=width/4,mh=height/4,count=21*(width/32)*(height/32),area=mw*mh
  if(inputSurface?.width!==width||inputSurface?.height!==height)inputSurface=surface(width,height)
  const input=inputSurface,c=input.getContext('2d',{willReadFrequently:true}),scale=Math.min(width/w,height/h),sw=w*scale,sh=h*scale
  const dx=(width-sw)/2,dy=(height-sh)/2
  c.fillStyle='#727272';c.fillRect(0,0,width,height);c.drawImage(source,dx,dy,sw,sh)
  const rgba=c.getImageData(0,0,width,height).data,n=width*height,t=new Float32Array(3*n)
  for(let i=0;i<n;i++)for(let j=0;j<3;j++)t[j*n+i]=rgba[i*4+j]/255
  const out=await model.run({images:new ort.Tensor('float32',t,[1,3,height,width])})
  if(depot){
   if(out.output0.data.length!==24*count)throw Error('Неверная модель склада')
   return ()=>{
    const items=decode(out.output0.data,count,true).filter(a=>a.confirmed||a.possible)
    for(const a of items)a.color=['#75ffda','#ffd379','#92caff'][a.id%3]
    return {items,dx,dy,sw,sh}
   }
  }
  const data=out.output0.data,proto=out.output1.data
  if(data.length!==116*count||proto.length!==32*area)throw Error('Размер выхода модели')
  return ()=> {
   const verify=typeof checkVehicle==='function'&&typeof carWeights!=='undefined'
    ? a=>checkVehicle(a,rgba,width,height,dx,dy):null
   const items=decode(data,count,false,verify).filter(a=>a.confirmed||a.possible),mask=surface(mw,mh),g=mask.getContext('2d')
   for(const a of items){
    const color=[0,2,4].map(p=>Math.round(140+110*Math.cos(a.id*2.4+p)))
    const single=g.createImageData(mw,mh)
    const coeff=Array.from({length:32},(_,j)=>data[(84+j)*count+a.i])
    for(let y=Math.max(0,Math.floor(a.y/4));y<Math.min(mh,a.b/4);y++)
     for(let x=Math.max(0,Math.floor(a.x/4));x<Math.min(mw,a.r/4);x++){
      const i=y*mw+x;let logit=0
      for(let j=0;j<32;j++)logit+=coeff[j]*proto[j*area+i]
      if(logit>0){single.data.set(color,4*i);single.data[4*i+3]=255}
     }
    if([2,3,5,7].includes(a.k))for(let i=0;i<area;i++){const p=4*i+3,d=single.data;if(d[p]===255&&(!d[p-4]||!d[p+4]||!d[p-width]||!d[p+width]))d.fill(255,p-3,p+1)}
    a.patch=surface(mw,mh)
    a.patch.getContext('2d').putImageData(single,0,0)
    a.color='rgb('+color.join(',')+')'
   }
   return {items,mask,source,dx,dy,sw,sh}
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
   return {items:assign(items).filter(a=>a.confirmed||a.possible),dx:0,dy:0,sw:frame.width,sh:frame.height}
  }
 }
 let pending=Promise.resolve(),capture
 async function run(now,file=false){
  const id=epoch
  if(busy){
   if(!file)return
   await pending
   if(id!==epoch)return
  }
  busy=true;last=now
  let finish
  pending=new Promise(resolve=>{finish=resolve})
  try{
   const depot=factoryMode,requested=resolution(file)
   const drive=!roomMode&&!depot&&$('detectSize').value==='drive'
   const band=drive&&roadBand(video.videoWidth,video.videoHeight)
   const dims=shape(requested,video.videoWidth,drive?band.height:video.videoHeight,!depot&&requested===640||!file&&$('detectSize').value==='auto')
   if(drive&&requested===512&&video.videoWidth<video.videoHeight)dims.splice(0,2,512,384)
   const key=(depot?'warehouse':drive?'drive':'road')+dims.join('x')
   if(model&&requestedShape!==key){
    layer=null;tracks=[];traffic.detach()
    const old=model;model=null
    await old.release?.()
    if(id!==epoch)return
   }
   if(!model){
    requestedShape=key
    $('carsHUD').textContent=$('status').textContent=$('sceneInfo').textContent=depot?'Загружаю модель склада…':'Загружаю детектор машин…'
    try{
     const loaded=await timeout(init(requested,...dims,depot),45000,'YOLO')
     if(id!==epoch){await loaded.session.release?.();return}
     model=loaded.session;modelWidth=loaded.width;modelHeight=loaded.height
    }
    catch(error){if(id!==epoch)return;if(depot)throw error;model=await timeout(backup(),45000,'Резервная модель не загрузилась')}
   }
   if(id!==epoch)return
   const began=performance.now()
   lastFrame=frameKey()
   if(!samples)$('carsHUD').textContent='Модель загружена · анализ первого кадра…'
   // The live renderer reads video directly. Only file isolation needs the stored image.
   const frame=capture ||= document.createElement('canvas')
   if(frame.width!==video.videoWidth)frame.width=video.videoWidth
   if(frame.height!==video.videoHeight)frame.height=video.videoHeight
   frame.getContext('2d').drawImage(video,0,0)
   const ref=gray(frame)
   let result,source=frame
   if(drive){
    if(roadCanvas?.width!==frame.width||roadCanvas?.height!==band.height)roadCanvas=surface(frame.width,band.height)
    source=roadCanvas
    source.getContext('2d').drawImage(frame,0,band.top,frame.width,band.height,0,0,frame.width,band.height)
   }
   try{result=model.detect?await fallbackFrame(source):await infer(source,source.width,source.height,depot)}
   catch(error){
    if(depot||model.detect||id!==epoch)throw error
    model=await timeout(backup(),45000,'Резервная модель не загрузилась')
    result=await fallbackFrame(source)
   }
   if(id!==epoch)return
   if(frame.width!==video.videoWidth||frame.height!==video.videoHeight){
    layer=null;tracks=[];return
   }
   const cut=sceneChanged(layer?.ref,ref)
   const seconds=file?video.currentTime:now/1000
   const pause=roomMode?'':drive?'В движении':depot?'':checkBackground(ref,seconds,cut)
   if(cut){tracks=[];traffic.detach()}
   layer=result()
   if(drive)remapRoad(layer,band,frame)
   stamp=performance.now()
   layer.paused=!!pause
   if(!depot)$('cameraState').textContent=drive?'В движении · анализ между метками · счёт выключен':pause?pause+' · подсчёт на паузе':'Фон стабилен · считаю проезды'
   layer.ref=ref;layer.started=began;layer.width=frame.width;layer.height=frame.height
   for(const a of layer.items){
    a.drive=drive
    a.region={x:Math.round((a.x-layer.dx)*128/layer.sw),r:Math.round((a.r-layer.dx)*128/layer.sw),y:Math.round((a.y-layer.dy)*128/layer.sh),b:Math.round((a.b-layer.dy)*128/layer.sh)}
   }
   samples++
   lateFrames=!file&&expired(stamp,began,stamp)?lateFrames+1:0
   const rate=detectorRate(stamp)
   $('inference').textContent='Обработано '+samples+' · '+rate+Math.round(stamp-began)+' мс'
   $('inference').style.color='#64efbf'
   $('carView').disabled=!layer.mask
   const task=!roomMode&&!depot&&traffic.update({...layer,items:layer.items.filter(a=>!a.tentative)},frame,file?video.currentTime:now/1000,file)
   if(file)await task
   if(id!==epoch)return
   const definite=layer.items.filter(a=>!a.tentative),uncertain=layer.items.length-definite.length
   $('carsHUD').textContent=$('status').textContent=(depot?'Склад · в кадре '+definite.length+' · '+[...new Set(definite.map(a=>factoryNames[a.k-80]))].join(', '):(model.detect?'Резерв · только рамки · ':'YOLO '+modelWidth+'×'+modelHeight+' · ')+'Транспорт в кадре · '+definite.filter(a=>[2,3,5,7].includes(a.k)).length+' · '+(pause?'Счёт на паузе':traffic.summary()) )+(uncertain?' · ≈ требуют проверки · '+uncertain:'')
   if(roomMode){
    const people=definite.filter(a=>a.k===0).length
    $('carsHUD').textContent=$('status').textContent='Весь кадр · людей '+people+' · других объектов '+(definite.length-people)+(uncertain?' · требуют проверки '+uncertain:'')+(model.detect?' · резервная модель':'')
   }
   $('sceneInfo').textContent='В кадре · '+layer.items.length+'   /   '+Math.round(stamp-last)+' мс'
  }catch(e){if(id===epoch){failed=true;model=null;$('carsHUD').textContent=$('status').textContent=$('sceneInfo').textContent='Сбой детектора · '+String(e.message||'ошибка загрузки').slice(0,110)+' · Выбери режим повторно.';console.warn(e);if(file)throw Error(factoryMode?'Не удалось запустить модель склада. Проверь интернет.':'Не удалось запустить детектор транспорта. Проверь интернет.')}}
  finally{busy=false;finish()}
 }
 function draw(){
  if(demo){$('sceneInfo').textContent='Включи камеру для поиска объектов';return}
  function line(){
   if(factoryMode||roomMode)return
   if($('detectSize').value==='drive'){
    const band=roadBand(W,H)
    ctx.save();ctx.fillStyle='#73ffde'
    for(const y of [band.top,band.top+band.height])for(const x of [0,W-18])ctx.fillRect(x,y,18,3)
    ctx.restore();return
   }
   if(!$('lineVisible').checked)return
   ctx.save();ctx.fillStyle='#ffcb56';ctx.fillRect(0,H*Number($('gateLine').value)/100,W,3);ctx.restore()
  }
  const now=performance.now()
  const key=frameKey()
  if(!window.clipActive&&!busy&&!failed&&now-last>=16&&video.readyState>=2&&key!==lastFrame)run(now)
  const stale=layer&&!window.clipActive&&(layer.width!==W||layer.height!==H||expired(now,layer.started,stamp))
  if(stale&&!failed){
   const note=frameTime!=null&&now-frameTime>1500?'Камера перестала передавать кадры':
    lateFrames<2?'Жду свежий кадр':
    !factoryMode&&!model?.detect&&$('detectSize').value!=='320'?'Анализ отстаёт · выбери «Быстрее»':
    'Анализ отстаёт · устаревшие маски скрыты'
   if($('carsHUD').textContent!==note)$('carsHUD').textContent=note
  }
  if(!layer||failed||stale){
   $('inference').style.color='#ffcb56'
   line();return
  }
  const {items,mask,dx,dy,sw,sh}=layer,m=$('mirror').checked
  ctx.save();if(m){ctx.translate(W,0);ctx.scale(-1,1)}
  const view=roomMode?(roomBoxes?'boxes':'color'):mask?$('carView').value:'boxes'
  if(items.length&&!window.clipActive&&video.readyState>=2&&layer.checkedTime!==key){
   layer.checkedTime=key
   const current=gray(video)
   const cut=sceneChanged(layer.ref,current)
   for(const a of items){
    if(cut){a.gone=true;continue}
    if(a.gone)continue
    follow(a,motion(layer.ref,current,a.region,a))
   }
  }
  function paint(a){
   const band=layer.band
   if(!band){ctx.drawImage(a.patch,dx/4,dy/4,sw/4,sh/4,(a.mx||0)*W,(a.my||0)*H,W,H);return}
   ctx.drawImage(a.patch,dx/4,(dy+band.top*sh)/4,sw/4,band.height*sh/4,(a.mx||0)*W,(band.top+(a.my||0))*H,W,band.height*H)
  }
  if(view==='binary'||view==='isolate'){
   for(const a of items)if(!a.gone&&[2,3,5,7].includes(a.k)){
    paint(a)
   }
   ctx.globalCompositeOperation='source-in'
   if(view==='isolate')ctx.drawImage(window.clipActive?layer.source:video,0,0,W,H)
   else {ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H)}
   ctx.globalCompositeOperation='destination-over'
   ctx.fillStyle='#000';ctx.fillRect(0,0,W,H)
   ctx.restore();return
  }
  ctx.globalAlpha=.56
  if(mask&&view!=='boxes')for(const a of items){
   if(!a.gone)paint(a)
  }
  ctx.restore();line()
  ctx.save();ctx.font='bold '+Math.max(15,Math.round(W/32))+'px sans-serif';ctx.lineWidth=2
  const tag=Math.max(21,Math.round(W/24))
  const placed=[]
  for(const a of items){
   if(a.gone)continue
   const x=(m?1-(a.r-dx)/sw:(a.x-dx)/sw)*W+(m?-1:1)*(a.mx||0)*W,y=(a.y-dy)*H/sh+(a.my||0)*H
   ctx.strokeStyle=a.tentative?"#ffd05a":a.color;ctx.strokeRect(x,y,(a.r-a.x)*W/sw,(a.b-a.y)*H/sh)
   const title=(a.tentative?(a.secondLook?"≈+ ":"≈ "):"")+(a.k>=80?factoryNames[a.k-80]:traffic.plate(a.id)||labels[a.k])+' #'+a.id+' '+Math.round(a.score*100)+'%',width=ctx.measureText(title).width+10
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
 // Allow one detector interval after delivery, bounded even if inference stalls.
 function expired(now,start,end){
  return now-start>850 || now-end>Math.min(460,Math.max(120,(end-start)*1.3+45))
 }
 // A pose proposal never confirms itself. Match visible torso anchors to an
 // independently classified person on the same captured image.
 let humanNet,humanGeneration=0,previousHuman=null,humanNote='Человек не подтверждён'
 function resetHuman(){
  humanGeneration++;previousHuman=null;humanNote='Человек не подтверждён'
  delete stableTracks.poseLandmarks
 }
 function torso(p){
  if(!p||p.length<33)return null
  const good=v=>v&&Number.isFinite(v.x)&&Number.isFinite(v.y)&&v.x>=0&&v.x<=1&&v.y>=0&&v.y<=1&&(v.visibility??1)>=.55
  const core=[11,12,23,24].map(i=>p[i]).filter(good)
  if(core.length<2||p.filter(good).length<7)return null
  if(![11,12].some(i=>good(p[i])))return null
  if(![23,24].some(i=>good(p[i]))&&![0,2,5,7,8].some(i=>good(p[i])))return null
  if(!core.some(a=>core.some(b=>Math.hypot(a.x-b.x,a.y-b.y)>.035)))return null
  return core
 }
 function personBoxes(data,n,dx,dy,sw,sh){
  const boxes=[]
  for(let i=0;i<n;i++){
   const score=data[4*n+i]
   if(!(score>=.42))continue
   let winner=true
   for(let j=5;j<84;j++)if(data[j*n+i]>score){winner=false;break}
   if(!winner)continue
   const x=(data[i]-dx)/sw,y=(data[n+i]-dy)/sh,w=data[2*n+i]/sw,h=data[3*n+i]/sh
   if(w>0&&h>0)boxes.push({x:x-w/2,y:y-h/2,r:x+w/2,b:y+h/2,score})
  }
  return boxes.sort((a,b)=>b.score-a.score)
 }
 function matchHuman(core,boxes){
  return boxes.find(a=>core.every(p=>p.x>=a.x-.02&&p.x<=a.r+.02&&p.y>=a.y-.02&&p.y<=a.b+.02))
 }
 function confirmHuman(box,t){
  const ok=box&&previousHuman&&t>previousHuman.t&&t-previousHuman.t<800&&iou(box,previousHuman.box)>.28
  previousHuman=box?{box,t}:null
  humanNote=ok?'Человек подтверждён':box?'Проверяю человека…':'Человек не подтверждён'
  return !!ok
 }
 async function verifyHuman(p,source,t){
  const core=torso(p),generation=humanGeneration
  if(!core){confirmHuman(null,t);return false}
  const w=source.videoWidth||source.width,h=source.videoHeight||source.height
  let [width,height]=shape(320,w,h,true)
  const key=width+'x'+height
  let input=surface(width,height),g=input.getContext('2d')
  let scale=Math.min(width/w,height/h),sw=w*scale,sh=h*scale,dx=(width-sw)/2,dy=(height-sh)/2
  g.fillStyle='#727272';g.fillRect(0,0,width,height);g.drawImage(source,dx,dy,sw,sh)
  if(!humanNet||humanNet.key!==key){
   humanNote='Загрузка проверки человека…'
   const old=humanNet
   const entry={key,promise:timeout(init(320,width,height),45000,'Проверка человека недоступна')}
   humanNet=entry
   old?.promise.then(m=>m.session.release?.()).catch(()=>{})
   entry.promise.catch(()=>{if(humanNet===entry)humanNet=null})
  }
  const net=await humanNet.promise
  if(generation!==humanGeneration)return false
  if(net.width!==width||net.height!==height){
   // Compact session creation fell back to square input. Preserve the same frame.
   const saved=input,oldX=dx,oldY=dy,oldW=sw,oldH=sh
   width=net.width;height=net.height
   scale=Math.min(width/w,height/h);sw=w*scale;sh=h*scale;dx=(width-sw)/2;dy=(height-sh)/2
   input=surface(width,height);g=input.getContext('2d')
   g.fillStyle='#727272';g.fillRect(0,0,width,height)
   g.drawImage(saved,oldX,oldY,oldW,oldH,dx,dy,sw,sh)
  }
  const rgba=g.getImageData(0,0,width,height).data,n=width*height,tensor=new Float32Array(3*n)
  for(let i=0;i<n;i++)for(let j=0;j<3;j++)tensor[i+j*n]=rgba[4*i+j]/255
  const out=await timeout(net.session.run({images:new ort.Tensor('float32',tensor,[1,3,height,width])}),12000,'Проверка человека не ответила')
  if(generation!==humanGeneration)return false
  const boxes=personBoxes(out.output0.data,21*n/1024,dx,dy,sw,sh)
  return confirmHuman(matchHuman(core,boxes),t)
 }
 return {roadBand,remapRoad,cameraState,checkBackground,verifyHuman,resetHuman,torso,matchHuman,personBoxes,confirmHuman,humanStatus:()=>humanNote,draw,reset,decode,run,motion,reliable,follow,expired,resolution,sceneChanged,shape,frameKey,detectorRate}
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
window.resetVision=()=>{sceneVision.resetHuman();sceneVision.reset();resetWorkout()}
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
 // Never complete a repetition with another subject after a large lateral jump.
 const shoulders=[p[11],p[12]].filter(Boolean)
 if(shoulders.length===2){
  const center=(p[11].x+p[12].x)/2/W,old=workout.anchor
  if(old&&(Math.abs(old.center-center)>.21||t-old.t>550||t<old.t)){
   rep={count:rep.count}
   delete workout.baseline
   for(const v of Object.values(workout.positions))v.on=false
  }
  workout.anchor={center,t}
 }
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
function jointChange(rows){
 const end=rows.at(-1)
 if(!end)return ''
 for(let i=rows.length-2;i>=0;i--){
  const row=rows[i],age=end.t-row.t
  if(age>650||row.mode!==end.mode)return ''
  if(age<260)continue
  const delta=end.angles.map((a,j)=>Number.isFinite(a)&&Number.isFinite(row.angles[j])?Math.abs(a-row.angles[j]):null).filter(Number.isFinite)
  if(delta.length<2)return ''
  return Math.max(...delta)>=15?'Углы меняются':'Углы стабильны'
 }
 return ''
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
   const {points:overlay,estimated}=forecast(p.map((q,i)=>({...q,visibility:raw[i].visibility})),t)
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
 }else {
  displaySpace(null)
  label=(mode==='body'?'':label+' · ')+sceneVision.humanStatus()
 }
 if(['auto','squat','push'].includes(mode)){
  const event=workout.events.at(-1)
  const active=valid&&t-rep.time<350
  const hint=active?(rep.side==='push'?'Упор на руках':'На ногах'):'Поиск позы'
  $('workout').hidden=false
  $('workout').textContent=(mode==='auto'?positionText()+' · ':'')+hint+' · '+totals()+(event?' · Последний повтор '+(event.duration_ms/1000).toFixed(1)+' с · минимум '+event.min_angle+'°':'')
 }
 ctx.fillStyle='#06121de0';ctx.fillRect(10,10,Math.min(W-20,330),36);ctx.fillStyle='white';ctx.font='bold 17px sans-serif'
 ctx.fillText(label,18,34,W-36);ctx.restore();info.textContent=valid?[label,jointChange(historyPose)].filter(Boolean).join(' · '):label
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
 URL.revokeObjectURL(clipURL);clipURL=null;window.clipActive=false;$('detectSize').disabled=false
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
 window.clearPoseLog();window.clipActive=true;$('detectSize').disabled=true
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
   info.textContent=roomMode?'Загрузка модели объектов…':factoryMode?'Загрузка модели склада…':'Загрузка детектора транспорта…'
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
    info.textContent='Кадр '+(i+1)+' из '+frames+(roomMode?' · Люди и предметы':factoryMode?' · Склад':' · '+traffic.summary())
   }
   info.textContent=$('status').textContent=roomMode?'Готово · весь кадр · обработано кадров '+frames:factoryMode?'Готово · склад · обработано кадров '+frames:'Готово · '+traffic.summary()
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
   if(!await sceneVision.verifyHuman(frame,video,i*100))frame=null
   if(token!==session)return
   if(frame?.length)detected++
   if(frame?.length){
    storeTrack('poseLandmarks',frame,i*100)
    Object.assign(stableTracks.poseLandmarks,{raw:frame,world})
   }else{delete stableTracks.poseLandmarks;memory=[]}
   draw({poseLandmarks:stableTracks.poseLandmarks?.points})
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

let roomBoxes=false
const quickModes={qBoxes:'boxes',qMasks:'masks',qBody:'body',qCars:'cars',qHands:'hands',qTrack:'track',qDepot:'warehouse',qOff:'off'}
function syncQuick(){
 const selected=mode!=='objects'?mode:factoryMode?'warehouse':roomMode?(roomBoxes?'boxes':'masks'):'cars'
 for(const [id,key] of Object.entries(quickModes))$(id).setAttribute?.('aria-pressed',String(selected===key))
}
for(const [id,key] of Object.entries(quickModes))$(id).onclick=()=>{
 if(window.clipActive){$('clipInfo').textContent='Закрой видео перед сменой режима';$('clipInfo').scrollIntoView?.();return}
 if(key==='boxes'||key==='masks'){
  if(mode==='objects'&&roomMode&&roomBoxes!==(key==='boxes')){
   roomBoxes=key==='boxes'
   syncQuick()
   if(!running)window.updateCarsUI()
   return
  }
  selectCars('room',key==='boxes')
 }else if(key==='cars'||key==='warehouse')selectCars(key==='warehouse')
 else{factoryMode=roomMode=false;setMode(key)}
}
syncQuick()
const defaultTitle=$('introTitle').textContent,defaultText=$('introText').textContent
window.updateCarsUI=()=>{
 syncQuick()
 const active=mode==='objects'
 $('warehouseNote').hidden=!(active&&factoryMode)
 $('roadControls').hidden=factoryMode||roomMode
 $('room').textContent=active&&roomMode?'Люди и предметы · перезапустить':'Люди и предметы · весь кадр'
 $('gate').hidden=!active||factoryMode||roomMode
 $('warehouse').textContent=active&&factoryMode?'Склад · перезапустить':'Склад · коробки, погрузчики, СИЗ'
 $('cars').textContent=active&&!factoryMode&&!roomMode?'Машины · перезапустить детектор':'Машины · включить распознавание'
 $('viewTools').hidden=!active
 $('carsHUD').hidden=!active
 $('carsHUD').textContent=running?'Запускаю детектор…':'Режим машин · включи камеру или выбери файл ниже'
 $('introTitle').textContent=active?'Транспорт · 0.5.0':defaultTitle
 if(!active)$('introTitle').textContent=({body:'Скелет · суставы и углы',hands:'Кисти и жесты',off:'Без меток',track:'Точки лица и тела'})[mode]||defaultTitle
 $('introText').textContent=active?'Для парковки и дальних машин выбери «Дальний план». Жёлтая линия считает проезды при неподвижной камере.':defaultText
 $('start').textContent=active?'Включить камеру для машин':'Включить камеру'
 if(active&&roomMode){
  $('introTitle').textContent=roomBoxes?'Объекты · рамки':'Объекты · цветные маски'
  $('introText').textContent='Анализ всего кадра. Для коробок и погрузчиков выбери «Склад».'
  $('start').textContent='Включить камеру'
  $('carsHUD').textContent='Весь кадр · камера или видеофайл'
 }
 if(active&&factoryMode){
  $('introTitle').textContent='Склад · 0.5.0'
  $('introText').textContent='Наведи камеру на коробки или технику. Первая загрузка модели около 12 МБ.'
  $('start').textContent='Включить камеру склада'
  $('carsHUD').textContent='Склад · камера или видеофайл'
 }
}
function selectCars(depot=false,boxes=false){
 if(window.clipActive){$('carsHUD').hidden=false;$('carsHUD').textContent='Сначала закрой видео';return}
 roomBoxes=boxes
 roomMode=depot==="room"
 factoryMode=depot===true
 if(!running){facing='environment';$('mirror').checked=false}
 setMode('objects')
}
$('detectSize').onchange=()=>{
 if(!window.clipActive&&mode==='objects'){
  sceneVision.reset()
  $('carsHUD').textContent=running?'Переключаю детализацию…':'Настройки применены'
 }
}
$('room').onclick=()=>selectCars('room')
if(window.location?.hash==='#room')selectCars('room')
$('cars').onclick=()=>selectCars(false)
$('warehouse').onclick=()=>selectCars(true)
if(window.location?.hash==='#warehouse')selectCars(true)
if(window.location?.hash==='#cars')selectCars()
if(window.location?.hash==='#drive'){$('detectSize').value='drive';selectCars()}
if(window.location?.hash==='#parking'){$('detectSize').value='640';selectCars()}
window.addEventListener('hashchange',()=>{if(window.location?.hash==='#room'){selectCars('room');return}if(window.location?.hash==='#drive'&&!window.clipActive){$('detectSize').value='drive';selectCars();return}if(window.location?.hash==='#parking'&&!window.clipActive){$('detectSize').value='640';selectCars();return}if(['#cars','#warehouse'].includes(window.location?.hash))selectCars(window.location.hash==='#warehouse')})

$('carView').onchange=$('lineVisible').onchange=()=>{
 if(mode==='objects'&&window.clipActive&&running)draw({})
}

// Store-only ZIP, UTF-8 filenames, no upload or remote script required.
function datasetZip(entries){
 const parts=[],directory=[],encoder=new TextEncoder()
 let offset=0,size=0
 for(const [name,bytes] of entries){
  const n=encoder.encode(name),data=typeof bytes==='string'?encoder.encode(bytes):bytes
  let crc=-1
  for(const byte of data){
   crc^=byte
   for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
  }
  const header=new Uint8Array(30),v=new DataView(header.buffer)
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,2048,true)
  v.setUint16(12,33,true);v.setUint32(14,~crc,true)
  v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,n.length,true)
  const record=new Uint8Array(46),d=new DataView(record.buffer)
  d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);record.set(header.subarray(4),6);d.setUint32(42,offset,true)
  parts.push(header,n,data);directory.push(record,n)
  offset+=30+n.length+data.length;size+=46+n.length
 }
 const end=new Uint8Array(22),v=new DataView(end.buffer)
 v.setUint32(0,0x06054b50,true);v.setUint16(8,entries.length,true);v.setUint16(10,entries.length,true)
 v.setUint32(12,size,true);v.setUint32(16,offset,true)
 return new Blob([...parts,...directory,end],{type:'application/zip'})
}
function sampleRect(a,b){
 const w=Math.abs(a.x-b.x),h=Math.abs(a.y-b.y)
 return w<.015||h<.015?null:[(a.x+b.x)/2,(a.y+b.y)/2,w,h]
}
function sampleDifferent(a,b){
 if(!b)return true
 let delta=0
 for(let i=0;i<a.length;i+=4){
  delta+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])
 }
 return delta*4/(a.length*3)>=15
}
function setupVideoSamples(capture){
 const clip=$('sampleVideo'),file=$('sampleMovie'),next=$('sampleNext'),take=$('sampleTake'),note=$('videoNote')
 let src,version=0,searching=false
 const history=[]
 function lock(value){
  searching=value
  next.disabled=take.disabled=value
  clip.controls=!value
 }
 file.onchange=()=>{
  const f=file.files[0];if(!f)return
  version++;clip.pause()
  if(src)URL.revokeObjectURL(src)
  src=URL.createObjectURL(f);history.length=0
  $('videoEditor').hidden=false
  note.textContent='Открываю видео…'
  lock(true);clip.src=src;clip.load()
 }
 clip.onloadedmetadata=()=>{
  if(!Number.isFinite(clip.duration)||clip.duration<=0){note.textContent='Не удалось определить длительность';return}
  lock(false);note.textContent='Выбери момент или найди отличающийся кадр'
 }
 clip.onerror=()=>{lock(true);note.textContent='Браузер не открыл видео. Попробуй MP4 с H.264.'}
 function signature(){
  const c=document.createElement('canvas');c.width=24;c.height=18
  const g=c.getContext('2d');g.drawImage(clip,0,0,24,18)
  return g.getImageData(0,0,24,18).data
 }
 function pick(){
  clip.pause()
  if(clip.readyState<2||clip.seeking){note.textContent='Дождись загрузки кадра';return}
  if(capture(clip,clip.videoWidth,clip.videoHeight)){
   history.push(signature());if(history.length>50)history.shift()
   note.textContent='Кадр '+clip.currentTime.toFixed(2)+' с · разметь и сохрани ниже'
  }
 }
 take.onclick=pick
 next.onclick=async()=>{
  if(searching)return
  const token=version
  clip.pause();lock(true)
  try{
   const step=Math.max(.5,clip.duration/120)
   const start=clip.currentTime
   for(let i=1;i<=120&&start+i*step<clip.duration;i++){
    note.textContent='Сравниваю кадры · '+(start+i*step).toFixed(1)+' с'
    await new Promise((ok,bad)=>{
     const timer=setTimeout(()=>done(false),8000)
     function done(success){
      clearTimeout(timer);clip.removeEventListener('seeked',ready);clip.removeEventListener('emptied',cancel)
      if(success)ok();else bad(Error('Видео не отвечает'))
     }
     function ready(){done(true)}
     function cancel(){done(false)}
     clip.addEventListener('seeked',ready);clip.addEventListener('emptied',cancel)
     clip.currentTime=start+i*step
    })
    if(token!==version)return
    const sig=signature()
    if(history.every(prev=>sampleDifferent(sig,prev))){pick();return}
   }
   note.textContent='До конца ролика новых сцен не найдено. Можно перемотать вручную.'
  }catch(e){if(token===version)note.textContent='Не удалось прочитать кадр. Перемотай вручную.'}
  finally{if(token===version&&!clip.error)lock(false)}
 }
}
function setupSamples(){
 const canvas=$('sampleCanvas'),g=canvas.getContext?.('2d'),status=$('sampleStatus'),samples=[]
 let photo,boxes=[],start
 function paint(extra){
  g.drawImage(photo,0,0);g.strokeStyle='#00ffc5';g.lineWidth=Math.max(2,canvas.width/240)
  for(const [x,y,w,h] of extra?[...boxes,extra]:boxes)g.strokeRect((x-w/2)*canvas.width,(y-h/2)*canvas.height,w*canvas.width,h*canvas.height)
 }
 function capture(src,w,h){
  if(!w||!h){status.textContent='Сначала включи камеру';return}
  if(photo&&!confirm('Заменить несохранённый кадр?'))return
  const k=Math.min(1,1280/Math.max(w,h))
  photo=document.createElement('canvas')
  canvas.width=photo.width=Math.round(k*w);canvas.height=photo.height=Math.round(k*h)
  photo.getContext('2d').drawImage(src,0,0,photo.width,photo.height)
  boxes=[];start=null;$('sampleEditor').hidden=false;paint();status.textContent='Обведи коробки или подтверди их отсутствие'
  return true
 }
 setupVideoSamples(capture)
 $('sampleCamera').onclick=()=>{
  if(!running||demo||video.readyState<2){status.textContent='Включи камеру или выбери фото';return}
  capture(video,video.videoWidth,video.videoHeight)
 }
 $('sampleFile').onchange=async e=>{
  const file=e.target.files[0];if(!file)return
  const url=URL.createObjectURL(file)
  try{const img=new Image();img.src=url;await img.decode();capture(img,img.naturalWidth,img.naturalHeight)}
  catch{status.textContent='Не удалось прочитать фото. Попробуй JPEG.'}
  finally{URL.revokeObjectURL(url);e.target.value=''}
 }
 function point(e){
  const r=canvas.getBoundingClientRect()
  return {x:clamp((e.clientX-r.left)/r.width,0,1),y:clamp((e.clientY-r.top)/r.height,0,1)}
 }
 canvas.onpointerdown=e=>{if(e.isPrimary){canvas.setPointerCapture(e.pointerId);start=point(e)}}
 canvas.onpointermove=e=>{if(start&&e.isPrimary)paint(sampleRect(start,point(e)))}
 canvas.onpointercancel=()=>{start=null;paint()}
 canvas.onpointerup=e=>{
  if(!start||!e.isPrimary)return
  const rect=sampleRect(start,point(e));start=null
  if(rect)boxes.push(rect)
  paint();status.textContent='Рамок · '+boxes.length
 }
 $('undoBox').onclick=()=>{boxes.pop();paint();status.textContent='Рамок · '+boxes.length}
 function update(){
  $('exportBoxes').disabled=$('removeSample').disabled=!samples.length
  $('exportBoxes').textContent='Скачать ZIP · '+samples.length
  status.textContent='Сохранено в памяти вкладки · '+samples.length+' из 50. Скачай архив до закрытия.'
 }
 function save(negative){
  if(samples.length>=50){status.textContent='Лимит 50 кадров. Скачай архив и перезагрузи страницу.';return}
  if(negative&&boxes.length){status.textContent='Сначала убери рамки';return}
  if(!negative&&!boxes.length){status.textContent='Сначала обведи коробку';return}
  const jpeg=photo.toDataURL('image/jpeg',.92).split(',')[1]
  samples.push([Uint8Array.from(atob(jpeg),c=>c.charCodeAt(0)),boxes.map(r=>'0 '+r.map(x=>x.toFixed(7)).join(' ')).join('\n')])
  photo=null;start=null;$('sampleEditor').hidden=true;update()
 }
 $('saveBoxes').onclick=()=>save(false)
 $('noBoxes').onclick=()=>save(true)
 $('removeSample').onclick=()=>{samples.pop();update()}
 $('exportBoxes').onclick=()=>{
  const files=[['classes.txt','box\n']]
  samples.forEach(([jpg,label],i)=>files.push(['images/'+i+'.jpg',jpg],['labels/'+i+'.txt',label]))
  const link=document.createElement('a')
  link.download='boxes-'+Date.now()+'.zip';link.href=URL.createObjectURL(datasetZip(files));link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),60000)
 }
}
setupSamples()

async function laptopZip(){
 const files=['start-laptop.cmd','laptop.py','LAPTOP.md']
 return datasetZip(await Promise.all(files.map(async name=>{
  const r=await fetch('./'+name+'?v=cpu2')
  if(!r.ok)throw Error(name)
  const data=await r.text()
  if(!data.startsWith({'start-laptop.cmd':'@echo off','laptop.py':'"""Local CPU','LAPTOP.md':'# Hedin'}[name]))throw Error(name)
  return [name,data.replace(/\r?\n/g,'\r\n')]
 })))
}
if($('getPC'))$('getPC').onclick=async function(){
 this.disabled=true
 this.textContent='Собираю архив…'
 try{
  download(await laptopZip(),'HedinVision-PC.zip')
  this.textContent='Скачать ещё раз · Windows'
 }catch{this.textContent='Не удалось скачать · повторить'}
 finally{this.disabled=false}
}
