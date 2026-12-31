// Detect sustained dark side bars in portrait screen recordings.
function cameraArea(g,w,h){
 if(h<1.8*w)return null
 const data=g.getImageData(0,0,w,h).data
 const dark=(x,y)=>{
  const i=4*(w*y+x)
  return Math.max(data[i],data[i+1],data[i+2])<36
 }
 let best,start=-1
 for(let y=0;y<=h;y++){
  let valid=y<h
  for(const f of [.02,.06,.94,.98])if(!dark(Math.floor(w*f),y))valid=false
  if(valid&&start<0)start=y
  if(!valid&&start>=0){
   if(!best||y-start>best.height)best={y:start,height:y-start}
   start=-1
  }
 }
 if(!best||best.height<w*.65)return null
 const edge=dir=>{
  for(let i=0;i<w*.3;i++){
   let lit=0
   for(let j=1;j<40;j++)if(!dark(dir?i:w-1-i,best.y+Math.floor(best.height*j/40)))lit++
   if(lit>=12)return i
  }
  return 0
 }
 const x=edge(true),right=edge(false)
 if(x<.06*w||Math.abs(x-right)>.04*w)return null
 const bright=y=>{
  let lit=0
  for(let i=x;i<w-right;i+=4)if(!dark(i,y))lit++
  return lit>(w-x-right)*.1
 }
 let top=best.y,end=top+best.height
 while(top<end&&!bright(top))top++
 while(end>top&&!bright(end-1))end--
 return end-top>w*.65?{x,y:top,width:w-x-right,height:end-top}:null
}
function shelfBoxes(rows,w,h){
 const kept=[]
 for(const a of [...rows].sort((a,b)=>b.score-a.score)){
  const {xmin,ymin,xmax,ymax}=a.box
  const x=Math.max(0,xmin),y=Math.max(0,ymin),r=Math.min(w,xmax),b=Math.min(h,ymax)
  const width=r-x,height=b-y,area=width*height
  if(width<8||height<8||area>w*h*.45||width/height<.45||width/height>3)continue
  if(kept.some(k=>{
   const overlap=Math.max(0,Math.min(r,k.r)-Math.max(x,k.x))*Math.max(0,Math.min(b,k.b)-Math.max(y,k.y))
   return overlap/(area+k.area-overlap)>.45
  }))continue
  kept.push({x,y,r,b,area,target:a.target,score:a.score})
 }
 return kept.filter(k=>k.target&&k.score>=.10).slice(0,12)
}
if(typeof document!=='undefined'){
 const el=id=>document.getElementById(id)
 const file=el('shelfFile'),shot=el('shelfShot'),canvas=el('shelfPreview'),status=el('shelfStatus'),cancel=el('shelfStop')
 let worker,timer,epoch=0
 function end(message){
  epoch++;worker?.terminate();worker=null;clearTimeout(timer)
  shot.disabled=file.disabled=false;cancel.hidden=true;status.textContent=message
 }
 function scan(src,w,h){
  if(!w||!h)return end('Сначала включи камеру или выбери фото')
  const k=Math.min(1,1600/Math.max(w,h))
  canvas.width=Math.round(w*k);canvas.height=Math.round(h*k)
  const g=canvas.getContext('2d')
  g.drawImage(src,0,0,canvas.width,canvas.height)
  canvas.hidden=false
  const area=cameraArea(g,canvas.width,canvas.height)
  if(area){
   const crop=g.getImageData(area.x,area.y,area.width,area.height)
   canvas.width=area.width;canvas.height=area.height;g.putImageData(crop,0,0)
  }
  const frame=g.getImageData(0,0,canvas.width,canvas.height)
  status.textContent='Подготовка модели…'
  shot.disabled=file.disabled=true;cancel.hidden=false
  const id=++epoch
  worker=new Worker('shelf-worker.js?v=042',{type:'module'})
  timer=setTimeout(()=>end('Истекло время ожидания. Проверь интернет и повтори.'),180000)
  worker.onerror=()=>end('Модель не запустилась. Проверь сеть и доступную память.')
  worker.onmessage=({data})=>{
   if(id!==epoch)return
   if(data.error)return end('Ошибка анализа · '+data.error)
   if(data.note){status.textContent=data.note;return}
   const boxes=shelfBoxes(data.result,canvas.width,canvas.height)
   g.strokeStyle='#ffcb54';g.lineWidth=Math.max(2,canvas.width/200)
   for(const a of boxes)g.strokeRect(a.x,a.y,a.r-a.x,a.b-a.y)
   end(boxes.length?'Возможные коробки · '+boxes.length+' · проверь жёлтые рамки':'Не нашёл коробок. Попробуй снять крупнее.')
  }
  worker.postMessage({pixels:frame.data,width:frame.width,height:frame.height},[frame.data.buffer])
 }
 cancel.onclick=()=>end('Остановлено')
 shot.onclick=()=>{
  const v=el('video')
  if(!v.srcObject&& !v.currentSrc)return end('Включи камеру или выбери фото')
  try{scan(v,v.videoWidth,v.videoHeight)}catch{end('Не удалось обработать кадр')}
 }
 file.onchange=async()=>{
  const f=file.files[0];if(!f)return
  const url=URL.createObjectURL(f),img=new Image(),id=++epoch
  file.disabled=shot.disabled=true
  try{img.src=url;await img.decode();if(id===epoch)scan(img,img.naturalWidth,img.naturalHeight)}
  catch{if(id===epoch||!worker)end('Не удалось открыть снимок или запустить анализ')}
  finally{URL.revokeObjectURL(url);file.value=''}
 }
 addEventListener('pagehide',()=>{if(worker)end('Остановлено')})
}
