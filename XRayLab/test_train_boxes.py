import unittest
import numpy as np
from test_box_server import sample
from train_boxes import fit, overlap, review_status, validate_split, variants
from PIL import Image


class TrainTests(unittest.TestCase):
    def test_duplicates(self):
        with self.assertRaisesRegex(ValueError, 'Повтор'):
            validate_split(sample(), sample())

    def test_fit(self):
        x = np.arange(-8, 9)[:, None]
        w, b = fit(x, x[:, 0] > 0, np.zeros(2))
        self.assertLess(-8*w+b, 0)
        self.assertGreater(8*w+b, 0)

    def test_overlap(self):
        p = np.array([[2., 8.], [2., 8.], [4., 4.], [4., 4.]])
        np.testing.assert_allclose(overlap(p, [(0, 0, 4, 4)]), [1, 0])

    def test_augment(self):
        frame = Image.new('RGB', (160, 120))
        original, mirror, crop = variants(frame, [(.125,.25,.25,.375)])
        self.assertEqual(mirror[1][0], (.75,.25,.875,.375))
        self.assertEqual(crop[0].size, (80, 60))

    def test_gate(self):
        rows = dict(base=dict(tp=0,fp=0,fn=2), candidate=dict(tp=1,fp=1,fn=1))
        self.assertEqual(review_status(rows), 'rejected')
        rows['candidate']['fp'] = 0
        self.assertEqual(review_status(rows), 'manual_review')
        rows['candidate'] = rows['base']
        self.assertEqual(review_status(rows), 'no_gain')
