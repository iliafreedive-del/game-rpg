"""Fit YOLO11 class convolutions on CPU. Keep localization and backbone frozen."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile

import numpy as np
import onnx
from onnx import helper, numpy_helper
import onnxruntime as ort
from PIL import ImageOps, ImageEnhance

from box_server import Detector, evaluate, preprocess, read_zip


def validate_split(train, check):
    seen = set()
    for data in (train, check):
        positive = negative = 0
        for _, image, labels in read_zip(data):
            key = hashlib.sha256(image.tobytes()).digest()
            if key in seen:
                raise ValueError('Повтор одного снимка в архивах')
            seen.add(key)
            positive += len(labels)
            negative += int(not labels)
        if not positive or not negative:
            raise ValueError('Каждому архиву нужны примеры с коробками и без них')


def overlap(pred, truth):
    x, y, w, h = pred[:4]
    best = np.zeros_like(x)
    for l, t, r, b in truth:
        iw = np.minimum(x+w/2, r)-np.maximum(x-w/2, l)
        ih = np.minimum(y+h/2, b)-np.maximum(y-h/2, t)
        inter = np.maximum(0, iw)*np.maximum(0, ih)
        best = np.maximum(best, inter/np.maximum(w*h+(r-l)*(b-t)-inter, 1e-8))
    return best


def fit(x, y, prior):
    # Regularized logistic loss with extra weight on scarce positives.
    x = np.column_stack((x, np.ones(len(x))))
    weight = np.where(y, 3., 1.)
    beta = prior.copy().astype(float)
    reg = np.eye(len(beta))*28
    def loss(v):
        z = x@v
        return weight@(np.logaddexp(0, z)-y*z) + .5*(v-prior)@reg@(v-prior)
    for _ in range(30):
        p = 1/(1+np.exp(-np.clip(x@beta, -35, 35)))
        grad = x.T@(weight*(p-y))+reg@(beta-prior)
        hess = (x.T*(weight*p*(1-p)))@x+reg
        step = np.linalg.solve(hess, grad)
        before = loss(beta)
        while loss(beta-step) > before and np.linalg.norm(step) > 1e-6:
            step *= .5
        beta -= step
        if np.linalg.norm(step) < .0001:
            break
    return beta


def variants(im, labels):
    yield im, labels
    yield ImageOps.mirror(im), [(1-r,t,1-l,b) for l,t,r,b in labels]
    # Simulate the camera moving closer; clip the visible labels.
    for l,t,r,b in labels:
        side = min(1., max(r-l,b-t)*4)
        x = max(0., min((l+r-side)/2, 1-side))
        y = max(0., min((t+b-side)/2, 1-side))
        clipped = []
        for u,v,w,h in labels:
            a = (max(0,(u-x)/side), max(0,(v-y)/side),
                 min(1,(w-x)/side), min(1,(h-y)/side))
            if a[2]-a[0]>.04 and a[3]-a[1]>.04:
                clipped.append(a)
        crop = im.crop((x*im.width,y*im.height,(x+side)*im.width,(y+side)*im.height))
        yield ImageEnhance.Brightness(crop).enhance(1.15), clipped


def train(base, raw, index):
    m = onnx.load(str(base), load_external_data=False)
    initial = {t.name: t for t in m.graph.initializer}
    heads = []
    for level in range(3):
        name = f'model.23.cv3.{level}.2.weight'
        node = next((n for n in m.graph.node if n.op_type == 'Conv' and n.input[1] == name), None)
        if node is None or not 0 <= index < initial[name].dims[0]:
            raise ValueError('Ожидается совместимый YOLO11 detect и индекс класса')
        heads.append((initial[name], initial[node.input[2]]))
        m.graph.output.append(helper.make_tensor_value_info(node.input[0], onnx.TensorProto.FLOAT, None))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(m.SerializeToString(), options, providers=['CPUExecutionProvider'])
    del m.graph.output[-3:]
    rng = np.random.default_rng(42)
    batches = [[], [], []]
    for _, im, labels in read_zip(raw):
        for image, truth in variants(im, labels):
            inp, w, h, dx, dy = preprocess(image)
            output, *features = session.run(None, {session.get_inputs()[0].name: inp})
            if output.shape[-1] != 8400 or len(features) != 3:
                raise ValueError('Несовместимые выходы ONNX')
            boxes = [(l*w+dx,t*h+dy,r*w+dx,b*h+dy) for l,t,r,b in truth]
            quality = overlap(output[0], boxes)
            start = 0
            for batch, feature in zip(batches, features):
                x = feature[0].reshape(feature.shape[1], -1).T
                end = start+len(x)
                q = quality[start:end]
                scores = output[0, 4+index, start:end]
                size = feature.shape[-1]
                cy, cx = (np.indices((size, size)).reshape(2, -1)+.5)*(640/size)
                pos = []
                for l,t,r,b in boxes:
                    # Train the matching scale near the object center.
                    extent = max(r-l,b-t)*size/640
                    if not 3 <= extent <= 13:
                        continue
                    d2 = ((cx-(l+r)/2)/(r-l))**2 + ((cy-(t+b)/2)/(b-t))**2
                    valid = np.flatnonzero((q >= .55) & (d2 < .075))
                    pos.extend(valid[np.argsort(d2[valid] - .15*q[valid])[:4]])
                pos = np.unique(np.asarray(pos, dtype=int))
                neg = np.flatnonzero(q < .4)
                hard = neg[np.argsort(-scores[neg])[:64]]
                ids = np.unique(np.r_[pos, hard, rng.permutation(neg)[:1024]])
                batch.append((x[ids], np.isin(ids, pos)))
                start = end
    counts = []
    for (kernel, bias), batch in zip(heads, batches):
        x, y = [np.concatenate(v) for v in zip(*batch)]
        counts.append(int(y.sum()))
        if not y.any():
            continue
        w, b = [numpy_helper.to_array(t).copy() for t in (kernel, bias)]
        beta = fit(x, y, np.r_[w[index,:,0,0], b[index]])
        w[index,:,0,0], b[index] = beta[:-1], beta[-1]
        for t, val in [(kernel,w), (bias,b)]:
            t.CopyFrom(numpy_helper.from_array(val, t.name))
    if not sum(counts):
        raise ValueError('Нет подходящих предложений рамок. Нужна другая базовая модель.')
    onnx.checker.check_model(m)
    return m, counts


def review_status(rows):
    base, new = rows['base'], rows['candidate']
    if new['fp'] > base['fp'] or new['fn'] > base['fn']:
        return 'rejected'
    if new['tp'] > 0 and (new['tp'] > base['tp'] or new['fp'] < base['fp']):
        return 'manual_review'
    return 'no_gain'


def main():
    parser = argparse.ArgumentParser()
    for name in ('base', 'train_zip', 'check_zip', 'out'):
        parser.add_argument(name, type=Path)
    parser.add_argument('--index', type=int, default=1)
    args = parser.parse_args()
    if args.out.exists():
        parser.error('Укажите новую папку для результата')
    train_zip, check_zip = args.train_zip.read_bytes(), args.check_zip.read_bytes()
    validate_split(train_zip, check_zip)
    model, counts = train(args.base, train_zip, args.index)
    with tempfile.TemporaryDirectory() as d:
        path = Path(d)/'candidate.onnx'
        onnx.save(model, path)
        models = {'base':Detector(args.base,args.index,'cpu'), 'candidate':Detector(path,args.index,'cpu')}
        report = evaluate(check_zip, models, .5)
        status = review_status(report['models'])
        print('Статус:', status)
        report.update(positive_anchors=counts, class_index=args.index, status=status,
                      train_sha256=hashlib.sha256(train_zip).hexdigest(),
                      check_sha256=hashlib.sha256(check_zip).hexdigest(),
                      base_sha256=hashlib.sha256(args.base.read_bytes()).hexdigest())
        args.out.mkdir(parents=True, exist_ok=False)
        (args.out/'report.json').write_text(json.dumps(report,indent=2), encoding='utf-8')
        if status == 'manual_review':
            (args.out/'candidate.onnx').write_bytes(path.read_bytes())
        for name, row in report['models'].items():
            print(name, {k:v for k,v in row.items() if k != 'frames'})


if __name__ == '__main__':
    main()
