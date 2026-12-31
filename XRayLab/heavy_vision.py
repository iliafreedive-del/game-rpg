"""COCO V2 models for local factory inference. No image uploads."""
from pathlib import Path
import hashlib
import os
import tempfile
import urllib.request

MODELS = {
    'mask': ('maskrcnn_resnet50_fpn_v2_coco-73cbd019.pth',
             '73cbd0190fcbe3ba339921fbce2c3a0b6bb9126c9a133c85e43a2a8e060a109e'),
    'boxes': ('fasterrcnn_resnet50_fpn_v2_coco-dd69338a.pth',
              'dd69338a24b8d7381807e247652bdc356325bcbaf1cd3e092e00e0a1a58706bf')
}


def checkpoint(name):
    filename, digest = MODELS[name]
    root = Path(os.getenv('HEDIN_MODELS', Path.home()/'.hedin/models'))
    root.mkdir(exist_ok=True, parents=True)
    file = root/filename
    if not file.exists():
        with tempfile.NamedTemporaryFile(dir=root, delete=False) as tmp:
            temp = Path(tmp.name)
        try:
            urllib.request.urlretrieve('https://download.pytorch.org/models/'+filename, temp)
            if hashlib.sha256(temp.read_bytes()).hexdigest() != digest:
                raise ValueError('Weight checksum mismatch')
            os.replace(temp, file)
        finally:
            temp.unlink(missing_ok=True)
    if hashlib.sha256(file.read_bytes()).hexdigest() != digest:
        raise ValueError('Invalid checkpoint '+filename)
    return file


class Heavy:
    def __init__(self, name, device, threshold):
        import torch
        from torchvision.models import detection as det
        self.torch = torch
        self.device = torch.device(device)
        if name == 'mask':
            create, weights = det.maskrcnn_resnet50_fpn_v2, det.MaskRCNN_ResNet50_FPN_V2_Weights
        else:
            create, weights = det.fasterrcnn_resnet50_fpn_v2, det.FasterRCNN_ResNet50_FPN_V2_Weights
        self.names = weights.DEFAULT.meta['categories']
        self.net = create(weights=None, weights_backbone=None, box_score_thresh=threshold)
        self.net.load_state_dict(torch.load(checkpoint(name), map_location='cpu', weights_only=True))
        self.net.eval().to(self.device)

    def __call__(self, images, preview=False):
        import cv2, numpy as np
        torch = self.torch
        with torch.inference_mode():
            batch = [torch.from_numpy(im[:,:,::-1].copy()).permute(2,0,1).to(
                self.device, dtype=torch.float32).div_(255) for im in images]
            outputs = self.net(batch)
            result = []
            for im, out in zip(images, outputs):
                rows = []
                for i, (box, label, score) in enumerate(zip(out['boxes'].tolist(),
                        out['labels'].tolist(), out['scores'].tolist())):
                    name = self.names[label]
                    x,y,r,b = map(round, box)
                    rows.append(dict(label=name, score=round(score,4), xyxy=[x,y,r,b]))
                    if preview:
                        color = (90,240,175) if name=='person' else (255,190,75)
                        if 'masks' in out:
                            mask = (out['masks'][i,0,y:b,x:r]>.5).cpu().numpy()
                            roi = im[y:b,x:r]
                            roi[mask] = roi[mask]*.6 + np.asarray(color)*.4
                        cv2.rectangle(im,(x,y),(r,b),color,2)
                        cv2.putText(im,f'{name} {score:.0%}',(x,max(18,y-4)),0,.55,color,2)
                result.append(rows)
            return result

