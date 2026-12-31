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
  const mk=id=>({id,value:({size:'40',power:'85',follow:'manual'})[id]||'',checked:['trail'].includes(id),classList:cls(),textContent:'',disabled:false,hidden:false,style:{}});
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
  class HandModel {constructor(){this.sends=0}setOptions(){}initialize(){return Promise.resolve()}onResults(fn){this.result=fn}async send(){this.sends++;const points=Array.from({length:21},(_,i)=>({x:.3+i*.003,y:.4+i*.002}));points[0]={x:.3,y:.55};points[9]={x:.3,y:.36};this.result({multiHandLandmarks:[points]})}close(){}}const window={Holistic:opts.noModel?undefined:Model,Hands:opts.dedicated?HandModel:undefined,MediaRecorder:Recorder,addEventListener(){}};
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
test('automatic follow and mirror update coordinates',async()=>{const h=harness();await h.elements.demo.onclick();h.elements.follow.value='hand';await h.frame(600);assert.notEqual(h.evalIn('windows[0].x'),.5);h.elements.mirror.checked=true;assert.equal(h.evalIn('xy({x:.25,y:.5}).x'),720);h.elements.mirror.checked=false;assert.equal(h.evalIn('xy({x:.25,y:.5}).x'),240)});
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
test('lost hand cancels unfinished gesture instead of saving it',()=>{const h=harness();const r=JSON.stringify(pinch('left',.4,.4,true));h.evalIn('updateGesture('+r+',0);updateGesture('+r+',50);updateGesture({},2000)');assert.equal(h.evalIn('gesture.draft'),null);assert.equal(h.evalIn('windows[0].w'),undefined)});
test('gestures can be switched off',()=>{const h=harness();h.elements.gestureToggle.onclick();const r=JSON.stringify(pinch('right',.4,.4,true));h.evalIn('updateGesture('+r+',0);updateGesture('+r+',50)');assert.equal(h.evalIn('gesture.hand'),null);assert.equal(h.evalIn('gesturesOn'),false)});
test('finger draw on touchscreen creates a rectangle of arbitrary aspect',async()=>{const h=harness();await h.elements.demo.onclick();await h.frame();h.elements.canvas.onpointerdown({clientX:40,clientY:40,pointerId:1});h.elements.canvas.onpointermove({clientX:350,clientY:150});h.elements.canvas.onpointerup();assert.ok(h.evalIn('windows[0].w')>.3);assert.ok(h.evalIn('windows[0].h')>.15);assert.ok(h.evalIn('rect(windows[0]).w/rect(windows[0]).h')>2)});

test('jaw expression uses dedicated jaw score; head turn uses 3D eye depth',()=>{const h=harness();const result=h.evalIn('(()=>{let f=demoData(0).faceLandmarks;f[13]={x:.5,y:.43};f[14]={x:.5,y:.43};let c=facePose(f,{jaw:0});f[14].y+=.035;let o=facePose(f,{jaw:.65});f[33].z=-.1;f[263].z=.1;let r=facePose(f);return {closed:c.open,open:o.open,yaw:r.yaw}})()');assert.equal(result.closed,0);assert.ok(result.open>.4);assert.ok(Math.abs(result.yaw)>.25)});
test('short hand dropout does not cancel pinch, then same hand resumes drawing',()=>{const h=harness();let a=JSON.stringify(pinch('right',.3,.3,true)),b=JSON.stringify(pinch('right',.6,.6,true));h.evalIn('updateGesture('+a+',100);updateGesture('+a+',160);updateGesture({},600);updateGesture({},1000)');assert.equal(h.evalIn('gesture.hand'),'right');h.evalIn('updateGesture('+b+',1100)');assert.ok(h.evalIn('gesture.draft.b.y')>.45)});
test('single noisy open-finger frame does not finish a gesture',()=>{const h=harness();const start=JSON.stringify(pinch('right',.25,.25,true)),end=JSON.stringify(pinch('right',.65,.65,true)),opened=JSON.stringify(pinch('right',.65,.65,false));h.evalIn('updateGesture('+start+',100);updateGesture('+start+',150);updateGesture('+end+',220);updateGesture('+opened+',280);updateGesture('+end+',330)');assert.equal(h.evalIn('gesture.hand'),'right');assert.equal(h.evalIn('gesture.release'),0)});
test('landmark smoothing and hold hide single-frame tracking loss',()=>{const h=harness();const q=h.evalIn('(()=>{let a=demoData(0).leftHandLandmarks;storeTrack("leftHandLandmarks",a,100);let b=a.map(p=>({...p,x:p.x+.01}));storeTrack("leftHandLandmarks",b,160);let smoothed=currentFrame(160).leftHandLandmarks[0].x;return {smoothed,raw:b[0].x,old:a[0].x,held:!!currentFrame(430).leftHandLandmarks,expired:!!currentFrame(700).leftHandLandmarks}})()');assert.ok(q.smoothed>q.old&&q.smoothed<q.raw);assert.equal(q.held,true);assert.equal(q.expired,false)});
test('label change during an air gesture uses nearest hand',()=>{const h=harness();const a=JSON.stringify(pinch('right',.4,.4,true)),b=JSON.stringify(pinch('left',.42,.42,true));h.evalIn('updateGesture('+a+',100);updateGesture('+a+',150);updateGesture('+b+',220)');assert.equal(h.evalIn('gesture.hand'),'left');assert.notEqual(h.evalIn('gesture.draft'),null)});
test('valid draft survives extended hand loss by saving the window',()=>{const h=harness();const a=JSON.stringify(pinch('right',.2,.2,true)),b=JSON.stringify(pinch('right',.65,.65,true));h.evalIn('updateGesture('+a+',0);updateGesture('+a+',50);updateGesture('+b+',120);updateGesture('+b+',180);updateGesture({},2200)');assert.equal(h.evalIn('gesture.hand'),null);assert.ok(h.evalIn('windows[0].w')>.3);assert.ok(h.evalIn('windows[0].h')>.3)});

test('yaw changes view with hysteresis and no double-exposure blend',()=>{const h=harness();assert.equal(h.evalIn("chooseSkullView(.35,'front')"),'front');assert.equal(h.evalIn("chooseSkullView(.45,'front')"),'three');assert.equal(h.evalIn("chooseSkullView(.35,'three')"),'three');assert.equal(h.evalIn("chooseSkullView(1.2,'three')"),'side');assert.equal(h.evalIn("chooseSkullView(.97,'side')"),'side')});

test('dedicated hand tracker supplies landmarks when holistic misses hands',async()=>{const h=harness({dedicated:true});await h.elements.start.onclick();await h.settle();await h.frame(600);await h.frame(1300);await h.frame(1500);await h.frame(1700);assert.ok(h.evalIn('handModel?.sends')>0);assert.ok(h.evalIn('!!currentFrame(1700).leftHandLandmarks||!!currentFrame(1700).rightHandLandmarks'));await h.elements.camera.onclick();assert.equal(h.evalIn('handModel'),null)});

test('skull scales proportionally when face moves toward and away from camera',()=>{const h=harness();const q=h.evalIn('(()=>{const f=demoData(0).faceLandmarks,g=skullGeometry("front",facePose(f));const smaller=f.map(p=>({...p,x:.5+(p.x-.5)*.55,y:.35+(p.y-.35)*.55,z:p.z*.55}));const g2=skullGeometry("front",facePose(smaller));return {width:g2.w/g.w,height:(g2.bottomY-g2.topY)/(g.bottomY-g.topY)}})()');assert.ok(Math.abs(q.width-.55)<.03);assert.ok(Math.abs(q.height-.55)<.03)});
test('front and turned skull register upper teeth precisely to upper lip',()=>{const h=harness();for(const name of ['front','three','side']){const q=h.evalIn('(()=>{const p=facePose(demoData(0).faceLandmarks);p.yaw=1.1;const g=skullGeometry("'+name+'",p);return d(g.world(g.ref.mouth,.78),p.upper)})()');assert.ok(q<2,name+' '+q)}});
test('turned skull extends behind visible eye toward ear, not forward of nose',()=>{const h=harness();const q=h.evalIn('(()=>{let p=facePose(demoData(0).faceLandmarks);p.yaw=-1.2;let g=skullGeometry("side",p);return {eye:g.eye.x,ear:g.world(g.ref.ear,.65).x,mouth:g.world(g.ref.mouth,.78).x}})()');assert.ok(q.ear>q.eye&&q.ear>q.mouth)});
test('sudden scale change tracks immediately instead of leaving a stale chin',()=>{const h=harness();const q=h.evalIn('(()=>{const a=demoData(0).faceLandmarks,b=a.map(p=>({...p,x:.5+(p.x-.5)*.6,y:.35+(p.y-.35)*.6})),c=smoothPoints(a,b,.30);return d(c[152],b[152])/d(a[152],b[152])})()');assert.ok(q<.1)});
test('render cervical spine as seven connected vertebrae',()=>{const h=harness();h.evalIn('cervicalSpine(facePose(demoData(0).faceLandmarks),"front",null)');assert.ok(h.drawCalls.filter(c=>c[0]==='createLinearGradient').length===0);assert.equal(h.drawCalls.filter(c=>c[0]==='translate').length,7)});
test('confirmed hand absence removes old bones independently of gesture draft',()=>{const h=harness();const a=JSON.stringify(pinch('right',.3,.3,true));h.evalIn('freshHands('+a+',100);freshHands('+a+',150);freshHands({},250);freshHands({},400)');assert.equal(h.evalIn('!!currentFrame(400).rightHandLandmarks'),false);assert.equal(h.evalIn('gesture.hand'),'right')});

test('smile with visible teeth does not open a stationary mandible',()=>{const h=harness();const q=h.evalIn('(()=>{let f=demoData(0).faceLandmarks;f[13].y=.44;f[14].y=.44;jawMotion(f,null,true);f[14].y+=.028;f[61].x-=.015;f[291].x+=.015;return {fallback:jawMotion(f,null),model:jawMotion(f,{jaw:.11,smile:.85}),real:jawMotion(f,{jaw:.79,smile:.65})}})()');assert.equal(q.fallback,0);assert.equal(q.model,0);assert.ok(q.real>.7)});
test('fallback opens only when chin moves and mouth opens together',()=>{const h=harness();const q=h.evalIn('(()=>{const f=demoData(0).faceLandmarks;f[14]={...f[13]};jawMotion(f,null,true);f[14].y+=.045;f[152].y+=.055;return jawMotion(f,null)})()');assert.ok(q>.25)});
test('rolling face in plane does not invent yaw or flip eye identity',()=>{const h=harness();const q=h.evalIn('(()=>{const f=demoData(0).faceLandmarks;const roll=1.65,c=Math.cos(roll),s=Math.sin(roll);const z=f.map(p=>{let x=(p.x-.5)*W,y=(p.y-.35)*H;return {...p,x:.5+(x*c-y*s)/W,y:.35+(x*s+y*c)/H}});let a=facePose(f),b=facePose(z);return {roll:Math.abs(b.roll),yaw:b.yaw-a.yaw}})()');assert.ok(q.roll>1.5);assert.ok(Math.abs(q.yaw)<.16)});
test('neck has seven segments, skull and torso endpoints stay attached under extreme tilt',()=>{const h=harness();const q=h.evalIn('(()=>{let p=facePose(demoData(0).faceLandmarks,{jaw:0});p.roll=1.1;const body=Array.from({length:33},()=>({x:.5,y:.65,visibility:1}));body[11]={x:.32,y:.68,visibility:1};body[12]={x:.68,y:.61,visibility:1};body[23]={x:.4,y:.97,visibility:1};body[24]={x:.6,y:.97,visibility:1};const n=neckRig(p,"front",body);return {count:n.joints.length,start:d(n.joints[0],n.root),end:d(n.joints[7],torsoRig(body).inlet),segments:n.joints.slice(1).map((a,i)=>d(a,n.joints[i]))}})()');assert.equal(q.count,8);assert.ok(q.start<.001&&q.end<.001);assert.ok(q.segments.every(x=>x>0))});
test('hand has 8 carpals, 5 metacarpals and 14 phalanges, two in thumb',()=>{const h=harness();const q=h.evalIn('(()=>{let r=handRig(demoData(0).leftHandLandmarks);return {carpals:r.carpals.length,meta:r.bones.filter(b=>b.kind==="meta").length,phal:r.bones.filter(b=>b.kind!=="meta").length,thumb:r.bones.filter(b=>b.finger===0&&b.kind!=="meta").length,tips:r.bones.filter(b=>b.kind==="tip").length}})()');assert.deepEqual(JSON.parse(JSON.stringify(q)),{carpals:8,meta:5,phal:14,thumb:2,tips:5})});
test('distal phalanges stop inside fingertips, use two forearm bones',()=>{const h=harness();const q=h.evalIn('(()=>{let f=demoData(0).leftHandLandmarks,r=handRig(f);let tip=r.bones.find(b=>b.finger===1&&b.kind==="tip");return d(tip.b,pt(f,8))})()');assert.ok(q>0);h.evalIn('(()=>{let b=Array.from({length:33},()=>({x:.5,y:.5,visibility:1}));b[13]={x:.2,y:.4};b[15]={x:.35,y:.65};drawLimb(b,13,15)})()');assert.equal(h.drawCalls.filter(c=>c[0]==='translate').length,2)});
test('brief face dropout follows fresh pose rotation and position, not stale face',()=>{const h=harness();const q=h.evalIn('(()=>{let f=demoData(0).faceLandmarks,from={x:.5,y:.35,dx:.13,dy:0},to={x:.59,y:.4,dx:0,dy:.13};let p=predictFace(f,from,to);return {x:p[33].x,y:p[33].y,rotation:p[33].y-p[263].y}})()');assert.ok(Math.abs(q.x-.59)<.02);assert.ok(Math.abs(q.rotation)>.1)});
test('tiny accidental air rectangle is discarded after tracking loss',()=>{const h=harness();const a=JSON.stringify(pinch('right',.3,.3,true)),b=JSON.stringify(pinch('right',.37,.37,true));h.evalIn('updateGesture('+a+',0);updateGesture('+a+',50);updateGesture('+b+',100);updateGesture('+b+',150);updateGesture({},2200)');assert.equal(h.evalIn('windows[0].w'),undefined)});
test('face model scores are parsed independently for jaw and smile',()=>{const h=harness();let x=h.evalIn('expressionScores([{categoryName:"jawOpen",score:.03},{categoryName:"mouthSmileLeft",score:.91},{categoryName:"mouthSmileRight",score:.83}])');assert.equal(x.jaw,.03);assert.equal(x.smile,.91)});
test('dedicated face task updates face and expression and falls back on inference failure',()=>{const h=harness();h.evalIn('faceModel={detectForVideo:()=>({faceLandmarks:[demoData(0).faceLandmarks],faceBlendshapes:[{categories:[{categoryName:"jawOpen",score:.04},{categoryName:"mouthSmileLeft",score:.85}]}]}),close(){}};runFaceTask(100)');assert.equal(h.evalIn('currentFrame(100).expression.jaw'),.04);assert.equal(h.evalIn('facePose(currentFrame(100).faceLandmarks,currentFrame(100).expression).open'),0);h.evalIn('faceModel.detectForVideo=()=>{throw Error("GPU failed")};runFaceTask(200)');assert.equal(h.evalIn('faceModel'),null);assert.equal(h.evalIn('faceFailed'),true)});
test('finger flexion follows actual PIP and DIP joints rather than a fixed straight chain',()=>{const h=harness();const q=h.evalIn('(()=>{let f=demoData(0).leftHandLandmarks;f[6].x+=.045;f[7].x+=.07;f[7].y+=.035;f[8].y+=.08;let r=handRig(f),p=r.bones.filter(b=>b.finger===1&&b.kind!=="meta");return [d(p[0].b,pt(f,6)),d(p[1].a,pt(f,6)),d(p[1].b,pt(f,7)),d(p[2].a,pt(f,7))]})()');assert.ok(q.every(x=>x<.0001))});
test('neck connects to identical thorax inlet in left and right profile',()=>{const h=harness();const q=h.evalIn('(()=>{const p=facePose(demoData(0).faceLandmarks,{jaw:0});let body=Array.from({length:33},()=>({x:.5,y:.65,visibility:1}));body[11]={x:.3,y:.66};body[12]={x:.7,y:.64};p.yaw=-1.3;let a=neckRig(p,"side",body);p.yaw=1.3;let b=neckRig(p,"side",body);return d(a.end,b.end)})()');assert.ok(q<.001)});
test('neutral calibration rejects smile and resets with stream',()=>{let h=harness();h.evalIn('samples=[];let f=demoData(0).faceLandmarks;f[14]=f[13];learnNeutral(f,{smile:.8})');assert.equal(h.evalIn('samples.length'),0);h.evalIn('for(let i=0;i<12;i++)learnNeutral(f,{jaw:.04})');assert.ok(h.evalIn('calibration.chin>0'));h.evalIn('resetTracks()');assert.equal(h.evalIn('calibration'),null)});
test('mesh projects depth and keeps both joint centers',()=>{const h=harness();assert.ok(h.evalIn('(()=>{const b={a:{x:1,y:2},b:{x:6,y:12},r:4,z:0,dz:22};let r=meshRings(b);return d(mid(r[0][0],r[0][8]),b.a)<.001&&d(mid(r.at(-1)[0],r.at(-1)[8]),b.b)<.001&&r[0][4].x!==1})()'))});
test('hands mode draws two labelled hands and no face overlay',async()=>{
 const h=harness();await h.elements.demo.onclick();h.evalIn("setMode('hands')")
 const n=h.drawCalls.length;await h.frame(650)
 assert.equal(h.drawCalls.slice(n).filter(c=>c[0]==='ellipse').length,42)
 assert.equal(h.drawCalls.slice(n).filter(c=>c[0]==='strokeRect').length,2)
})
test('palm and OK gesture survive scaling and mirroring',()=>{
 const h=harness()
 h.evalIn('const palm=demoData(0).leftHandLandmarks')
 assert.equal(h.evalIn('handShape(palm).label'),'Ладонь')
 assert.equal(h.evalIn('handShape(palm.map(p=>({x:1-p.x*.6,y:p.y*.6}))).label'),'Ладонь')
 assert.equal(h.evalIn('palm[4]={...palm[8]};handShape(palm).label'),'ОК')
})
test('track identity persists across detector order reversal and crossing',()=>{
 const h=harness()
 h.evalIn(`function shifted(x){return demoData(0).leftHandLandmarks.map(p=>({...p,x:p.x+x-.22}))}
 freshHands({leftHandLandmarks:shifted(.4),rightHandLandmarks:shifted(.6),sides:['Левая','Правая']},100)
 freshHands({leftHandLandmarks:shifted(.46),rightHandLandmarks:shifted(.54),sides:['Левая','Правая']},150)
 freshHands({leftHandLandmarks:shifted(.47),rightHandLandmarks:shifted(.53),sides:['Правая','Левая']},200)`)
 assert.equal(h.evalIn('stableTracks.leftHandLandmarks.side'),'Левая')
 assert.ok(h.evalIn('currentFrame(200).leftHandLandmarks[0].x')>.5)
})
test('tips overlapping in projection but far apart in depth do not start a pinch',()=>{
 const h=harness(),raw=pinch('left',.4,.4,true)
 raw.leftHandLandmarks[8].z=-.25
 for(const t of [50,100,150])h.evalIn('updateGesture('+JSON.stringify(raw)+','+t+')')
 assert.equal(h.evalIn('gesture.hand'),null)
})
test('a single changed gesture sample cannot replace a stable label',()=>{
 const h=harness()
 h.evalIn(`const hand=demoData(0).leftHandLandmarks;freshHands({leftHandLandmarks:hand},100);hand[4]={...hand[8]};freshHands({leftHandLandmarks:hand},150)`)
 assert.equal(h.evalIn('stableTracks.leftHandLandmarks.label'),'Ладонь')
})
test('folded fingers distinguish fist and V',()=>{
 const h=harness()
 h.evalIn(`const hand=demoData(0).leftHandLandmarks
 function fold(i){hand[i+2]={...hand[i]};hand[i+3]={...hand[i],y:hand[i].y+.02}}
 fold(13);fold(17);hand[4]={...hand[9]}`)
 assert.equal(h.evalIn('handShape(hand).label'),'Победа')
 assert.equal(h.evalIn('fold(5);fold(9);handShape(hand).label'),'Кулак')
})
function visionHarness(){
 const h=harness()
 h.evalIn(fs.readFileSync(path.join(__dirname,'vision.js'),'utf8'))
 return h
}
test('overlapping cars suppress duplicates, preserve IDs and allow other classes',()=>{
 const h=visionHarness()
 h.evalIn(`function boxes(offset){
 const a=new Float32Array(116*8400)
 for(let i=0;i<3;i++){a[i]=100+i+offset;a[8400+i]=150;a[16800+i]=a[25200+i]=50;a[(i===2?4:6)*8400+i]=.9}
 return sceneVision.decode(a).map(x=>x.id).join(',')}`)
 assert.equal(h.evalIn('boxes(0)'),'1,2')
 assert.equal(h.evalIn('boxes(5)'),'1,2')
 assert.equal(h.evalIn('boxes(100)'),'3,4')
})
test('repeat requires high low high, consistent side and fresh samples',()=>{
 const h=visionHarness()
 h.evalIn('function pair(a,t,s=0){sampleRep(a,t,s);sampleRep(a,t+90,s)}')
 assert.equal(h.evalIn('pair(90,0);pair(170,300);pair(130,500);pair(170,700);rep.count'),0)
 assert.equal(h.evalIn('pair(90,900);pair(170,1200);rep.count'),1)
 assert.equal(h.evalIn('pair(90,1500);pair(170,2500);pair(90,2800);pair(170,3100,1);rep.count'),1)
})
test('front pushup tracks both arms without visible feet and keeps count through loss',()=>{
 const h=visionHarness()
 h.evalIn(`W=480;H=640;mode='push';window.clipActive=true
 function pose(t,down){
 const p=Array.from({length:33},()=>({x:0,y:0,visibility:0}))
 for(let s=0;s<2;s++){
 const x=s?.65:.35
 p[11+s]={x,y:down?.62:.4,visibility:1}
 p[13+s]={x:down?x+(s?.13:-.13):x,y:down?.71:.6,visibility:1}
 p[15+s]={x,y:.8,visibility:1}
 p[23+s]={x,y:.54,visibility:1}
 }
 stableTracks.poseLandmarks={at:t,raw:p};drawSport({poseLandmarks:p})
 }
 pose(100);pose(200);pose(400,true);pose(500,true);pose(800);pose(900);drawSport({})`)
 assert.equal(h.evalIn('rep.count'),1)
 assert.match(h.elements.sportInfo.textContent,/1/)
})
test('clip export uses sample times, ignores duplicate renders and clears history',()=>{
 const h=visionHarness()
 h.evalIn("window.clipActive=true;mode='body';const raw=Array.from({length:33},()=>({x:.5,y:.5,visibility:1}));stableTracks.poseLandmarks={at:200,raw};drawSport({poseLandmarks:raw});drawSport({poseLandmarks:raw})")
 assert.equal(h.evalIn('historyPose.length'),1)
 assert.equal(h.evalIn('historyPose[0].t'),200)
 h.elements.poseCSV.onclick();h.elements.poseJSON.onclick()
 assert.equal(h.downloads.length,2)
 h.elements.zeroRep.onclick()
 assert.equal(h.evalIn('historyPose.length'),0)
})
test('auto mode counts a mixed set and exports its event log',()=>{
 const h=visionHarness()
 h.evalIn(`W=480;H=640;mode='auto';window.clipActive=true
 function exercise(kind,t,low){
 const points=Array.from({length:33},()=>({x:0,y:0,visibility:0}))
 for(let s=0;s<2;s++){
 const x=s?.65:.35,dx=s?.13:-.13
 const coords=kind==='push'
 ?[[11,x,low?.62:.4],[13,low?x+dx:x,low?.71:.6],[15,x,.8],[23,x,.54],[27,x,.74]]
 :[[11,x,low?.4:.2],[15,x,.35],[23,x,low?.65:.45],[25,low?x+dx:x,low?.74:.67],[27,x,.87]]
 for(const [i,x1,y] of coords)points[i+s]={x:x1,y,visibility:1}
 }
 stableTracks.poseLandmarks={at:t,raw:points};drawSport({poseLandmarks:points})
 }
 function set(k,t){[0,0,1,1,1,0,0].forEach((v,i)=>exercise(k,t+i*100,v))}
 set('squat',0);set('push',800);set('push',1600)`)
 assert.equal(h.evalIn('workout.squat'),1)
 assert.equal(h.evalIn('workout.push'),2)
 assert.equal(h.evalIn('workout.events.every(e=>e.duration_ms===400&&e.min_angle<115)'),true)
 h.elements.eventLog.onclick()
 assert.equal(h.downloads.length,1)
 h.elements.zeroRep.onclick()
 assert.equal(h.evalIn('workout.events.length'),0)
 assert.equal(h.elements.eventLog.hidden,true)
})
test('loss, long holds and changing exercise halfway never complete a cycle',()=>{
 const h=visionHarness()
 h.evalIn(`function phase(a,t,k='push'){sampleRep(a,t,k);sampleRep(a,t+80,k)}
 phase(170,0);phase(90,200);phase(175,500,'squat')
 phase(90,700,'squat');phase(170,2000,'squat')
 for(let i=0;i<30;i++)phase(90,2300+i*400,'squat')
 phase(175,14400,'squat')`)
 assert.equal(h.evalIn('rep.count'),0)
})

// Optional end-to-end replay of local hedin.py outputs. No personal data in Git.
if(process.env.HEDIN_PUSH_LOG && process.env.HEDIN_SQUAT_LOG){
 for(const mirror of [true,false])test('mixed workout replay, mirror='+mirror,()=>{
  const h=visionHarness()
  h.evalIn('W=480;H=640;mode="auto";window.clipActive=true')
  h.elements.mirror.checked=mirror
  let offset=0
  for(const file of [process.env.HEDIN_PUSH_LOG,process.env.HEDIN_SQUAT_LOG]){
   let last=0
   for(const line of fs.readFileSync(file,'utf8').trim().split('\n')){
    const {seconds,points,world}=JSON.parse(line)
    last=Math.round(seconds*1000)
    if(!points.length)continue
    const raw=points.map(([x,y,z,visibility])=>({x,y,z,visibility}))
    h.evalIn('stableTracks.poseLandmarks={at:'+(offset+last)+',world:'+JSON.stringify(world.map(([x,y,z])=>({x,y,z})))+',raw:'+JSON.stringify(raw)+'};drawSport({poseLandmarks:stableTracks.poseLandmarks.raw})')
   }
   offset+=last+100
  }
  assert.equal(h.evalIn('workout.events.map(e=>e.kind).join(",")'),[...Array(7).fill('push'),...Array(5).fill('squat')].join(','))
 })
}
test('3D angles and angular speeds require visible landmarks on each side',()=>{
 const h=visionHarness()
 h.evalIn(`const raw=Array.from({length:33},()=>({visibility:1}))
 const xyz=raw.map(()=>({x:0,y:0,z:0}))
 xyz[11].x=xyz[12].x=1;xyz[15].z=1;xyz[16].x=-1
 const first=spatialPose(raw,poseWorld({za:xyz}),0)
 xyz[15]={x:-1,y:0,z:0};raw[16].visibility=.1
 const next=spatialPose(raw,xyz,200,{t:0,spatial:first})`)
 assert.equal(h.evalIn('first.delta[0]'),90)
 assert.equal(h.evalIn('next.speed[0]'),450)
 assert.equal(h.evalIn('next.delta[0]'),null)
 assert.equal(h.evalIn('next.degrees[1]'),null)
 assert.equal(h.evalIn('angle3([0,0,0],[0,0,0],[1,1,1])'),null)
})
test('forecast is bounded, expires, resets and does not change source data',()=>{
 const h=visionHarness()
 h.evalIn(`forecast([{x:.2,y:.4}],0);forecast([{x:.3,y:.4}],100)
 const hidden=[{x:0,y:0,visibility:.01}], result=forecast(hidden,250)`)
 assert.equal(h.evalIn('result.estimated[0]'),0)
 assert.ok(h.evalIn('result.points[0].x>.30&&result.points[0].x<=.345'))
 assert.equal(h.evalIn('hidden[0].x'),0)
 assert.equal(h.evalIn('forecast(hidden,301).points[0]'),null)
 assert.equal(h.evalIn('resetWorkout();forecast(hidden,180).points[0]'),null)
})
test('clip review scrubs recorded 3D samples without changing count',()=>{
 const h=visionHarness()
 h.evalIn(`window.clipActive=true;mode="body";const raw=Array.from({length:33},()=>({x:.5,y:.5,z:0,visibility:1}))
 for(const at of [100,700]){stableTracks.poseLandmarks={at,raw,world:raw};drawSport({poseLandmarks:raw})}
 finishReview()`)
 assert.match(h.elements.reviewTime.textContent,/0\.7/)
 h.elements.reviewAt.value='0';h.elements.reviewAt.oninput()
 h.elements.yaw.oninput()
 assert.match(h.elements.reviewTime.textContent,/0\.1/)
 assert.equal(h.evalIn('historyPose.length'),2)
 h.elements.spaceCSV.onclick()
 assert.equal(h.downloads.length,1)
 h.elements.zeroRep.onclick()
 assert.equal(h.elements.reviewBar.hidden,true)
})
test('frontal squat with wrists near ankles and nearly straight projected knees',()=>{
 const h=visionHarness()
 h.evalIn(`W=480;H=640;mode='auto'
 function frontal(t,low){
 const p=Array(33).fill(null)
 for(const i of [0,1]){
 const x=i?.60:.40
 for(const [j,y] of [[11,low?.49:.25],[13,low?.64:.38],[15,low?.79:.51],[23,low?.69:.48],[25,low?.78:.67],[27,.84]])p[j+i]={x,y,visibility:1}
 }
 analyzePose(p,t,mode)
 }
 `)
 h.evalIn('[0,0,0,1,1,1,1,1,0,0,0].forEach((v,i)=>frontal(i*100,v))')
 assert.equal(h.evalIn('workout.squat'),1)
 assert.equal(h.evalIn('workout.push'),0)
 assert.equal(h.evalIn('workout.positions.reach.count'),1)
})
test('video selection and missing file provide feedback',async()=>{
 const h=visionHarness(),e=h.elements
 await e.analyzeClip.onclick()
 assert.match(e.clipInfo.textContent,/Выбери файл/)
 e.clip.files=[{}]
 e.clip.onchange()
 assert.match(e.clipInfo.textContent,/Файл выбран/)
})
test('clip button reports startup and recovers after failure',async()=>{
 const h=visionHarness(),e=h.elements
 e.clip.files=[{}]
 e.clipProgress.removeAttribute=()=>{}
 h.evalIn('stop=async()=>{throw Error("startup failed")}')
 const pending=e.analyzeClip.onclick()
 assert.equal(e.analyzeClip.disabled,true)
 assert.match(e.analyzeClip.textContent,/Открываю/)
 await pending
 assert.match(e.clipInfo.textContent,/startup failed/)
 assert.equal(e.analyzeClip.disabled,false)
 assert.equal(e.clip.disabled,false)
})
test('gate counts crossings in both directions, ignores jitter and lost tracks',()=>{
 const h=visionHarness()
 h.evalIn('const car={id:1,k:2};[.2,.49,.51,.6,.62,.48,.32].forEach((y,i)=>traffic.observe(car,y,i,i));traffic.observe(car,.7,10,10)')
 assert.match(h.evalIn('traffic.summary()'),/Проездов 2 · вниз 1 · вверх 1/)
 h.elements.gateReset.onclick()
 assert.match(h.evalIn('traffic.summary()'),/Проездов 0/)
})
test('plate requires agreement and retroactively updates crossing',()=>{
 const h=visionHarness()
 h.evalIn('const a={id:2,k:7},s=traffic.observe(a,.3,1,1);traffic.observe(a,.7,2,2);const v=traffic.normalize("A123 BC 124");traffic.vote(s,v)')
 assert.match(h.elements.gateList.textContent,/не прочитан/)
 h.evalIn('traffic.vote(s,v)')
 assert.match(h.elements.gateList.textContent,/А123ВС124/)
 assert.equal(h.evalIn('traffic.normalize("INVALID")'),'')
})
test('cars link selects rear camera without starting pose detection',async()=>{
 const h=harness()
 h.evalIn("window.location={hash:'#cars'}")
 h.evalIn(fs.readFileSync(path.join(__dirname,'vision.js'),'utf8'))
 assert.equal(h.evalIn('mode'),'objects')
 assert.equal(h.evalIn('facing'),'environment')
 assert.equal(h.elements.mirror.checked,false)
 assert.equal(h.elements.carsHUD.hidden,false)
 await h.elements.start.onclick()
 assert.equal(h.evalIn('trackingActive'),false)
 h.evalIn("setMode('body')")
 assert.equal(h.elements.carsHUD.hidden,true)
 assert.equal(h.evalIn('trackingActive'),true)
})
test('transport monitor resets and never counts a render as inference',()=>{
 const h=visionHarness()
 h.evalIn("selectCars();demo=true;sceneVision.draw();sceneVision.draw()")
 assert.equal(h.elements.viewTools.hidden,false)
 assert.match(h.elements.inference.textContent,/Жду первый кадр/)
 h.evalIn("setMode('body')")
 assert.equal(h.elements.viewTools.hidden,true)
})
test('person requires confirmation and confidence',()=>{
 const {reliable}=visionHarness().evalIn('sceneVision')
 assert.equal(reliable({k:0,hits:1,score:.98}),false)
 assert.equal(reliable({k:0,hits:5,score:.73}),false)
 assert.equal(reliable({k:0,hits:3,strong:3,score:.91}),true)
})
test('mask follows translation and rejects a removed object',()=>{
 const {motion}=visionHarness().evalIn('sceneVision')
 const p=new Uint8Array(16384),q=p.slice()
 for(let i=34;i<64;i++)for(let j=40;j<70;j++)p[i*128+j]=q[(i-2)*128+j+4]=190
 const a={x:30,y:24,r:80,b:74}
 const d=motion(p,q,a)
 assert.ok(Math.abs(d.x-4)<=1&&Math.abs(d.y+2)<=1)
 assert.ok(motion(p,q.fill(0),a).error>26)
})
test('weak jacket matches do not count as three strong person frames',()=>{
 const h=visionHarness()
 assert.equal(h.evalIn(`(()=>{
  const a=new Float32Array(116*8400)
  a[0]=a[8400]=180;a[16800]=a[25200]=90
  return [.48,.52,.89,.91,.92,.79,.51].map(v=>{
    a[33600]=v
    return +sceneVision.decode(a)[0].confirmed
  }).join('')
 })()`),'0000110')
})
test('follow dampens jitter, suppresses persistent mismatches and rejects cuts',()=>{
 const {follow}=visionHarness().evalIn('sceneVision')
 const a={}
 follow(a,{x:0,y:0,error:0});follow(a,{x:1,y:0,error:2})
 assert.ok(a.mx>0&&a.mx<1/128)
 follow(a,{x:0,y:0,error:25});assert.ok(!a.gone)
 follow(a,{x:0,y:0,error:25});assert.ok(a.gone)
 const b={}
 follow(b,{x:0,y:0,error:60});assert.ok(b.gone)
})
test('rectangles alone cannot emit package labels',()=>{
 const src=fs.readFileSync(path.join(__dirname,'vision.js'),'utf8')
 assert.doesNotMatch(src,/cartons\(|Коробка\?/)
})
test('vehicle ID follows motion through a missed detection',()=>{
 const h=visionHarness()
 assert.equal(h.evalIn(`(()=>{
  function cars(xs){
   const t=new Float32Array(116*8400)
   xs.forEach((x,i)=>{t[i]=x;t[8400+i]=150;t[16800+i]=t[25200+i]=60;t[50400+i]=.95-i*.05})
   return sceneVision.decode(t).map(a=>a.id).join(',')
  }
  return [cars([100,300]),cars([126,274]),cars([248]),cars([222,178])].join('|')
 })()`),'1,2|1,2|2|2,1')
})
test('box annotation handles reverse drag and rejects taps',()=>{
 const h=visionHarness()
 assert.equal(h.evalIn('JSON.stringify(sampleRect({x:.75,y:1},{x:.25,y:0}))'),'[0.5,0.5,0.5,1]')
 assert.equal(h.evalIn('sampleRect({x:0,y:0},{x:0,y:0})'),null)
})
test('video samples skip small changes and accept distinct scenes',()=>{
 const h=visionHarness()
 const different=h.evalIn('sampleDifferent')
 const p=new Uint8Array([0,5,8,255])
 assert.equal(different(p,null),true)
 assert.equal(different(p,new Uint8Array([5,6,9,255])),false)
 assert.equal(different(p,new Uint8Array([80,30,18,255])),true)
})
test('300 ms inference covers next detection but expires on stall',()=>{
 const {expired}=visionHarness().evalIn('sceneVision')
 assert.equal(expired(645,0,300),false)
 assert.equal(expired(800,0,300),true)
 assert.equal(expired(900,0,760),true)
 assert.equal(expired(180,0,35),true)
})
test('unmirrored preview expands and returns without restarting camera',()=>{
 const h=harness()
 assert.equal(h.elements.mirror.checked,false)
 h.elements.wide.onclick()
 assert.equal(h.elements.exitWide.hidden,false)
 h.elements.exitWide.onclick()
 assert.equal(h.elements.exitWide.hidden,true)
})
test('mask pans past original search radius, reverses and clears on cut',()=>{
 const {motion,follow}=visionHarness().evalIn('sceneVision')
 const rect={x:32,y:32,r:76,b:76}, a={}
 function pattern(offset){
  const buf=new Uint8Array(16384)
  for(let y=32;y<76;y++)for(let x=32;x<76;x++)buf[y*128+x+offset]=90+(x*43+y*17)%161
  return buf
 }
 const ref=pattern(0)
 for(const x of [4,6,8,10,12,14,12,10,8,6,4,2,0]){
  const d=motion(ref,pattern(x),rect,a)
  assert.equal(d.x,x)
  follow(a,d)
  assert.ok(!a.gone)
 }
 follow(a,motion(ref,new Uint8Array(16384),rect,a))
 assert.ok(a.gone)
})
test('live and files select different automatic network sizes with manual overrides',()=>{
 const h=visionHarness(),v=h.evalIn('sceneVision')
 for(const [choice,live,file] of [['auto',512,640],['320',320,320],['640',640,640]]){
  h.elements.detectSize.value=choice
  assert.equal(v.resolution(false),live)
  assert.equal(v.resolution(true),file)
 }
})
for(const size of [320,640])test('decoder reads last anchor and correct class at '+size,()=>{
 const {decode}=visionHarness().evalIn('sceneVision')
 const n=21*(size/32)**2,i=n-1,a=new Float32Array(116*n)
 a[i]=size/2;a[i+n]=size/4;a[i+2*n]=size/8;a[i+3*n]=size/16
 a[i+11*n]=.95
 const result=decode(a,n)
 assert.equal(result.length,1)
 const [box]=result
 assert.equal(box.k,7)
 assert.equal(box.r-box.x,size/8)
 assert.equal(box.b-box.y,size/16)
 assert.equal(box.i,i)
})
test('input specialization rejects incomplete models and unsupported sizes',()=>{
 const resize=require('./resize-yolo.js')
 assert.throws(()=>resize(new Uint8Array(),320),/layout/)
 assert.throws(()=>resize(Uint8Array.of(58,255),320),/protobuf/)
 assert.throws(()=>resize(new Uint8Array(),123),/size/)
})
test('weak car on covered lens and cupboard guesses do not flash',()=>{
 const {reliable}=visionHarness().evalIn('sceneVision')
 for(const [k,score] of [[2,.42],[72,.77],[72,.75],[0,.70],[56,.69]]){
  assert.equal(reliable({k,score,hits:1}),false)
 }
 assert.equal(reliable({k:2,score:.60,hits:1}),true)
 assert.equal(reliable({k:2,score:.46,hits:2}),true)
 assert.equal(reliable({k:72,score:.90,hits:2}),true)
 assert.equal(reliable({k:63,score:.93,hits:1}),true)
 assert.equal(reliable({k:39,score:.77,hits:2}),true)
})
test('confirmed vehicle loses its label on a weak follow-up from the covered camera',()=>{
 const {decode}=visionHarness().evalIn('sceneVision')
 function car(score){
  const n=2100,a=new Float32Array(116*n)
  a[0]=a[n]=140;a[n*2]=100;a[n*3]=80;a[n*6]=score
  return decode(a,n)[0]
 }
 const before=car(.53),after=car(.42)
 assert.equal(before.confirmed,true)
 assert.equal(after.id,before.id)
 assert.equal(after.confirmed,false)
})
test('scene change ignores a local object and rejects a major change',()=>{
 const {sceneChanged}=visionHarness().evalIn('sceneVision')
 const a=new Uint8Array(16384).fill(140),b=a.slice()
 assert.equal(sceneChanged(undefined,b),false)
 assert.equal(sceneChanged(a,b.fill(10,0,2000)),false)
 assert.equal(sceneChanged(a,b.fill(15)),true)
})
test('compact sizes avoid padding and include the whole image in either orientation',()=>{
 const {shape}=visionHarness().evalIn('sceneVision')
 for(const [w,h,a,b] of [[720,1280,192,320],[1280,720,320,192],[480,640,256,320],
  [640,480,320,256],[512,512,320,320],[640,560,320,320]]){
  assert.deepEqual([...shape(320,w,h)],[a,b])
  const s=320/Math.max(w,h)
  assert.ok(a>=w*s&&b>=h*s)
  assert.deepEqual([...shape(640,w,h)],[640,640])
 }
})
test('partial lens obstruction invalidates tracks when most edges vanish',()=>{
 const {sceneChanged}=visionHarness().evalIn('sceneVision')
 const stripes=Uint8Array.from({length:16384},(_,i)=>i%2?170:55)
 const covered=new Uint8Array(16384).fill(60)
 assert.equal(sceneChanged(stripes,covered),true)
 assert.equal(sceneChanged(stripes,stripes),false)
})
test('one camera presentation counts once even when the playback clock advances',()=>{
 const h=visionHarness(),v=h.evalIn('sceneVision'),video=h.elements.video
 let next,count=0,cancelled=null
 video.requestVideoFrameCallback=fn=>{next=fn;return ++count}
 video.cancelVideoFrameCallback=id=>{cancelled=id}
 v.frameKey();v.frameKey()
 assert.equal(count,1)
 next()
 const first=v.frameKey()
 video.currentTime+=.02
 assert.equal(v.frameKey(),first)
 next()
 assert.notEqual(v.frameKey(),first)
 v.reset()
 assert.equal(cancelled,3)
 next()
 assert.equal(count,3)
 h.evalIn('window.clipActive=true')
 assert.equal(v.frameKey(),video.currentTime)
 assert.equal(count,3)
})
test('balanced input adds context without stretching the image',()=>{
 const {shape}=visionHarness().evalIn('sceneVision')
 assert.deepEqual([...shape(320,720,1280,true)],[256,320])
 assert.deepEqual([...shape(320,1280,720,true)],[320,256])
 assert.deepEqual([...shape(320,720,1280,false)],[192,320])
 assert.deepEqual([...shape(640,720,1280,true)],[384,640])
})
test('rate uses completed results and never joins two sessions',()=>{
 const v=visionHarness().evalIn('sceneVision')
 assert.equal(v.detectorRate(0),'')
 assert.equal(v.detectorRate(100),'10.0 кадр/с · ')
 assert.equal(v.detectorRate(400),'5.0 кадр/с · ')
 v.reset()
 assert.equal(v.detectorRate(2000),'')
})
test('a single plane guess at a traffic light cannot create a label',()=>{
 const {decode}=visionHarness().evalIn('sceneVision')
 const n=2100
 function aircraft(score){
  const data=new Float32Array(116*n)
  data[0]=data[n]=150;data[2*n]=90;data[3*n]=50;data[8*n]=score
  return decode(data,n)[0]?.confirmed
 }
 assert.equal(aircraft(.845),false)
 aircraft(0)
 assert.equal(aircraft(.96),false)
 assert.equal(aircraft(.95),false)
 assert.equal(aircraft(.90),true)
 assert.equal(aircraft(.78),true)
})
test('warehouse is independent from traffic and rejects a single person guess',()=>{
 const h=visionHarness()
 h.elements.warehouse.onclick()
 assert.equal(h.evalIn('factoryMode'),true)
 assert.equal(h.elements.gate.hidden,true)
 const {decode}=h.evalIn('sceneVision')
 const a=new Float32Array(24)
 a.set([200,200,90,90]);a[14]=.93
 assert.equal(decode(a,1,true)[0].confirmed,false)
 assert.equal(decode(a,1,true)[0].confirmed,true)
 a[14]=0;a[8]=.94
 assert.equal(decode(a,1,true)[0].k,84)
 h.elements.cars.onclick()
 assert.equal(h.evalIn('factoryMode'),false)
 assert.equal(h.elements.roadControls.hidden,false)
})
test('shelf search suppresses duplicate labels, oversized regions and competing books',()=>{
 const ctx=vm.createContext({})
 vm.runInContext(fs.readFileSync(path.join(__dirname,'shelf.js'),'utf8'),ctx)
 const row={target:true,score:.13,box:{xmin:10,ymin:20,xmax:65,ymax:70}}
 assert.equal(ctx.shelfBoxes([row,row],200,200).length,1)
 assert.equal(ctx.shelfBoxes([row,{...row,score:.25,target:false}],200,200).length,0)
 assert.equal(ctx.shelfBoxes([row],70,70).length,0)
 assert.equal(ctx.shelfBoxes([{...row,score:.03}],200,200).length,0)
})
test('extracts portrait preview with side bars, keeps ordinary photos',()=>{
 const ctx=vm.createContext({})
 vm.runInContext(fs.readFileSync(path.join(__dirname,'shelf.js'),'utf8'),ctx)
 const data=new Uint8Array(100*200*4).fill(200)
 const g={getImageData(){return {data}}}
 assert.equal(ctx.cameraArea(g,100,200),null)
 for(let y=10;y<150;y++){
  data.fill(0,y*400,y*400+40)
  data.fill(0,y*400+360,y*400+400)
 }
 assert.deepEqual({...ctx.cameraArea(g,100,200)},{x:10,y:10,width:80,height:140})
})
test('parking preserves aspect and leaves the warehouse input untouched',()=>{
 const h=visionHarness(),v=h.evalIn('sceneVision')
 assert.deepEqual([...v.shape(512,720,1280)],[320,512])
 assert.deepEqual([...v.shape(640,1920,1080,true)],[640,384])
 assert.deepEqual([...v.shape(640,720,1280,false)],[640,640])
 assert.deepEqual([...v.shape(512,800,600)],[512,384])
})
test('weak vehicle evidence only extends a stable track twice and never invents a box',()=>{
 const {decode}=visionHarness().evalIn('sceneVision')
 function tick(score,x=80){
  const a=new Float32Array(116)
  a.set([x,60,44,32,0,0,score])
  return decode(a,1)[0]
 }
 assert.equal(tick(.19).confirmed,false)
 for(let i=0;i<4;i++)tick(.8)
 assert.equal(tick(.31).confirmed,true)
 assert.equal(tick(.19).confirmed,true)
 assert.equal(tick(.19).confirmed,false)
 assert.equal(tick(.29,160).confirmed,false)
 assert.equal(tick(0),undefined)
})
test('empty kitchen scores, rival classes and unrelated boxes cannot authorize the skeleton',()=>{
 const v=visionHarness().evalIn('sceneVision')
 const p=Array.from({length:33},()=>({x:.5,y:.5,visibility:1}))
 assert.equal(v.torso(p),null)
 p[11].x=.4;p[12].x=.6
 const core=v.torso(p)
 const a=new Float32Array(116)
 a.set([128,160,120,240,.09])
 assert.equal(v.personBoxes(a,1,38,0,180,320).length,0)
 a[4]=.72;a[5]=.8
 assert.equal(v.personBoxes(a,1,38,0,180,320).length,0)
 a[5]=0
 const boxes=v.personBoxes(a,1,38,0,180,320)
 assert.ok(v.matchHuman(core,boxes))
 assert.equal(v.matchHuman([{x:.01,y:.01}],boxes),undefined)
})
test('stationary person needs two separate observations, loss and restart clear confirmation',()=>{
 const v=visionHarness().evalIn('sceneVision'),b={x:.2,y:.2,r:.8,b:.9}
 assert.equal(v.confirmHuman(b,0),false)
 assert.equal(v.confirmHuman(b,0),false)
 assert.equal(v.confirmHuman(b,100),true)
 assert.equal(v.confirmHuman(null,200),false)
 assert.equal(v.confirmHuman(b,300),false)
 assert.equal(v.confirmHuman(b,1200),false)
 v.resetHuman()
 assert.equal(v.confirmHuman(b,1250),false)
})
test('pose loss hides spatial panel and prevents ghost samples',()=>{
 const h=visionHarness()
 h.evalIn("mode='body';window.clipActive=true;$('spacePanel').hidden=false;drawSport({})")
 assert.equal(h.elements.spacePanel.hidden,true)
 assert.equal(h.evalIn('historyPose.length'),0)
})
test('angle change requires comparable measurements',()=>{
 const f=visionHarness().evalIn('jointChange')
 const a={t:0,angles:[90,80]}
 assert.equal(f([a,{...a,t:300}]),'Углы стабильны')
 assert.equal(f([a,{t:300,angles:[115,80]}]),'Углы меняются')
 assert.equal(f([a,{t:300,angles:[115,null]}]),'')
})
test('a moving camera or missing texture pauses crossing counts, a passing car does not',()=>{
 const {cameraState}=visionHarness().evalIn('sceneVision')
 const im=Uint8Array.from({length:16384},(_,i)=>(i*31+Math.floor(i/128)*13)%220)
 assert.equal(cameraState(im,im),'fixed')
 const local=im.slice()
 for(let y=44;y<82;y++)local.fill(0,y*128+48,y*128+80)
 assert.equal(cameraState(im,local),'fixed')
 assert.notEqual(cameraState(im,im.slice().reverse()),'fixed')
 assert.equal(cameraState(new Uint8Array(16384),new Uint8Array(16384)),'unknown')
})
test('camera movement breaks a crossing sequence without deleting earlier counts',()=>{
 const h=visionHarness(),t=h.evalIn('traffic')
 for(const [i,y] of [.3,.7,.3,.7,.3].entries()){
  t.update({items:[{id:7,k:2,x:0,r:40,y:100*y-5,b:100*y+5}],dx:0,dy:0,sw:100,sh:100,paused:i===2},{width:100,height:100},i/4,true)
 }
 assert.match(t.summary(),/Проездов 2 · вниз 1 · вверх 1/)
})
test('paused traffic retains plate votes but discards the old line side',()=>{
 const t=visionHarness().evalIn('traffic'),a={id:9,k:2}
 const s=t.observe(a,.2,0,'0')
 t.vote(s,'А123ВС124')
 t.vote(t.observe(a,.8,.2,'1',true),'А123ВС124')
 assert.equal(t.plate(9),'А123ВС124')
 t.observe(a,.8,.4,'2')
 assert.match(t.summary(),/Проездов 0/)
})
test('fixed camera resumes after settling and resets on a cut',()=>{
 const v=visionHarness().evalIn('sceneVision')
 const im=Uint8Array.from({length:16384},(_,i)=>(i*31)%220)
 assert.ok(v.checkBackground(im,0,false))
 assert.ok(v.checkBackground(im,.2,false))
 assert.equal(v.checkBackground(im,.5,false),'')
 assert.ok(v.checkBackground(im,.6,true))
 assert.ok(v.checkBackground(im,.7,false))
})
test('person verification remaps the captured frame if compact inference falls back to 640',async()=>{
 const h=harness()
 const code=fs.readFileSync(path.join(__dirname,'vision.js'),'utf8')
 h.evalIn(code.replace('promise:timeout(init(320,width,height),45000,', 'promise:timeout(mockSession,'))
 const result=await h.evalIn(`(async()=>{
  const sizes=[]
  globalThis.ort={Tensor:class {constructor(type,t,dims){sizes.push(dims.join('x'))}}}
  document.createElement=()=>({getContext:()=>({fillRect(){},drawImage(){},getImageData(){return {data:new Uint8Array(640*640*4)}}})})
  const n=8400,data=new Float32Array(84*n)
  data[0]=data[n]=320;data[2*n]=240;data[3*n]=500;data[4*n]=.9
  globalThis.mockSession=Promise.resolve({width:640,height:640,session:{run:async()=>({output0:{data}})}})
  const p=Array.from({length:33},()=>({x:.5,y:.5,visibility:1}))
  p[11].x=.3;p[12].x=.7
  const src={width:720,height:1280}
  const a=await sceneVision.verifyHuman(p,src,100),b=await sceneVision.verifyHuman(p,src,200)
  return [a,b,...sizes].join(',')
 })()`)
 assert.equal(result,'false,true,1x3x640x640,1x3x640x640')
})

test('repeatable distant vehicles and packages are hints only, reset on missing frame',()=>{
 for(const [k,score] of [[2,.29],[82,.47],[85,.46],[99,.47]]){
  const v=visionHarness().evalIn('sceneVision')
  function tick(s=score,x=80){
   const data=new Float32Array(k>=80?24:116)
   data.set([x,50,18,14]);data[4+k%80]=s
   return v.decode(data,1,k>=80)[0]
  }
  for(let i=0;i<3;i++)assert.equal(tick().possible,false)
  const hint=tick()
  assert.ok(hint.possible&&hint.tentative&&!hint.confirmed)
  assert.equal(tick(0),undefined)
  assert.equal(tick().possible,false)
  tick();tick()
  assert.equal(tick(score,86).possible,false)
  assert.equal(tick(.95,86).confirmed,true)
 }
})
test('repeating weak people never become item hints',()=>{
 const v=visionHarness().evalIn('sceneVision')
 for(let i=0;i<8;i++){
  const a=v.decode([80,50,18,14,.47],1)[0]
  assert.ok(!a.confirmed&&!a.possible)
 }
})
test('collapsed and duplicate palms do not generate extra hands',()=>{
 const h=harness()
 h.evalIn('freshHands({leftHandLandmarks:Array(21).fill({x:.5,y:.5})},0)')
 assert.equal(h.evalIn('Object.keys(stableTracks).length'),0)
 h.evalIn('const palm46=demoData(0).leftHandLandmarks;freshHands({leftHandLandmarks:palm46,rightHandLandmarks:palm46},100)')
 assert.equal(h.evalIn('Object.keys(stableTracks).length'),1)
})
test('body smoothing resets after occlusion and after a gap',()=>{
 const h=harness()
 h.evalIn('const pose46=(x,v,t)=>storeTrack("poseLandmarks",Array.from({length:33},()=>({x,y:.5,visibility:v})),t);pose46(.4,1,0);pose46(.41,1,100)')
 const x=()=>h.evalIn('stableTracks.poseLandmarks.points[15].x')
 assert.ok(x()>.4&&x()<.41)
 h.evalIn('pose46(.1,.1,200);pose46(.5,1,300)')
 assert.equal(x(),.5)
 h.evalIn('pose46(.52,1,800)')
 assert.equal(x(),.52)
})
test('road crop projects back into full camera coordinates including padding',()=>{
 const v=visionHarness().evalIn('sceneVision')
 for(const [width,height] of [[720,1280],[1280,720],[510,802]]){
  const band=v.roadBand(width,height),full={width,height}
  assert.ok(band.top+band.height<=height*.71)
  const l=v.remapRoad({dy:18,sh:340},band,full)
  for(const t of [0,.5,1])assert.ok(Math.abs((18+t*340-l.dy)/l.sh*height-band.top-t*band.height)<1e-6)
  assert.equal(l.source,full)
 }
})
test('first road overlay catches a fast lateral displacement beyond eight cells',()=>{
 const {motion}=visionHarness().evalIn('sceneVision')
 const p=new Uint8Array(16384),q=p.slice()
 for(let i=40;i<60;i++)for(let j=40;j<60;j++)p[i*128+j]=q[i*128+j+15]=(i*49+j*71)%256
 const m=motion(p,q,{x:39,y:39,r:61,b:61},{drive:true})
 assert.equal(m.x,15);assert.equal(m.y,0)
})
