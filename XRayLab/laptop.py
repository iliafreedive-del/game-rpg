"""Local CPU detector and single-source desktop player. Python 3.10–3.13."""
import argparse
import json
import platform
import csv
import hashlib
import math
import os
from pathlib import Path
import tempfile
import threading
import time
import urllib.request
os.environ.setdefault('OPENCV_LOG_LEVEL','SILENT')
os.environ.setdefault('OPENCV_FFMPEG_LOGLEVEL','-8')
import cv2
import numpy as np

FILES = {
    'deploy.prototxt':'2d180f723b3109e21f8287f6b3c691390d07b60eed998327cd3259ffa0e50608',
    'mobilenet_iter_73000.caffemodel':'52eed8be80522c152a17fb56740de705b79881bde1a167e0e747310523685fc7'
}
LABELS = 'background aeroplane bicycle bird boat bottle bus car cat chair cow diningtable dog horse motorbike person pottedplant sheep sofa train tvmonitor'.split()
VEHICLES = {'car','bus','motorbike','train'}
clock = time.monotonic


def model_file(name):
    folder=Path(os.environ.get('HEDIN_MODELS',Path.home()/'.hedin/models'))
    folder.mkdir(parents=True,exist_ok=True)
    file=folder/name
    if not file.exists():
        url='https://raw.githubusercontent.com/chuanqi305/MobileNet-SSD/master/'+name
        with urllib.request.urlopen(url,timeout=60) as response:
            data=response.read(26000000)
        if hashlib.sha256(data).hexdigest()!=FILES[name]:
            raise ValueError('Неверная контрольная сумма модели')
        with tempfile.NamedTemporaryFile(dir=folder,delete=False) as tmp:
            tmp.write(data)
        os.replace(tmp.name,file)
    data=file.read_bytes()
    if hashlib.sha256(data).hexdigest()!=FILES[name]:
        raise ValueError('Повреждён файл '+name)
    return np.frombuffer(data,dtype=np.uint8)


class CPU:
    def __init__(self, threshold=.60):
        self.threshold=threshold
        self.net=cv2.dnn.readNetFromCaffe(*(model_file(name) for name in FILES))
        self.net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)

    def detect(self,im):
        h,w=im.shape[:2]
        self.net.setInput(cv2.dnn.blobFromImage(im,1/127.5,(300,300),(127.5,)*3))
        rows=[]
        for _,k,s,x,y,r,b in self.net.forward().reshape(-1,7):
            if s<self.threshold or not 1<=k<len(LABELS):continue
            box=np.rint(np.clip([x,y,r,b],0,1)*[w,h,w,h]).astype(int).tolist()
            if box[2]>box[0] and box[3]>box[1]:
                rows.append(dict(label=LABELS[int(k)],score=round(float(s),4),xyxy=box))
        return rows

    def __call__(self,images,preview=False):
        result=[]
        for image in images:
            rows=self.detect(image)
            if preview:paint(image,rows)
            result.append(rows)
        return result


def paint(im,rows):
    for row in rows:
        x,y,r,b=row['xyxy']
        color=(110,255,170) if row['label']=='person' else (255,195,80)
        cv2.rectangle(im,(x,y),(r,b),color,2)
        cv2.putText(im,f"{row['label']} {row['score']:.0%}",(x,max(18,y-5)),0,.55,color,2)


def diagnose(net):
    rng=np.random.default_rng(42)
    times=[]
    for i in range(14):
        frame=rng.integers(0,256,(480,640,3),dtype=np.uint8)
        start=clock()
        net.detect(frame)
        if i>=2:times.append((clock()-start)*1000)
    median,p95=np.percentile(times,[50,95])
    return dict(cpu=platform.processor() or platform.machine(),cores=os.cpu_count(),
                threads=cv2.getNumThreads(),samples=len(times),median_ms=round(float(median),2),
                p95_ms=round(float(p95),2),estimated_fps=round(min(30,750/max(float(p95),1)),1))


def benchmark(net):
    report=diagnose(net)
    dest=Path.home()/'.hedin'/'performance.json'
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text(json.dumps(report,indent=2),encoding='utf8')
    return report


def thumbnail(im):
    return cv2.cvtColor(cv2.resize(im,(96,64),interpolation=cv2.INTER_AREA),cv2.COLOR_BGR2GRAY)


def visible(im,age,cost,rows,ref):
    if not rows or age>min(2.5,max(1.2,3*cost+.4)):return []
    changed=cv2.absdiff(thumbnail(im),ref)>24
    if changed.mean()>.35:return []
    h,w=im.shape[:2]
    kept=[]
    for row in rows:
        x,y,r,b=row['xyxy']
        region=changed[max(0,int(y*64/h)):math.ceil(b*64/h),max(0,int(x*96/w)):math.ceil(r*96/w)]
        if region.size and region.mean()<.42:kept.append(row)
    return kept


class Schedule:
    def __init__(self):
        self.cost=.05
        self.last=-math.inf
        self.previous=None

    def due(self,im,t):
        thumb=thumbnail(im)
        moving=self.previous is None or (cv2.absdiff(thumb,self.previous)>20).mean()>.012
        interval=max(1/30,self.cost/.75,.0 if moving else .75)
        if t-self.last+1e-6<interval:return False
        self.previous,self.last=thumb,t
        return True

    def measured(self,elapsed):
        self.cost=.7*self.cost+.3*elapsed


def open_source(src):
    if isinstance(src,int):
        cap=cv2.VideoCapture(src)
        cap.set(cv2.CAP_PROP_FRAME_WIDTH,640)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT,480)
        cap.set(cv2.CAP_PROP_FPS,30)
    elif src.startswith(('rtsp://','rtsps://')):
        cap=cv2.VideoCapture(src,cv2.CAP_FFMPEG,[cv2.CAP_PROP_OPEN_TIMEOUT_MSEC,6000,
            cv2.CAP_PROP_READ_TIMEOUT_MSEC,5000,cv2.CAP_PROP_N_THREADS,1])
    else:
        cap=cv2.VideoCapture(src)
    if not cap.isOpened():
        cap.release()
        raise RuntimeError('Источник не открылся. Проверьте доступ к камере или видео.')
    return cap


def archive(net,src,dest,hz):
    cap=open_source(src)
    try:
        fps=cap.get(cv2.CAP_PROP_FPS)
        if not math.isfinite(fps) or fps<=0:raise ValueError('В файле отсутствует частота кадров')
        i=n=0
        with open(dest,'x',encoding='utf-8-sig',newline='') as f:
            writer=csv.writer(f,delimiter=';')
            writer.writerow(['секунды','люди','транспорт','объекты'])
            while cap.grab():
                if i/fps+1e-7>=n/min(hz,fps):
                    ok,im=cap.retrieve()
                    if not ok:raise RuntimeError('Ошибка чтения кадра')
                    names=[r['label'] for r in net.detect(im)]
                    writer.writerow([round(i/fps,3),names.count('person'),
                                     sum(v in VEHICLES for v in names),','.join(names)])
                    n+=1
                i+=1
        if not n:raise RuntimeError('Нет кадров')
        return n
    finally:
        cap.release()


def live(net,src,stop,slot):
    cap=open_source(src)
    try:
        seq=0
        while not stop.is_set():
            ok,frame=cap.read()
            if not ok:raise RuntimeError('Камера перестала передавать кадры')
            seq+=1
            slot['frame']=(seq,clock(),frame)
    finally:
        cap.release()


def analyze(net,stop,slot):
    sched=Schedule()
    last=count=0
    while not stop.is_set():
        pair=slot.get('frame')
        if not pair or pair[0]==last:
            stop.wait(.005)
            continue
        last,t,frame=pair
        if not sched.due(frame,t):continue
        start=clock()
        rows=net.detect(frame)
        elapsed=clock()-start
        sched.measured(elapsed)
        count+=1
        slot['result']=(count,t,elapsed,rows,frame.shape,sched.previous)


def desktop():
    import tkinter as tk
    from tkinter import filedialog,simpledialog
    root=tk.Tk()
    root.title('Hedin Vision · Ноутбук')
    root.configure(bg='#101c25')
    root.geometry('820x600')
    bar=tk.Frame(root,bg='#101c25')
    bar.pack(pady=8)
    msg=tk.StringVar(value='Выберите камеру или файл. Первое включение загрузит модель 23 МБ.')
    tk.Label(root,textvariable=msg,wraplength=760,bg='#101c25',fg='#85f7ce',font=('Arial',11)).pack()
    panel=tk.Label(root,bg='#101c25')
    panel.pack(fill='both',expand=True)
    state={}
    def halt():
        if state:state['stop'].set()
        state.clear()
        panel.configure(image='')
        panel.image=None
        msg.set('Остановлено')
    def start(kind):
        if kind=='file':
            src=filedialog.askopenfilename()
            if not src:return
        elif kind=='rtsp':
            src=simpledialog.askstring('Регистратор','RTSP-ссылка дополнительного потока',show='*')
            if not src:return
            if not src.startswith(('rtsp://','rtsps://')):
                msg.set('Нужна ссылка rtsp:// или rtsps://')
                return
        else:src=0
        halt()
        slot={'stop':threading.Event(),'rates':(clock(),0,0,0),'shown':0}
        state.update(stop=slot['stop'],slot=slot)
        msg.set('Подключение и проверка модели…')
        def guard(fn):
            try:fn()
            except Exception as exc:
                slot['error']=str(exc) if type(exc) in (RuntimeError,ValueError) else 'Не удалось запустить модель или источник. Проверьте сеть и доступ.'
                slot['stop'].set()
        def work():
            net=CPU()
            if slot['stop'].is_set():return
            if kind=='diagnose':
                slot['report']=benchmark(net)
                return
            if kind=='file':
                cap=open_source(src)
                fps=cap.get(cv2.CAP_PROP_FPS)
                cap.release()
                if not fps>0:raise RuntimeError('Видео не читается')
                slot['filefps']=fps
                def playback():
                    cap=open_source(src)
                    try:
                        seq=0
                        while not slot['stop'].is_set():
                            ok,im=cap.read()
                            if not ok:
                                slot['end']=True
                                break
                            seq+=1
                            slot['frame']=(seq,clock(),im)
                            slot['stop'].wait(1/fps)
                    finally:cap.release()
                reader=playback
            else:reader=lambda:live(net,src,slot['stop'],slot)
            threading.Thread(target=lambda:guard(reader),daemon=True).start()
            analyze(net,slot['stop'],slot)
        threading.Thread(target=lambda:guard(work),daemon=True).start()
    for title,key in [('Камера ноутбука','cam'),('Регистратор','rtsp'),('Видео','file'),('Проверить скорость','diagnose'),('Стоп','stop')]:
        tk.Button(bar,text=title,command=halt if key=='stop' else lambda k=key:start(k),padx=10,pady=6).pack(side='left',padx=3)
    def tick():
        root.after(34,tick)
        s=state.get('slot')
        if not s:return
        if 'error' in s:
            halt()
            msg.set(s['error'])
            return
        if 'report' in s:
            r=s['report']
            halt()
            msg.set(f"Тест модели · медиана {r['median_ms']} мс · p95 {r['p95_ms']} мс · ориентир {r['estimated_fps']} кадр/с без камеры")
            return
        frame=s.get('frame')
        if frame is None:
            if s.get('end'):msg.set('Нет кадров')
            return
        seq,t,im=frame
        now=clock()
        if now-t>1 and not s.get('end'):
            panel.configure(image='')
            msg.set('Жду свежий кадр')
            return
        count,at,cost,rows,shape,ref=s.get('result',(0,-math.inf,0,[],None,None))
        shown=visible(im,now-at,cost,rows,ref) if shape==im.shape else []
        key=(seq,count,len(shown))
        if s.get('key')!=key:
            s['key']=key
            s['shown']+=1
            out=im.copy()
            paint(out,shown)
            h,w=im.shape[:2]
            scale=min(1,max(1,panel.winfo_width())/w,max(1,panel.winfo_height())/h)
            out=cv2.resize(out,(max(1,int(w*scale)),max(1,int(h*scale))))
            panel.image=tk.PhotoImage(data=cv2.imencode('.ppm',out)[1].tobytes(),format='PPM')
            panel.configure(image=panel.image)
        start,a,b,c=s['rates']
        dt=now-start
        if dt>=1:
            s['rates']=(now,seq,count,s['shown'])
            msg.set('Конец видео' if s.get('end') else
                f"Вход {(seq-a)/dt:.1f} · показ {(s['shown']-c)/dt:.1f} · анализ {(count-b)/dt:.1f} кадр/с · {cost*1000:.0f} мс · объектов {len(shown) if count else '—'}")
    root.protocol('WM_DELETE_WINDOW',lambda:(halt(),root.destroy()))
    tick()
    root.mainloop()


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--diagnose',action='store_true')
    p.add_argument('--archive')
    p.add_argument('--csv',default='report.csv')
    p.add_argument('--hz',type=float,default=1)
    args=p.parse_args()
    cv2.setNumThreads(max(1,min(3,(os.cpu_count() or 2)-1)))
    if args.diagnose:print(json.dumps(benchmark(CPU())))
    elif args.archive:
        if not 0<args.hz<=30:p.error('0 < hz <= 30')
        print(archive(CPU(),args.archive,args.csv,args.hz),'samples')
    else:desktop()
