"""Full YOLO training from local XRay Lab ZIP files, with separate evaluation."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import tempfile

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


def fit(weights, data, root, epochs, device):
    os.environ['YOLO_AUTOINSTALL'] = 'false'
    os.environ['YOLO_OFFLINE'] = 'true'
    from ultralytics import YOLO
    model = YOLO(str(weights.resolve(strict=True)))
    if model.task != 'detect':
        raise ValueError('Нужны веса YOLO detect')
    model.train(data=str(data), epochs=epochs, imgsz=320, batch=4, device=device,
                workers=0, project=str(root), name='fit', plots=False, seed=42,
                optimizer='AdamW', lr0=.001, warmup_epochs=1, close_mosaic=4,
                val=False, amp=False, patience=0, freeze=0, verbose=False)
    # Fixed final epoch avoids checkpoint selection on validation metrics.
    last = Path(model.trainer.last)
    return Path(YOLO(str(last)).export(format='onnx', imgsz=640, dynamic=False,
                                      simplify=False, opset=17, device='cpu'))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--train', nargs='+', type=Path, required=True)
    parser.add_argument('--check', type=Path, required=True)
    parser.add_argument('--weights', type=Path, required=True)
    parser.add_argument('--base', type=Path, required=True)
    parser.add_argument('--index', type=int, default=1)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--epochs', type=int, default=25)
    parser.add_argument('--device', default='cpu')
    args = parser.parse_args()
    if args.epochs < 1 or args.out.exists():
        parser.error('Укажите новую папку и положительное число эпох')
    check = args.check.read_bytes()
    base = Detector(args.base, args.index, 'cpu')
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        data, counts = prepare(root, [p.read_bytes() for p in args.train], check)
        print(counts, flush=True)
        path = fit(args.weights, data, root, args.epochs, args.device)
        models = {'base':base, 'candidate':Detector(path, 0, 'cpu')}
        report = evaluate(check, models, .5)
        status = review_status(report['models'])
        report.update(status=status, split=counts, epochs=args.epochs, class_index=0)
        args.out.mkdir(parents=True, exist_ok=False)
        (args.out/'report.json').write_text(json.dumps(report,indent=2), encoding='utf8')
        if status == 'manual_review':
            (args.out/'candidate.onnx').write_bytes(path.read_bytes())
        print(status)
        for name, row in report['models'].items():
            print(name, {k:v for k,v in row.items() if k != 'frames'})


if __name__ == '__main__':
    main()
