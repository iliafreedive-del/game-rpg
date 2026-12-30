"""Full YOLO training from local XRay Lab ZIP files, with separate evaluation."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile

from PIL import Image
from box_server import Detector, evaluate, read_zip
from train_boxes import review_status


def prepare(root, archives, check):
    seen = set()
    counts = {}
    for split, sources in [('train', archives), ('val', [check])]:
        for kind in ('images', 'labels'):
            (root/kind/split).mkdir(parents=True)
        frames = boxes = negatives = 0
        for archive in sources:
            for _, im, labels in read_zip(archive):
                digest = hashlib.sha256(im.tobytes()).digest()
                if digest in seen:
                    raise ValueError('Повтор снимка в обучении или проверке')
                seen.add(digest)
                im.save(root/'images'/split/f'{frames}.png')
                lines = [f'0 {(l+r)/2} {(t+b)/2} {r-l} {b-t}' for l,t,r,b in labels]
                (root/'labels'/split/f'{frames}.txt').write_text('\n'.join(lines), encoding='utf8')
                frames += 1
                boxes += len(labels)
                negatives += int(not labels)
        if not boxes or not negatives:
            raise ValueError(f'{split}: нужны снимки с коробками и без них')
        counts[split] = dict(frames=frames, boxes=boxes, negatives=negatives)
    config = root/'boxes.yaml'
    config.write_text(json.dumps(dict(path=root.resolve().as_posix(), train='images/train',
                                      val='images/val', names=['box'])), encoding='utf8')
    return config, counts


def augment(root, count, seed=42):
    """Create training-only zooms with clipped annotations and varied exposure."""
    from PIL import Image, ImageEnhance, ImageOps
    from random import Random
    from box_server import labels
    rng = Random(seed)
    images, texts = root/'images/train', root/'labels/train'
    sources = sorted(images.glob('*.png'))
    total = 0
    for i in range(count):
        src = sources[i % len(sources)]
        boxes = labels((texts/(src.stem+'.txt')).read_text())
        with Image.open(src) as frame:
            w, h = frame.size
            if boxes:
                x,y,r,b = rng.choice(boxes)
                scale = min(1., max(r-x,b-y)*rng.uniform(1.7,3.8))
                scale = max(.32,scale)
                left = rng.uniform(max(0,r-scale),min(x,1-scale))
                top = rng.uniform(max(0,b-scale),min(y,1-scale))
            else:
                scale = rng.uniform(.5,1.)
                left,top = [rng.uniform(0,1-scale) for _ in range(2)]
            x0,y0 = int(w*left),int(h*top)
            x1,y1 = min(w,max(x0+1,round(w*(left+scale)))),min(h,max(y0+1,round(h*(top+scale))))
            crop = frame.crop((x0,y0,x1,y1))
        flip = rng.random() < .5
        if flip:
            crop = ImageOps.mirror(crop)
        crop = ImageEnhance.Brightness(crop).enhance(rng.uniform(.65,1.3))
        crop = ImageEnhance.Contrast(crop).enhance(rng.uniform(.8,1.2))
        rows = []
        for x,y,r,b in boxes:
            l,t = max(0,x*w-x0),max(0,y*h-y0)
            right,bottom = min(x1,r*w)-x0,min(y1,b*h)-y0
            bw,bh = (right-l)/crop.width,(bottom-t)/crop.height
            if min(bw,bh) < .03:
                continue
            cx,cy = (l+right)/(2*crop.width),(t+bottom)/(2*crop.height)
            rows.append(f'0 {1-cx if flip else cx} {cy} {bw} {bh}')
        crop.save(images/f'zoom{i}.png')
        (texts/f'zoom{i}.txt').write_text('\n'.join(rows))
        total += len(rows)
    return dict(frames=count, boxes=total)


def fit(weights, data, root, epochs, device, export_size):
    os.environ['YOLO_AUTOINSTALL'] = 'false'
    os.environ['YOLO_OFFLINE'] = 'true'
    from ultralytics import YOLO
    model = YOLO(str(weights.resolve(strict=True)))
    if model.task != 'detect':
        raise ValueError('Нужны веса YOLO detect')
    if device == 'cpu':
        import torch
        model.add_callback('on_pretrain_routine_start', lambda trainer: torch.set_num_threads(2))
    model.train(data=str(data), epochs=epochs, imgsz=320, batch=4, device=device,
                workers=0, project=str(root), name='fit', plots=False, seed=42,
                optimizer='AdamW', lr0=.001, warmup_epochs=1, close_mosaic=4,
                val=False, amp=False, patience=0, freeze=0, verbose=False)
    # Fixed final epoch avoids checkpoint selection on validation metrics.
    last = Path(model.trainer.last)
    return Path(YOLO(str(last)).export(format='onnx', imgsz=export_size, dynamic=False,
                                      simplify=False, opset=17, device='cpu'))


def combined_status(reports):
    outcomes = [review_status(report['models']) for report in reports]
    if 'rejected' in outcomes:
        return 'rejected'
    return 'manual_review' if all(v == 'manual_review' for v in outcomes) else 'no_gain'


def verify_extra(root, raw):
    def fingerprint(image):
        return hashlib.sha256(image.convert('RGB').tobytes()).digest()
    seen = set()
    for path in (root/'images').glob('*/*.png'):
        with Image.open(path) as image:
            seen.add(fingerprint(image))
    count = 0
    for _, im, labels in read_zip(raw):
        key = fingerprint(im)
        if key in seen:
            raise ValueError('Повтор снимка в дополнительной проверке')
        seen.add(key)
        count += len(labels)
    if not count:
        raise ValueError('Нет размеченных объектов в дополнительной проверке')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--train', nargs='+', type=Path, required=True)
    parser.add_argument('--check', type=Path, required=True)
    parser.add_argument('--extra-check', type=Path)
    parser.add_argument('--weights', type=Path, required=True)
    parser.add_argument('--base', type=Path, required=True)
    parser.add_argument('--index', type=int, default=1)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--export-size', type=int, choices=[320,640], default=640)
    parser.add_argument('--augment', type=int, default=0)
    parser.add_argument('--epochs', type=int, default=25)
    parser.add_argument('--device', default='cpu')
    args = parser.parse_args()
    if args.augment < 0 or args.epochs < 1 or args.out.exists():
        parser.error('Укажите новую папку и положительное число эпох')
    check = args.check.read_bytes()
    base = Detector(args.base, args.index, 'cpu')
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        data, counts = prepare(root, [p.read_bytes() for p in args.train], check)
        extra = args.extra_check.read_bytes() if args.extra_check else None
        if extra is not None:
            verify_extra(root, extra)
        counts['augmented'] = augment(root, args.augment)
        print(counts, flush=True)
        path = fit(args.weights, data, root, args.epochs, args.device, args.export_size)
        models = {'base':base, 'candidate':Detector(path, 0, 'cpu')}
        report = evaluate(check, models, .5)
        checks = [report]
        if extra is not None:
            report['extra'] = evaluate(extra, models, .5)
            checks.append(report['extra'])
        status = combined_status(checks)
        report.update(status=status, split=counts, epochs=args.epochs, export_size=args.export_size, class_index=0)
        args.out.mkdir(parents=True, exist_ok=False)
        (args.out/'report.json').write_text(json.dumps(report,indent=2), encoding='utf8')
        if status == 'manual_review':
            (args.out/'candidate.onnx').write_bytes(path.read_bytes())
        print(status)
        for name, row in report['models'].items():
            print(name, {k:v for k,v in row.items() if k != 'frames'})


if __name__ == '__main__':
    main()
