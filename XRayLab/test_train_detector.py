import io
import tempfile
import unittest
import zipfile
from pathlib import Path
from PIL import Image
from train_detector import prepare


def archive(colors):
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, 'w') as z:
        z.writestr('classes.txt', 'box')
        for i, color in enumerate(colors):
            frame = io.BytesIO()
            Image.new('RGB', (40, 60), color).save(frame, 'JPEG')
            z.writestr(f'images/{i}.jpg', frame.getvalue())
            z.writestr(f'labels/{i}.txt', '' if i else '0 0.5 0.5 0.25 0.25')
    return raw.getvalue()


class DatasetTests(unittest.TestCase):
    def test_merge_and_split(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            _, counts = prepare(root, [archive(['red','black']),archive(['green','blue'])],
                                archive(['white','orange']))
            self.assertEqual(counts['train'], dict(frames=4, boxes=2, negatives=2))
            self.assertEqual((root/'labels/train/2.txt').read_text(), '0 0.5 0.5 0.25 0.25')
            self.assertEqual((root/'labels/val/1.txt').read_text(), '')
            self.assertEqual(len(list((root/'images/val').glob('*.png'))), 2)

    def test_leakage(self):
        with tempfile.TemporaryDirectory() as d, self.assertRaisesRegex(ValueError, 'Повтор'):
            prepare(Path(d), [archive(['blue','black'])], archive(['red','blue']))

    def test_missing_background(self):
        with tempfile.TemporaryDirectory() as d, self.assertRaisesRegex(ValueError, 'val'):
            prepare(Path(d), [archive(['blue','black'])], archive(['white']))

    def test_overlap_diagnostics(self):
        from box_server import best_overlaps
        truth = [(0,0,1,1), (.5,0,1,1)]
        self.assertEqual(best_overlaps([], truth), [0,0])
        self.assertEqual(best_overlaps([(.9,(0,0,.5,1))], truth), [.5,0])
