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

class PoseTests(unittest.TestCase):
    def test_skip_missing_person(self):
        from whole_pose import infer
        class Empty:
            def det_model(self,frame):
                return []
        p,s,m = infer(Empty(),np.zeros((64,64,3)))
        self.assertEqual((len(p),len(s),m),(0,0,[]))

    def test_angles(self):
        from whole_pose import measure
        p,s = np.zeros((133,2)),np.ones(133)
        p[5],p[9] = (0,10),(10,0)
        self.assertEqual(measure(p,s)['angles_deg']['left_elbow'],90)
        s[7] = .2
        self.assertNotIn('left_elbow',measure(p,s)['angles_deg'])

    def test_low_confidence_and_bounds(self):
        from whole_pose import infer
        class Two:
            def det_model(self,frame):
                return [[1,2,3,4]]*2
            def pose_model(self,frame,bboxes):
                p,s = np.ones((2,133,2)),np.ones((2,133))
                s[0] = .12
                p[1,91,0] = np.nan
                p[1,132,0] = 100
                return p,s
        p,s,m = infer(Two(),np.zeros((64,64,3)))
        self.assertTrue(np.isfinite(p).all())
        self.assertEqual(len(m),1)
        self.assertEqual((m[0]['left_hand'],m[0]['right_hand']),(20,20))
