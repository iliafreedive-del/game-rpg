"""Local motion capture. Outputs normalized image and estimated hip-relative 3D points."""
import argparse
import csv
import json
import math
import time
from pathlib import Path


def angle(a, b, c):
    u = [x-y for x, y in zip(a,b)]
    v = [x-y for x, y in zip(c,b)]
    size = math.hypot(*u)*math.hypot(*v)
    if size < 1e-6:
        return None
    return round(math.degrees(math.acos(max(-1,min(1,sum(x*y for x,y in zip(u,v))/size)))),2)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('source', help='video, RTSP URL or camera index')
    parser.add_argument('out', type=Path, help='new output directory')
    parser.add_argument('--crop', nargs=4, type=int, metavar=('X','Y','W','H'))
    parser.add_argument('--stride', type=int, default=1)
    parser.add_argument('--start', type=int, default=0)
    parser.add_argument('--limit', type=int, default=0)
    parser.add_argument('--model', help='optional local Ultralytics detection weights')
    parser.add_argument('--zone', nargs=4, type=float, metavar=('LEFT','TOP','RIGHT','BOTTOM'))
    args = parser.parse_args()
    if args.stride<1 or args.start<0 or args.limit<0:
        parser.error('Invalid frame range')
    if args.zone:
        l,t,r,b=args.zone
        if not (args.model and 0<=l<r<=1 and 0<=t<b<=1):
            parser.error('Use --model and a normalized zone')
    import cv2
    import mediapipe as mp
    model=None
    if args.model:
        from ultralytics import YOLO
        model=YOLO(str(Path(args.model).resolve(strict=True)))
    live=args.source.isdigit() or '://' in args.source
    cap=cv2.VideoCapture(int(args.source) if args.source.isdigit() else args.source)
    if not cap.isOpened():
        parser.error('Source unavailable')
    fps=cap.get(cv2.CAP_PROP_FPS)
    if not live and not fps>0:
        parser.error('Missing frame rate')
    if args.start and (live or not cap.set(cv2.CAP_PROP_POS_FRAMES,args.start)):
        parser.error('Cannot seek')
    args.out.mkdir(parents=True,exist_ok=False)
    previous={}
    inside=set()
    start=time.monotonic()
    index=args.start
    try:
        with mp.solutions.pose.Pose(model_complexity=1,min_detection_confidence=.42,min_tracking_confidence=.4) as pose, \
             (args.out/'motion.jsonl').open('w', encoding='utf8') as log, \
             (args.out/'angles.csv').open('w', newline='') as csvfile:
            rows=csv.writer(csvfile)
            triples={name+'_'+side:tuple(i+s for i in ids) for name,ids in
                     [('elbow',(11,13,15)),('knee',(23,25,27)),('hip',(11,23,25)),('shoulder',(13,11,23))]
                     for s,side in enumerate(('left','right'))}
            rows.writerow(['frame','seconds',*triples])
            while not args.limit or index-args.start<args.limit:
                ok,frame=cap.read()
                if not ok:
                    break
                stamp=time.monotonic()-start if live else index/fps
                if args.crop:
                    x,y,w,h=args.crop
                    if min(x,y)<0 or min(w,h)<1 or x+w>frame.shape[1] or y+h>frame.shape[0]:
                        raise ValueError('Crop outside image')
                    frame=frame[y:y+h,x:x+w]
                pred=pose.process(cv2.cvtColor(frame,cv2.COLOR_BGR2RGB))
                points=[]; world=[]; angles={}; velocity={}
                if pred.pose_landmarks and pred.pose_world_landmarks:
                    points=[[p.x,p.y,p.z,p.visibility] for p in pred.pose_landmarks.landmark]
                    world=[[p.x,p.y,p.z] for p in pred.pose_world_landmarks.landmark]
                    for name,ids in triples.items():
                        if min(points[i][3] for i in ids)>=.5:
                            value=angle(*(world[i] for i in ids))
                            if value is not None:
                                angles[name]=value
                                if name in previous and 0<stamp-last<.5:
                                    velocity[name]=round((value-previous[name])/(stamp-last),2)
                previous,last=angles,stamp
                objects=[]; current=set()
                if model:
                    result=model.track(frame,persist=True,verbose=False,tracker='bytetrack.yaml')[0]
                    for box in result.boxes:
                        x1,y1,x2,y2=box.xyxyn[0].tolist()
                        uid=int(box.id.item()) if box.id is not None else None
                        obj=dict(id=uid,label=result.names[int(box.cls.item())],confidence=float(box.conf.item()),box=[x1,y1,x2,y2])
                        if args.zone and uid is not None and l<=(x1+x2)/2<=r and t<=y2<=b:
                            current.add(uid)
                            obj['zone']='inside' if uid in inside else 'entered'
                        objects.append(obj)
                    inside=current
                rows.writerow([index,stamp,*[angles.get(k) for k in triples]])
                print(json.dumps(dict(frame=index,seconds=stamp,points=points,world=world,angles=angles,
                                      degrees_per_second=velocity,objects=objects),allow_nan=False),file=log)
                index+=args.stride
                for _ in range(args.stride-1):
                    if not cap.grab():
                        return
    finally:
        cap.release()


if __name__=='__main__':
    main()
