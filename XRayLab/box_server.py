"""Loopback-only evaluation of XRay Lab ZIP exports and local YOLO detection models."""
import argparse
import io
import json
import math
import re
import time
import zipfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from PIL import Image

LIMIT = 64 * 1024**2


def corners(x, y, w, h):
    return x-w/2, y-h/2, x+w/2, y+h/2


def labels(text):
    result = []
    for line in text.splitlines():
        if not line.strip():
            continue
        fields = line.split()
        if len(fields) != 5 or fields[0] != '0':
            raise ValueError('Ожидается класс 0 и четыре координаты')
        x, y, w, h = map(float, fields[1:])
        box = corners(x, y, w, h)
        if not (w > 0 and h > 0 and all(-1e-6 <= v <= 1.000001 for v in box)):
            raise ValueError('Рамка выходит за границы кадра')
        if box in result or len(result) >= 100:
            raise ValueError('Повторы или слишком много рамок')
        result.append(box)
    return result


def read_zip(raw):
    if len(raw) > LIMIT:
        raise ValueError('Архив больше 64 МиБ')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        names = z.namelist()
        ids = sorted(int(m[1]) for n in names if (m := re.fullmatch(r'images/([0-9]{1,6})\.jpg', n)))
        expected = {'classes.txt'} | {f'images/{i}.jpg' for i in ids} | {f'labels/{i}.txt' for i in ids}
        if not 1 <= len(ids) <= 50 or set(names) != expected or len(names) != len(expected):
            raise ValueError('Нужны 1–50 пар JPG и TXT из XRay Lab без лишних файлов')
        if sum(f.file_size for f in z.infolist()) > LIMIT or any(
                f.file_size > (5*1024**2 if f.filename.endswith('.jpg') else 16384)
                or f.compress_type not in (0, 8) or f.flag_bits & 1 for f in z.infolist()):
            raise ValueError('Недопустимый размер или формат архива')
        if z.read('classes.txt').strip() != b'box':
            raise ValueError('Ожидается класс box')
        for i in ids:
            truth = labels(z.read(f'labels/{i}.txt').decode())
            with Image.open(io.BytesIO(z.read(f'images/{i}.jpg')), formats=['JPEG']) as im:
                if max(im.size) > 1280:
                    raise ValueError('Размер снимка превышает 1280 пикселей')
                yield i, im.convert('RGB'), truth


def iou(a, b):
    def area(r):
        return max(0, r[2]-r[0])*max(0, r[3]-r[1])
    inter = area((max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])))
    return inter / max(1e-12, area(a)+area(b)-inter)


def best_overlaps(pred, truth):
    """Diagnostic only. A single prediction can overlap several labels."""
    return [round(max((iou(b, label) for _, b in pred), default=0.), 4) for label in truth]


def score(pred, truth):
    remaining = list(truth)
    for _, box in sorted(pred, reverse=True):
        best = max(remaining, key=lambda b: iou(box, b), default=None)
        if best and iou(box, best) >= .5:
            remaining.remove(best)
    hits = len(truth)-len(remaining)
    return hits, len(pred)-hits, len(remaining)


PROVIDERS = {'cuda': 'CUDAExecutionProvider', 'directml': 'DmlExecutionProvider',
             'coreml': 'CoreMLExecutionProvider', 'cpu': 'CPUExecutionProvider'}


def choose_provider(device, available):
    if device == 'auto':
        return next(v for v in PROVIDERS.values() if v in available)
    target = PROVIDERS[device]
    if target not in available:
        raise ValueError(f'{target} недоступен. Доступны {", ".join(available)}')
    return target


def profile_nodes(events):
    counts = {}
    for e in events:
        attrs = e.get('args', {})
        name = attrs.get('provider')
        if e.get('cat') == 'Node' and name and not attrs.get('op_name', '').startswith('Memcpy'):
            counts[name] = counts.get(name, 0) + 1
    return counts


def box_prompts(path):
    """Fixed CLIP B/32 tokens: cardboard box, box, package, shelf, chair."""
    import numpy as np
    import onnxruntime as ort
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    text = ort.InferenceSession(str(path), options, providers=[PROVIDERS['cpu']])
    tokens = [[19845, 2063], [2063], [7053], [10955], [4269]]
    ids = np.zeros((len(tokens), 77), dtype=np.int64)
    for i, words in enumerate(tokens):
        ids[i, :len(words)+2] = [49406, *words, 49407]
    emb = text.run(['text_embeds'], {'input_ids': ids, 'attention_mask': (ids > 0).astype('int64')})[0]
    return (emb/np.linalg.norm(emb, axis=1, keepdims=True))[None]


def world_output(scores, boxes):
    import numpy as np
    if boxes.shape != (1, scores.shape[1], 4) or scores.shape != (1, boxes.shape[1], 5):
        raise ValueError('Неверные выходы YOLO-World')
    x, y, r, b = boxes[0].T
    # Merge only the two box synonyms. Other prompts compete as negatives.
    s = scores[0].T
    return np.vstack(((x+r)/2, (y+b)/2, r-x, b-y, np.maximum(s[0], s[1]), s[2:]))


def open_session(path, device, extra):
    import tempfile
    import numpy as np
    import onnxruntime as ort
    provider = choose_provider(device, ort.get_available_providers())
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    if provider == PROVIDERS['directml']:
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    with tempfile.TemporaryDirectory() as folder:
        options.enable_profiling = True
        options.profile_file_prefix = str(Path(folder)/'warmup')
        providers = [provider] if provider == PROVIDERS['cpu'] else [provider, PROVIDERS['cpu']]
        session = ort.InferenceSession(str(path), options, providers=providers)
        session.disable_fallback()
        try:
            inp = session.get_inputs()[0]
            if inp.shape[1:] not in ([3, 320, 320], [3, 640, 640]) or inp.type != 'tensor(float)':
                raise ValueError('Ожидается квадратный вход RGB float32, 320 или 640')
            session.run(None, {inp.name: np.zeros((1, *inp.shape[1:]), dtype=np.float32), **extra})
        finally:
            trace = session.end_profiling()
        nodes = profile_nodes(json.loads(Path(trace).read_bytes()))
    if device not in ('auto', 'cpu') and not nodes.get(provider):
        raise RuntimeError(f'{provider} не подтверждён профилем. Узлы: {nodes}')
    return session, nodes


def preprocess(image, size=640):
    import numpy as np
    scale = size/max(image.size)
    w, h = [max(1, round(d*scale)) for d in image.size]
    dx, dy = (size-w)//2, (size-h)//2
    padded = Image.new('RGB', (size, size), (114, 114, 114))
    padded.paste(image.resize((w, h)), (dx, dy))
    tensor = np.asarray(padded, dtype=np.float32).transpose(2, 0, 1)[None]/255
    return tensor, w, h, dx, dy


class Detector:
    def __init__(self, path, index, device='auto', text=None):
        self.extra = {'text_features': box_prompts(text)} if text else {}
        try:
            self.session, self.nodes = open_session(path, device, self.extra)
        except Exception as exc:
            if device != 'auto':
                raise
            print(f'Автовыбор не удался: {exc}. Повтор на CPU.', flush=True)
            self.session, self.nodes = open_session(path, 'cpu', self.extra)
        self.key = self.session.get_inputs()[0].name
        self.size = self.session.get_inputs()[0].shape[-1]
        if self.extra:
            self.index = 0
            return
        shape = self.session.get_outputs()[0].shape
        if (self.session.get_inputs()[0].shape != [1, 3, self.size, self.size] or
                len(shape) != 3 or shape[0] != 1 or shape[2] != 21*(self.size//32)**2 or not 0 <= index < shape[1]-4):
            raise ValueError('Нужен YOLO detect 320/640 с выходом [1,4+C,2100/8400] и верным индексом класса')
        self.index = index

    def __call__(self, image, threshold):
        import numpy as np
        tensor, w, h, dx, dy = preprocess(image, self.size)
        if self.extra:
            data = world_output(*self.session.run(['scores', 'boxes'], {self.key: tensor, **self.extra}))
        else:
            data = self.session.run(None, {self.key: tensor})[0][0]
        scores = data[4+self.index]
        keep = []
        for j in np.argsort(-scores)[:300]:
            conf = float(scores[j])
            if conf < threshold:
                break
            if not math.isfinite(conf) or conf > 1 or data[4:, j].argmax() != self.index:
                continue
            x, y, bw, bh = map(float, data[:4, j])
            box = corners((x-dx)/w, (y-dy)/h, bw/w, bh/h)
            if not all(map(math.isfinite, box)):
                continue
            box = tuple(max(0, min(1, v)) for v in box)
            if box[2] > box[0] and box[3] > box[1] and all(iou(box, b) < .5 for _, b in keep):
                keep.append((conf, box))
        return keep


def evaluate(raw, models, threshold):
    if not .01 <= threshold <= 1:
        raise ValueError('Порог должен быть от 0,01 до 1')
    levels = sorted({.05, .1, .2, .3, .4, .5, .6, .7, .8, .9, threshold})
    report = dict(frames=0, boxes=0, negatives=0, threshold=threshold, models={})
    for i, image, truth in read_zip(raw):
        report['frames'] += 1
        report['boxes'] += len(truth)
        report['negatives'] += int(not truth)
        for name, predict in models.items():
            row = report['models'].setdefault(name, dict(tp=0, fp=0, fn=0, frames=[]))
            start = time.perf_counter()
            # NMS is score-ordered. A weaker proposal cannot suppress a stronger one.
            all_pred = predict(image, levels[0])
            ms = round(1000*(time.perf_counter()-start), 1)
            if 'sweep' not in row:
                row['sweep'] = [dict(threshold=v, tp=0, fp=0, fn=0, negative_alerts=0) for v in levels]
            for point in row['sweep']:
                subset = [(s, b) for s, b in all_pred if s >= point['threshold']]
                hits, extras, misses = score(subset, truth)
                point['tp'] += hits
                point['fp'] += extras
                point['fn'] += misses
                point['negative_alerts'] += int(not truth and bool(extras))
                if point['threshold'] == threshold:
                    pred, tp, fp, fn = subset, hits, extras, misses
            row['tp'] += tp
            row['fp'] += fp
            row['fn'] += fn
            row['frames'].append(dict(id=i, tp=tp, fp=fp, fn=fn, ms=ms, predictions=pred, truth=truth,
                                      best_iou=best_overlaps(pred, truth)))
    for row in report['models'].values():
        tp, fp, fn = row['tp'], row['fp'], row['fn']
        row['precision'] = tp/(tp+fp) if tp+fp else None
        row['recall'] = tp/(tp+fn) if tp+fn else None
        row['mean_ms'] = round(sum(f['ms'] for f in row['frames'])/report['frames'], 1)
    return report


def analyze_frame(raw, models, name, threshold):
    if name not in models:
        raise ValueError('Выберите подключённую модель')
    if not .01 <= threshold <= 1:
        raise ValueError('Порог должен быть от 0,01 до 1')
    start = time.perf_counter()
    with Image.open(io.BytesIO(raw), formats=['JPEG']) as im:
        if max(im.size) > 1280:
            raise ValueError('Размер кадра превышает 1280 пикселей')
        predictions = models[name](im.convert('RGB'), threshold)
    return dict(predictions=predictions, ms=round(1000*(time.perf_counter()-start), 1))


class Handler(BaseHTTPRequestHandler):
    def send(self, code, body, mime):
        self.send_response(code)
        self.send_header('Content-Type', mime+'; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get('Host') != f'127.0.0.1:{self.server.server_port}':
            return self.send_error(403)
        if self.path == '/devices':
            return self.send(200, json.dumps([m.nodes for m in self.server.models.values()]).encode(), 'application/json')
        if self.path == '/models':
            return self.send(200, json.dumps(list(self.server.models)).encode(), 'application/json')
        if self.path != '/':
            return self.send_error(404)
        self.send(200, Path(__file__).with_name('box_lab.html').read_bytes(), 'text/html')

    def do_POST(self):
        host = f'127.0.0.1:{self.server.server_port}'
        frame = self.path == '/frame'
        mime = 'image/jpeg' if frame else 'application/zip'
        if (self.path not in ('/frame', '/evaluate') or self.headers.get('Host') != host or
                self.headers.get('Origin') != 'http://'+host or self.headers.get('Content-Type') != mime):
            return self.send_error(403)
        try:
            n = int(self.headers.get('Content-Length', '0'))
            if frame and not 0 < n <= 5*1024**2:
                raise ValueError('Кадр больше 5 МиБ')
            if not 0 < n <= LIMIT:
                raise ValueError('Выберите ZIP до 64 МиБ')
            threshold = float(self.headers['X-Threshold'] or '.5')
            raw = self.rfile.read(n)
            if frame:
                index = int(self.headers['X-Model'] or '-1')
                if not 0 <= index < len(self.server.models):
                    raise ValueError('Модель не подключена')
                name = list(self.server.models)[index]
                result = analyze_frame(raw, self.server.models, name, threshold)
            else:
                result = evaluate(raw, self.server.models, threshold)
            self.send(200, json.dumps(result, allow_nan=False).encode(), 'application/json')
        except Exception as exc:
            self.send(400, json.dumps({'error': str(exc)[:180]}).encode(), 'application/json')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--device', choices=['auto', *PROVIDERS], default='auto')
    parser.add_argument('--world', nargs=2, metavar=('VISION_ONNX', 'TEXT_ONNX'))
    parser.add_argument('--open', action='store_true')
    parser.add_argument('--model', action='append', nargs=2, metavar=('ONNX', 'CLASS'), default=[])
    args = parser.parse_args()
    with HTTPServer(('127.0.0.1', 8765), Handler) as server:
        server.models = {f'{i+1}. {Path(path).name} [{idx}]': Detector(path, int(idx), args.device)
                         for i, (path, idx) in enumerate(args.model)}
        if args.world:
            server.models['YOLO-World · эксперимент'] = Detector(args.world[0], 0, args.device, args.world[1])
        for name, model in server.models.items():
            print(name, model.nodes, flush=True)
        print('http://127.0.0.1:8765', flush=True)
        if args.open:
            import webbrowser
            webbrowser.open('http://127.0.0.1:8765/')
        server.serve_forever()
