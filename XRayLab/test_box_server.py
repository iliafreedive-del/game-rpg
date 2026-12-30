import io
import unittest
import zipfile
from PIL import Image
from box_server import evaluate, labels, score


def sample(missing=False):
    data, jpg = io.BytesIO(), io.BytesIO()
    Image.new('RGB', (40, 40)).save(jpg, 'JPEG')
    with zipfile.ZipFile(data, 'w') as z:
        z.writestr('classes.txt', 'box')
        for i in range(2):
            z.writestr(f'images/{i}.jpg', jpg.getvalue())
            if i or not missing:
                z.writestr(f'labels/{i}.txt', '' if i else '0 0.5 0.5 0.5 0.5')
    return data.getvalue()


class BoxTest(unittest.TestCase):
    def test_compare(self):
        models = {'silent': lambda *_: [], 'always': lambda *_: [(.9, (.25,.25,.75,.75))]}
        r = evaluate(sample(), models, .5)
        self.assertEqual(r['negatives'], 1)
        self.assertEqual(r['models']['silent']['recall'], 0)
        self.assertIsNone(r['models']['silent']['precision'])
        self.assertEqual(r['models']['always']['precision'], .5)
        self.assertEqual(r['models']['always']['recall'], 1)

    def test_invalid(self):
        for bad in ['0 nan 0 1 1','0 .1 .1 .6 .6','1 0 0 1 1','0 .5 .5 0 0']:
            with self.assertRaises(ValueError):
                labels(bad)

    def test_missing_is_not_negative(self):
        with self.assertRaises(ValueError):
            evaluate(sample(True), {}, .5)

    def test_duplicate_prediction(self):
        box = (0,0,1,1)
        self.assertEqual(score([(.9,box),(.8,box)], [box]), (1,1,0))

    def test_wrong_place(self):
        self.assertEqual(score([(.99,(0,0,.2,.2))], [(.5,.5,1,1)]), (0,1,1))

class FrameTest(unittest.TestCase):
    def setUp(self):
        buf = io.BytesIO()
        Image.new('RGB', (40, 30)).save(buf, 'JPEG')
        self.jpeg = buf.getvalue()

    def test_frame(self):
        from box_server import analyze_frame
        def model(im, t):
            self.assertEqual(im.size, (40, 30))
            self.assertEqual(t, .7)
            return [(.8, (.1, .2, .4, .6))]
        result = analyze_frame(self.jpeg, {'a': model}, 'a', .7)
        self.assertEqual(result['predictions'][0][0], .8)
        self.assertGreaterEqual(result['ms'], 0)

    def test_invalid_frame(self):
        from box_server import analyze_frame
        with self.assertRaises(OSError):
            analyze_frame(b'bad', {'a': None}, 'a', .7)
        with self.assertRaises(ValueError):
            analyze_frame(self.jpeg, {}, 'a', .7)
        with self.assertRaises(ValueError):
            analyze_frame(self.jpeg, {'a': None}, 'a', float('nan'))

    def test_oversize(self):
        from box_server import analyze_frame
        buf = io.BytesIO()
        Image.new('RGB', (1281, 50)).save(buf, 'JPEG')
        with self.assertRaises(ValueError):
            analyze_frame(buf.getvalue(), {'a': None}, 'a', .7)
