"""One inference process per GPU. Latest frame per source, fair round robin."""
import argparse
import collections
import json
import os
from pathlib import Path
import threading
import time
from heavy_vision import Heavy, MODELS

clock = time.monotonic
VEHICLES = {'car','truck','bus','motorcycle'}


class Camera:
    def __init__(self, number, url, zone=None):
        self.id = f'cam{number:02}'
        self.url = url
        self.zone = zone
        self.lock = threading.Lock()
        self.pending = self.previous = None
        self.last = self.done = None
        self.drops = self.processed = self.received = self.failures = 0
        self.delays = collections.deque(maxlen=120)
        self.rows = []
        self.activity = None
        self.online = False

    def put(self, frame, t):
        with self.lock:
            self.online = True
            self.received += 1
            self.drops += int(self.pending is not None)
            self.pending = (t,frame)
            self.last = t

    def disconnect(self):
        with self.lock:
            self.online = False
            self.failures += 1
            self.drops += int(self.pending is not None)
            self.pending = None
            self.previous = None

    def take(self, now, max_age):
        with self.lock:
            pair, self.pending = self.pending, None
            if pair and now-pair[0] > max_age:
                self.drops += 1
                return None
            return pair

    def read(self, stop):
        import cv2
        while not stop.is_set():
            cap = None
            try:
                cap = cv2.VideoCapture(self.url,cv2.CAP_FFMPEG,[
                    cv2.CAP_PROP_OPEN_TIMEOUT_MSEC,5000,cv2.CAP_PROP_READ_TIMEOUT_MSEC,5000,
                    cv2.CAP_PROP_N_THREADS,1])
                while not stop.is_set() and cap.isOpened():
                    ok, im = cap.read()
                    if not ok: break
                    self.put(im,clock())
            except cv2.error:
                pass
            finally:
                if cap is not None: cap.release()
                self.disconnect()
            stop.wait(3)

    def motion(self, frame):
        if not self.zone: return None
        import cv2
        h,w=frame.shape[:2]
        x,y,r,b=[round(v*d) for v,d in zip(self.zone,(w,h,w,h))]
        if r<=x or b<=y: return None
        crop=cv2.cvtColor(cv2.resize(frame[y:b,x:r],(96,64)),cv2.COLOR_BGR2GRAY)
        with self.lock:
            old,self.previous=self.previous,crop
        return None if old is None else round(float((cv2.absdiff(crop,old)>25).mean()),4)

    def report(self, now, elapsed, max_age):
        with self.lock:
            valid=self.online and self.done is not None and now-self.done<=max_age
            rows=self.rows if valid else []
            delays=sorted(self.delays)
            return dict(camera=self.id,state='offline' if not self.online else 'fresh' if valid else 'stale',
                age_ms=round((now-self.done)*1000) if self.done is not None else None,
                p95_ms=delays[(95*len(delays)-1)//100] if delays else None,
                received=self.received, processed=self.processed, dropped=self.drops,
                fps=round(self.processed/max(elapsed,.001),2),disconnects=self.failures,
                people=sum(r['label']=='person' for r in rows) if valid else None,
                vehicles=sum(r['label'] in VEHICLES for r in rows) if valid else None,
                zone_change=self.activity if valid else None, objects=rows)


def select(queue, size, now, ttl):
    batch=[]
    for _ in range(len(queue)):
        cam=queue[0]
        queue.rotate(-1)
        pair=cam.take(now,ttl)
        if pair: batch.append((cam,*pair,cam.failures))
        if len(batch)==size: break
    return batch


def load(config):
    zones=config.get('zones',{})
    cams=[]
    for n in config['cameras']:
        if type(n)!=int or not 1<=n<=40 or any(c.id==f'cam{n:02}' for c in cams):
            raise ValueError('Expected unique camera numbers 1..40')
        key=f'HEDIN_CAM_{n:02}'
        url=os.environ.get(key,'')
        if not url.startswith(('rtsp://','rtsps://')): raise ValueError('Missing RTSP variable '+key)
        zone=zones.get(str(n))
        if zone is not None:
            x,y,r,b=zone
            if not (0<=x<r<=1 and 0<=y<b<=1): raise ValueError('Invalid zone')
        cams.append(Camera(n,url,zone))
    if not cams: raise ValueError('No cameras')
    return cams


def run(a):
    os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL","-8")
    os.environ.setdefault("OPENCV_LOG_LEVEL","SILENT")
    import cv2
    cv2.setNumThreads(1)
    if a.image:
        frame=cv2.imread(a.image)
        if frame is None: raise ValueError('Cannot read image')
        cams=[Camera(1,'')]
    else:
        cams=load(json.loads(Path(a.config).read_text(encoding='utf-8-sig')))
    if a.model=='laptop':
        from laptop import CPU
        a.device='cpu'
        a.batch=1
        cv2.setNumThreads(max(1,min(3,(os.cpu_count() or 2)-1)))
        net=CPU(a.threshold)
    else:
        net=Heavy(a.model,a.device,a.threshold)
    folder=Path(a.out)
    folder.mkdir(parents=True,exist_ok=True)
    queue=collections.deque(cams)
    stop=threading.Event()
    start=clock()
    if a.image: cams[0].put(frame,start)
    else:
        for c in cams: threading.Thread(target=c.read,args=(stop,),daemon=True).start()
    saved=-1
    try:
        while True:
            batch=select(queue,a.batch,clock(),a.ttl)
            if batch:
                changes=[c.motion(im) for c,_,im,_ in batch]
                results=net([im for _,_,im,_ in batch],a.preview)
                for (c,t,im,g),rows,change in zip(batch,results,changes):
                    with c.lock:
                        if c.failures!=g: c.drops+=1; continue
                        c.processed+=1
                        c.delays.append(round(1000*(clock()-t)))
                        c.rows,c.done,c.activity=rows,t,change
                    if a.preview:
                        tmp=folder/(c.id+'.tmp.jpg')
                        if not cv2.imwrite(str(tmp),im): raise IOError('Cannot save preview')
                        tmp.replace(folder/(c.id+'.jpg'))
            now=clock()
            if now-saved>=.5 or a.image:
                reports=[c.report(now,now-start,float('inf') if a.image else a.ttl) for c in cams]
                data=dict(timestamp=time.time(),ttl=a.ttl,model=a.model,device=a.device,cameras=reports)
                tmp=folder/'status.tmp'
                tmp.write_text(json.dumps(data,ensure_ascii=False),encoding='utf8')
                tmp.replace(folder/'status.json')
                saved=now
            if a.image: break
            if not batch: stop.wait(.015)
    finally:
        stop.set()


if __name__=='__main__':
    p=argparse.ArgumentParser()
    src=p.add_mutually_exclusive_group(required=True)
    src.add_argument('--config')
    src.add_argument('--image')
    p.add_argument('--device',default='cuda:0')
    p.add_argument('--model',choices=[*MODELS,"laptop"],default='mask')
    p.add_argument('--batch',type=int,default=2)
    p.add_argument('--threshold',type=float,default=.65)
    p.add_argument('--ttl',type=float,default=2)
    p.add_argument('--out',default=str(Path.home()/'.hedin/plant'))
    p.add_argument('--preview',action='store_true')
    args=p.parse_args()
    if not (1<=args.batch<=40 and 0<args.threshold<1 and 0<args.ttl<=60):p.error('Invalid parameters')
    run(args)
