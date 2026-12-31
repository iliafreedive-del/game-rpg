"""COCO WholeBody in pixel coordinates. No full-frame guesses without a detection."""
import hashlib
import os
from pathlib import Path
import tempfile
import urllib.request
import zipfile
import numpy as np

ROOT = 'https://download.openmmlab.com/mmpose/v1/projects/'
MODELS = {
    'human': ('rtmposev1/onnx_sdk/yolox_tiny_8xb8-300e_humanart-6f3252f9.zip',
              'ceb11c07298f95c50d7c5abeb906d03340c85f23aa79e3e66966e7fb6c307250'),
    'body': ('rtmw/onnx_sdk/rtmw-dw-l-m_simcc-cocktail14_270e-256x192_20231122.zip',
             '68db326c5c6f3273456f803eae0faf5440478369f2c3ee67258d2f36512e8d76')
}
ANGLES = {'left_elbow':(5,7,9),'right_elbow':(6,8,10),
          'left_knee':(11,13,15),'right_knee':(12,14,16),
          'left_hip':(5,11,13),'right_hip':(6,12,14),
          'left_shoulder':(7,5,11),'right_shoulder':(8,6,12)}


def model_file(key):
    url,digest = MODELS[key]
    folder = Path.home()/'.xraylab'
    folder.mkdir(exist_ok=True)
    file = folder/(key+'-'+digest[:10]+'.onnx')
    if not file.exists():
        print('Downloading',key,flush=True)
        with tempfile.TemporaryDirectory(dir=folder) as temp:
            path = Path(temp)/'model.onnx'
            archive = Path(temp)/'model.zip'
            with urllib.request.urlopen(ROOT+url,timeout=120) as r, archive.open('wb') as out:
                while chunk := r.read(1024**2):
                    out.write(chunk)
                    if out.tell()>160*1024**2:
                        raise ValueError('Archive size')
            with zipfile.ZipFile(archive) as z:
                member, = [i for i in z.infolist() if Path(i.filename).name=='end2end.onnx']
                if member.file_size>200*1024**2:
                    raise ValueError('Weights size')
                path.write_bytes(z.read(member))
            with path.open('rb') as f:
                if hashlib.file_digest(f,'sha256').hexdigest()!=digest:
                    raise ValueError('Unexpected weights '+key)
            os.replace(path,file)
    with file.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=digest:
            raise ValueError('Corrupt weights '+str(file))
    return str(file)


def load():
    from rtmlib import Wholebody
    return Wholebody(det=model_file('human'),det_input_size=(416,416),
                     pose=model_file('body'),pose_input_size=(192,256),
                     backend='onnxruntime',device='cpu')


def measure(points,scores):
    valid = scores>.5
    angles = {}
    for name,(i,j,k) in ANGLES.items():
        if not valid[[i,j,k]].all():
            continue
        a,b = points[i]-points[j],points[k]-points[j]
        scale = np.linalg.norm(a)*np.linalg.norm(b)
        if scale>1e-6:
            angles[name] = round(float(np.degrees(np.arccos(np.clip(a@b/scale,-1,1)))),1)
    return dict(angles_deg=angles,visible=int(valid.sum()),
                left_hand=int(valid[91:112].sum()),right_hand=int(valid[112:133].sum()))


def infer(model,frame):
    boxes = model.det_model(frame)
    if not len(boxes):
        return np.empty((0,133,2)),np.empty((0,133)),[]
    points,scores = model.pose_model(frame,bboxes=boxes)
    points,scores = np.asarray(points,dtype=float),np.asarray(scores,dtype=float)
    if points.shape!=(len(boxes),133,2) or scores.shape!=points.shape[:2]:
        raise ValueError('Expected COCO WholeBody 133')
    valid = np.isfinite(points).all(axis=2)&np.isfinite(scores)
    valid &= ((points>=0)&(points<[frame.shape[1],frame.shape[0]])).all(axis=2)
    scores[~valid] = 0
    points[~valid] = 0
    keep = (scores[:,:17]>.5).sum(axis=1)>=4
    points,scores = points[keep],scores[keep]
    return points,scores,[measure(p,s) for p,s in zip(points,scores)]
