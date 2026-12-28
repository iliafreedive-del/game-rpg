const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'index.html'),'utf8');
const src = html.match(/<script>([\s\S]*?)<\/script>/)[1];
function harness(opts={}) {
  let now=0, callbacks=[], downloads=[], streams=[], drawCalls=[], recorders=[], models=[], timers=new Map(), timerId=0;
  const cls=()=>({values:new Set(),toggle(k,v){if(v)this.values.add(k);else this.values.delete(k)},add(k){this.values.add(k)},remove(k){this.values.delete(k)}});
  const mk=id=>({id,value:({size:'40',power:'85',follow:'manual'})[id]||'',checked:['mirror','trail'].includes(id),classList:cls(),textContent:'',disabled:false,hidden:false,style:{}});
  const elements=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],mk(m[1])]));
  function trackStream(){const track={stopped:false,stop(){this.stopped=true}};const s={track,getTracks:()=>[track]};streams.push(s);return s}
  const ctx=new Proxy({createLinearGradient:()=>({addColorStop(){}})}, {get(target,key){if(!(key in target))target[key]=(...args)=>{drawCalls.push([key,...args])};return target[key]},set(target,key,value){target[key]=value;return true}});
  Object.assign(elements.canvas,{width:960,height:600,getContext:()=>ctx,getBoundingClientRect:()=>({width:960,height:600,left:0,top:0}),setPointerCapture(){},captureStream:trackStream,toBlob(cb){cb(new Blob(['png'],{type:'image/png'}))}});
  Object.assign(elements.video,{videoWidth:960,videoHeight:600,readyState:2,currentTime:0,play:async()=>{}});
  class Model {
    constructor(){this.active=false;this.sends=0;models.push(this)}
    setOptions(){}
    onResults(fn){this.result=fn}
    async send(){if(this.active)throw Error('Concurrent send');this.active=true;this.sends++;try{if(opts.sendGate)await opts.sendGate();if(opts.modelError)throw Error('model failed');this.result({image:{},faceLandmarks:null})}finally{this.active=false}}
  }
  class Recorder {
    static isTypeSupported(t){return t=== 'video/webm'}
    constructor(stream,arg){this.stream=stream;this.mimeType=arg?.mimeType;this.state='inactive';recorders.push(this)}
    start(){this.state='recording'}
    stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['clip'])});if(opts.deferRecordStop)opts.deferRecordStop.push(()=>this.onstop?.());else this.onstop?.()}
  }
  const doc={getElementById:id=>elements[id],querySelectorAll:()=>[],body:{appendChild(){}},head:{appendChild(el){el.onerror?.()}},createElement:tag=>tag==='canvas'?{...elements.canvas}:({download:'',href:'',click(){downloads.push(this.download)},remove(){}})};
  const window={Holistic:opts.noModel?undefined:Model,MediaRecorder:Recorder,addEventListener(){}};
  const getUserMedia=async()=>{if(opts.denied){let e=Error('denied');e.name='NotAllowedError';throw e}return trackStream()};
  const sandbox={document:doc,window,Holistic:Model,MediaRecorder:Recorder,navigator:{mediaDevices:opts.noMedia?null:{getUserMedia}},performance:{now:()=>now},requestAnimationFrame:fn=>{callbacks.push(fn)},console,Math,Blob,URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},setTimeout:(fn,delay)=>{const id=++timerId;timers.set(id,{fn,delay});return id},clearTimeout:id=>timers.delete(id)};
  vm.createContext(sandbox);vm.runInContext(src,sandbox);
  const evalIn=code=>vm.runInContext(code,sandbox);
  async function frame(t=600){now=t;const batch=callbacks;callbacks=[];elements.video.currentTime++;for(const fn of batch)await fn(t);await new Promise(r=>setImmediate(r))}
  const settle=()=>new Promise(r=>setImmediate(r));
  return {elements,evalIn,frame,settle,downloads,streams,drawCalls,recorders,models,expire:ms=>{for(const [id,t] of timers)if(t.delay===ms){timers.delete(id);t.fn()}}};
}
test('all required controls are present and wired',()=>{const h=harness();for(const id of ['start','demo','camera','flip','shot','record','add','reset','modes'])assert.equal(typeof h.elements[id].onclick,'function',id)});
test('demo starts, renders one face and two hands, stops without camera',async()=>{const h=harness();await h.elements.demo.onclick();await h.frame();assert.equal(h.elements.state.textContent,'Демо');assert.equal(h.elements.faceCount.textContent,1);assert.equal(h.elements.handsCount.textContent,2);assert.equal(h.streams.length,0);await h.elements.camera.onclick();assert.equal(h.elements.state.textContent,'Ожидание');await h.frame(1200);assert.equal(h.elements.faceCount.textContent,'0')});
test('four effect modes draw nonempty output',async()=>{const h=harness();await h.elements.demo.onclick();for(const [i,m] of ['window','full','track','off'].entries()){h.elements.modes.onclick({target:{dataset:{mode:m}}});const before=h.drawCalls.length;await h.frame(600+i*600);assert.ok(h.drawCalls.length>before,m);assert.equal(h.evalIn('mode'),m)}});
test('windows are limited to three and reset',()=>{const h=harness();for(let i=0;i<5;i++)h.elements.add.onclick();assert.equal(h.evalIn('windows.length'),3);h.elements.reset.onclick();assert.equal(h.evalIn('windows.length'),1);assert.equal(h.elements.follow.value,'manual')});
test('touch dragging moves window and disables follow',async()=>{const h=harness();await h.elements.demo.onclick();await h.frame();h.elements.follow.value='face';h.elements.canvas.onpointerdown({clientX:480,clientY:258,pointerId:1});h.elements.canvas.onpointermove({clientX:600,clientY:340});h.elements.canvas.onpointerup();assert.ok(h.evalIn('windows[0].x')>.6);assert.equal(h.elements.follow.value,'manual')});
test('automatic follow and mirror update coordinates',async()=>{const h=harness();await h.elements.demo.onclick();h.elements.follow.value='hand';await h.frame(600);assert.notEqual(h.evalIn('windows[0].x'),.5);assert.equal(h.evalIn('xy({x:.25,y:.5}).x'),720);h.elements.mirror.checked=false;assert.equal(h.evalIn('xy({x:.25,y:.5}).x'),240)});
test('PNG screenshot creates a download',async()=>{const h=harness();await h.elements.demo.onclick();h.elements.shot.onclick();assert.match(h.downloads[0],/\.png$/)});
test('recording exports and releases canvas capture stream',async()=>{const h=harness();await h.elements.demo.onclick();h.elements.record.onclick();assert.equal(h.recorders[0].state,'recording');h.elements.record.onclick();assert.match(h.downloads[0],/\.webm$/);assert.equal(h.streams[0].track.stopped,true)});
test('camera permission denial shows error and resets UI',async()=>{const h=harness({denied:true});await h.elements.start.onclick();assert.match(h.elements.status.textContent,/не предоставлен/i);assert.equal(h.elements.state.textContent,'Ожидание');assert.equal(h.elements.start.disabled,false)});
test('insecure or unsupported browser gets explanatory message',async()=>{const h=harness({noMedia:true});await h.elements.start.onclick();assert.match(h.elements.status.textContent,/HTTPS/);assert.equal(h.elements.state.textContent,'Ожидание')});
test('missing ML model preserves raw video and offers retry',async()=>{const h=harness({noModel:true});await h.elements.start.onclick();await h.settle();assert.match(h.elements.status.textContent,/MediaPipe/);assert.equal(h.streams[0].track.stopped,false);assert.equal(h.elements.retry.hidden,false);assert.equal(h.elements.state.textContent,'Live')});
test('camera starts, processes frames and explicitly stops the stream',async()=>{const h=harness();await h.elements.start.onclick();await h.settle();await h.frame();assert.equal(h.elements.state.textContent,'Live');assert.ok(h.models[0].sends>=2);await h.elements.camera.onclick();assert.equal(h.streams[0].track.stopped,true);assert.equal(h.elements.state.textContent,'Ожидание')});
test('model error preserves camera and reports failure',async()=>{const h=harness({modelError:true});await h.elements.start.onclick();await h.settle();assert.match(h.elements.status.textContent,/распознавание недоступно/);assert.equal(h.streams[0].track.stopped,false);assert.equal(h.elements.retry.hidden,false)});
test('switching camera while previous inference is running never calls model concurrently',async()=>{let release;const gate=new Promise(r=>release=r);let first=true;const h=harness({sendGate:()=>{if(first){first=false;return gate}}});await h.elements.start.onclick();await h.settle();h.elements.flip.onclick();await h.settle();release();await h.settle();await h.frame(600);assert.equal(h.elements.state.textContent,'Live');assert.doesNotMatch(h.elements.status.textContent,/Concurrent send/);assert.equal(h.streams[0].track.stopped,true)});

test('native inline video is visible independent of a pending model',async()=>{const h=harness({sendGate:()=>new Promise(()=>{})});await h.elements.start.onclick();await h.settle();assert.ok(h.elements.video.classList.values.has('live'));assert.match(html,/<video id="video" muted autoplay playsinline webkit-playsinline/);assert.doesNotMatch(html,/<video[^>]*hidden/);await h.frame(600);assert.equal(h.elements.state.textContent,'Live');assert.equal(h.elements.resolution.textContent,'960 × 600');assert.equal(h.streams[0].track.stopped,false)});
test('stalled model times out, video stays live and retry is enabled',async()=>{const h=harness({sendGate:()=>new Promise(()=>{})});await h.elements.start.onclick();await h.settle();h.expire(35000);await h.settle();assert.equal(h.elements.state.textContent,'Live');assert.equal(h.elements.retry.hidden,false);assert.match(h.elements.status.textContent,/не ответила вовремя/);assert.equal(h.streams[0].track.stopped,false);await h.frame(600);assert.equal(h.elements.resolution.textContent,'960 × 600')});
test('camera capture cleanly stops and clears native video',async()=>{const h=harness();await h.elements.start.onclick();await h.settle();await h.elements.camera.onclick();assert.equal(h.elements.video.srcObject,null);assert.equal(h.elements.video.classList.values.has('live'),false);assert.equal(h.streams[0].track.stopped,true)});

function pinch(h,x,y,closed){const a=Array.from({length:21},()=>({x,y}));a[0]={x,y:y+.13};a[9]={x,y:y-.03};a[4]={x:x-.005,y};a[8]={x:x+(closed?.005:.11),y};return {[h+'HandLandmarks']:a}}
test('air pinch draws a free-form rectangle and release fixes it',()=>{const h=harness();h.evalIn("updateGesture("+JSON.stringify(pinch('right',.25,.25,true))+",100);updateGesture("+JSON.stringify(pinch('right',.25,.25,true))+",140)");assert.equal(h.evalIn('gesture.hand'),'right');for(let i=0;i<5;i++)h.evalIn("updateGesture("+JSON.stringify(pinch('right',.65,.65,true))+",180+"+i+"*40)");for(let i=0;i<2;i++)h.evalIn("updateGesture("+JSON.stringify(pinch('right',.65,.65,false))+",500+"+i+"*40)");assert.equal(h.evalIn('windows.length'),1);assert.ok(h.evalIn('windows[0].w')>.3);assert.ok(h.evalIn('windows[0].h')>.3);assert.equal(h.evalIn('gesture.hand'),null)});
test('lost hand cancels unfinished gesture instead of saving it',()=>{const h=harness();const r=JSON.stringify(pinch('left',.4,.4,true));h.evalIn('updateGesture('+r+',0);updateGesture('+r+',50);updateGesture({},800)');assert.equal(h.evalIn('gesture.draft'),null);assert.equal(h.evalIn('windows[0].w'),undefined)});
test('gestures can be switched off',()=>{const h=harness();h.elements.gestureToggle.onclick();const r=JSON.stringify(pinch('right',.4,.4,true));h.evalIn('updateGesture('+r+',0);updateGesture('+r+',50)');assert.equal(h.evalIn('gesture.hand'),null);assert.equal(h.evalIn('gesturesOn'),false)});
test('finger draw on touchscreen creates a rectangle of arbitrary aspect',async()=>{const h=harness();await h.elements.demo.onclick();await h.frame();h.elements.canvas.onpointerdown({clientX:40,clientY:40,pointerId:1});h.elements.canvas.onpointermove({clientX:350,clientY:150});h.elements.canvas.onpointerup();assert.ok(h.evalIn('windows[0].w')>.3);assert.ok(h.evalIn('windows[0].h')>.15);assert.ok(h.evalIn('rect(windows[0]).w/rect(windows[0]).h')>2)});
