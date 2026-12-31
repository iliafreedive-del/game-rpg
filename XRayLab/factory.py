"""Local warehouse inference. No image uploads. Python 3.12."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile
import time
import urllib.request
import zipfile
import cv2
import numpy as np
import supervision as sv
from trackers import ByteTrackTracker

URL = 'https://huggingface.co/MTerryJack/Element-Detect-WarehouseLogistics/resolve/4b37c4f133cc0b5e13007d272fcfd209700d6615/weights.onnx'
SHA = 'f695550212d2dd2059928f543f3550690527bc0ed7071dca040e5f12c849e432'
LABELS = {
    'warehouse': 'barcode,car,cardboard box,fire,forklift,freight container,gloves,helmet,ladder,license plate,person,qr code,road sign,safety vest,smoke,traffic cone,traffic light,truck,van,wood pallet'.split(','),
    'ppe': 'ear ear-mufs face face-guard face-mask-medical foot glasses gloves hands head helmet medical-suit person safety-suit safety-vest shoes tools'.split(),
    'keremberke': ['forklift', 'person'],
    'thalos': ['forklift']
}
VEHICLES = {'car', 'truck', 'van', 'forklift'}


def weights(path, profile):
    if path:
        if path.suffix.lower() != '.onnx':
            raise ValueError('Только ONNX')
    elif profile != 'warehouse':
        raise ValueError('Укажите --weights для дополнительной модели ONNX')
    else:
        path = Path.home()/'.xraylab'/'warehouse-040.onnx'
    if not path.exists() and profile == 'warehouse' and path == Path.home()/'.xraylab'/'warehouse-040.onnx':
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(URL, timeout=60) as response:
            data = response.read(32*1024*1024)
        if hashlib.sha256(data).hexdigest() != SHA:
            raise ValueError('Неверная контрольная сумма')
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            tmp.write(data)
        os.replace(tmp.name, path)
    if profile == 'warehouse' and hashlib.sha256(path.read_bytes()).hexdigest() != SHA:
        raise ValueError('Неверная версия модели склада')
    return str(path)


def detect(net, image, labels, threshold):
    h,w = image.shape[:2]
    s = 640/max(w,h)
    a,b = max(1,round(w*s)),max(1,round(h*s))
    x,y = (640-a)//2,(640-b)//2
    buf = np.full((640,640,3),114,np.uint8)
    buf[y:y+b,x:x+a] = cv2.resize(image,(a,b))
    net.setInput(cv2.dnn.blobFromImage(buf,1/255,swapRB=True))
    out = net.forward()
    if out.ndim != 3 or out.shape[:2] != (1,4+len(labels)):
        raise ValueError(f'Несовместимый выход ONNX {out.shape}')
    rows = out[0].T
    pred = rows[:,4:]
    ids = pred.argmax(1)
    scores = pred.max(1)
    result = []
    for k in np.unique(ids[scores>=threshold]):
        idx = np.flatnonzero((ids==k)&(scores>=threshold))
        boxes = rows[idx,:4].copy()
        boxes[:,:2] -= boxes[:,2:]/2
        for n in np.asarray(cv2.dnn.NMSBoxes(boxes.tolist(),scores[idx].tolist(),threshold,.48)).flatten():
            l,t,bw,bh = boxes[n]
            rect = np.clip((np.array([l,t,l+bw,t+bh])-[x,y,x,y])/s,0,[w,h,w,h])
            if np.all(rect[2:]>rect[:2]):
                result.append((int(k),rect,float(scores[idx[n]])))
    return result


class Counter:
    def __init__(self,width,height,labels):
        self.labels = labels
        self.groups = {}
        self.line = (sv.Point(0,height//2),sv.Point(width-1,height//2))

    def update(self, boxes):
        objects,events = [],[]
        for k in set(self.groups)|{row[0] for row in boxes}:
            if k not in self.groups:
                self.groups[k] = (ByteTrackTracker(),sv.LineZone(start=self.line[0],end=self.line[1]))
            tracker,zone = self.groups[k]
            batch = [r for r in boxes if r[0]==k]
            d = tracker.update(sv.Detections(
                xyxy=np.asarray([r[1] for r in batch],np.float32).reshape(-1,4),
                confidence=np.array([r[2] for r in batch],np.float32),
                class_id=np.full(len(batch),k,int)))
            d = d[d.tracker_id>=0]
            label = self.labels[k]
            if label in VEHICLES and len(d):
                enter,leave = zone.trigger(detections=d)
            for i,rect in enumerate(d.xyxy):
                key = f'{k}-{d.tracker_id[i]}'
                objects.append(dict(id=key,label=label,box=rect.round().astype(int).tolist(),score=round(float(d.confidence[i]),3)))
                if label in VEHICLES and (enter[i] or leave[i]):
                    events.append(dict(id=key,label=label,direction='in' if enter[i] else 'out'))
        return objects,events


def sample(z,idx,frame,boxes):
    h,w = frame.shape[:2]
    name = f'obj_train_data/{idx:08d}'
    lines = []
    for k,(x,y,r,b),_ in boxes:
        lines.append(f'{k} {(x+r)/(2*w):.6f} {(y+b)/(2*h):.6f} {(r-x)/w:.6f} {(b-y)/h:.6f}')
    z.writestr(name+'.jpg',cv2.imencode('.jpg',frame)[1].tobytes())
    z.writestr(name+'.txt','\n'.join(lines)+'\n' if lines else '')
    return 'data/'+name+'.jpg'


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--source',default=os.getenv('XRAY_SOURCE','0'))
    p.add_argument('--profile',choices=LABELS,default='warehouse')
    p.add_argument('--weights',type=Path)
    p.add_argument('--headless',action='store_true')
    p.add_argument('--pose',action='store_true')
    p.add_argument('--pose-only',action='store_true')
    p.add_argument('--threads',type=int,default=2)
    p.add_argument('--plates',action='store_true')
    p.add_argument('--sample-every',type=int,default=0)
    p.add_argument('--threshold',type=float,default=.58)
    p.add_argument('--out',type=Path,default=Path.home()/'XRayRuns'/time.strftime('%Y%m%d-%H%M%S'))
    args = p.parse_args()
    if not 0<args.threshold<1 or args.sample_every<0:
        p.error('Проверьте порог и интервал')
    labels = LABELS[args.profile]
    if args.threads<1:
        p.error('--threads >= 1')
    cv2.setNumThreads(args.threads)
    if args.pose_only:
        if args.plates or args.sample_every or args.weights or args.profile!='warehouse':
            p.error('--pose-only excludes object options')
        args.pose = True
    else:
        net = cv2.dnn.readNetFromONNX(weights(args.weights,args.profile))
    if args.pose:
        from rtmlib import draw_skeleton
        import whole_pose
        pose = whole_pose.load()
    if args.plates:
        from nomeroff_net import pipeline
        from nomeroff_net.tools import unzip
        ocr = pipeline('number_plate_detection_and_reading',image_loader='opencv')
    src = args.source
    cap = cv2.VideoCapture(int(src) if src.isdecimal() else src)
    ok,frame = cap.read()
    if not ok:
        cap.release()
        raise RuntimeError('Нет изображения с камеры или из файла')
    args.out.mkdir(parents=True,exist_ok=False)
    print(args.out,flush=True)
    count = Counter(frame.shape[1],frame.shape[0],labels)
    names = []
    started = time.monotonic()
    n = total = 0
    z = zipfile.ZipFile(args.out/'review.zip','x') if args.sample_every else None
    try:
        with (args.out/'frames.jsonl').open('x') as log:
            while ok:
                boxes = [] if args.pose_only else detect(net,frame,labels,args.threshold)
                objects,events = count.update(boxes)
                total += len(events)
                row = dict(frame=n,ms=cap.get(cv2.CAP_PROP_POS_MSEC),objects=objects,crossings=events,total=total)
                if z and n%args.sample_every==0:
                    names.append(sample(z,n,frame,boxes))
                if args.plates and n%5==0 and any(o['label'] in VEHICLES|{'license plate'} for o in objects):
                    with tempfile.TemporaryDirectory() as folder:
                        file = str(Path(folder)/'frame.jpg')
                        cv2.imwrite(file,frame)
                        result = list(unzip(ocr([file])))
                        row['plate_candidates'] = list(map(str,result[-1][0])) if result else []
                if args.pose:
                    points,score,metrics = whole_pose.infer(pose,frame)
                    row['pose_metrics'] = metrics
                    row['pose'] = [points.tolist(),score.tolist()]
                    if not args.headless and metrics:
                        frame = draw_skeleton(frame,points,score,kpt_thr=.5)
                print(json.dumps(row,ensure_ascii=True),file=log,flush=True)
                n += 1
                if not args.headless:
                    for o in objects:
                        x,y,r,b = o['box']
                        cv2.rectangle(frame,(x,y),(r,b),(0,240,170),2)
                        cv2.putText(frame,o['label']+' '+o['id'],(x,max(18,y)),0,.55,(0,240,170),2)
                    if not args.pose_only:
                        cv2.line(frame,(0,frame.shape[0]//2),(frame.shape[1],frame.shape[0]//2),(0,220,255),2)
                    status = '' if args.pose_only else f'Crossings {total} '
                    if args.pose:
                        status += f'People {len(metrics)} '
                        if metrics:
                            first = metrics[0]
                            status += f"{first['visible']}/133 L{first['left_hand']} R{first['right_hand']}"
                    cv2.putText(frame,f'{status} | {n/max(.001,time.monotonic()-started):.1f} fps',(8,25),0,.65,(255,255,255),2)
                    cv2.imshow('XRay Lab | Esc',frame)
                    if cv2.waitKey(1)==27 or cv2.getWindowProperty('XRay Lab | Esc',cv2.WND_PROP_VISIBLE)<1:
                        break
                ok,frame = cap.read()
    finally:
        cap.release()
        if z:
            z.writestr('obj.names','\n'.join(labels)+'\n')
            z.writestr('obj.data',f'classes = {len(labels)}\ntrain = data/train.txt\nnames = data/obj.names\nbackup = backup/\n')
            z.writestr('train.txt','\n'.join(names)+'\n')
            z.close()
        if not args.headless:
            cv2.destroyAllWindows()
        print(n,'frames,',total,'crossings,',round(n/max(.001,time.monotonic()-started),2),'fps')


if __name__ == '__main__':
    main()
