import unittest
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
import numpy as np
from factory import Counter, LABELS, sample, weights

class FactoryTests(unittest.TestCase):
    def events(self,ys,k=4):
        counter = Counter(640,480,LABELS['warehouse'])
        events = []
        for y in ys:
            _,new = counter.update([(k,[50,y,150,y+60],.95)])
            events.extend(new)
        return events

    def test_stationary(self):
        self.assertEqual(self.events([160]*30),[])

    def test_cross(self):
        self.assertEqual(len(self.events(range(100,320,4))),1)
        self.assertEqual(self.events(range(100,320,4),10),[])

    def test_no_pickle(self):
        with self.assertRaises(ValueError):
            weights(Path('test.pt'),'ppe')

    def test_annotation(self):
        b = BytesIO()
        with ZipFile(b,'w') as z:
            sample(z,3,np.zeros((100,200,3),np.uint8),[(2,(0,0,100,100),.9)])
        with ZipFile(b) as z:
            self.assertEqual(z.read('obj_train_data/00000003.txt').split(),
                             b'2 0.250000 0.500000 0.500000 1.000000'.split())
