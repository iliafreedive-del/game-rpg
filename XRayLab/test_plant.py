import unittest
from unittest.mock import patch
from collections import deque
from plant import load, Camera, select
from plant_monitor import screen


class PlantTests(unittest.TestCase):
    def test_round_robin(self):
        queue=deque(Camera(i,'') for i in range(1,41))
        seen=[]
        for t in range(20):
            for c in queue:c.put(t,t)
            batch=select(queue,2,t,1)
            self.assertEqual([x[2] for x in batch],[t,t])
            seen.extend(x[0].id for x in batch)
        self.assertEqual(len(set(seen)),40)
        self.assertEqual(sum(c.drops for c in queue),19*38)

    def test_disconnect(self):
        c=Camera(1,'')
        c.put(1,0)
        c.done=0
        c.rows=[dict(label='person'),dict(label='truck')]
        self.assertEqual(c.report(.2,1,1)['people'],1)
        self.assertIsNone(c.report(2,2,1)['vehicles'])
        c.disconnect()
        self.assertIsNone(c.report(.2,1,1)['people'])
        self.assertIsNone(c.take(.2,1))

    def test_expired(self):
        c=Camera(1,'')
        c.put(1,0)
        self.assertIsNone(c.take(3,2))
        self.assertEqual(c.drops,1)

    def test_monitor(self):
        c=Camera(1,'')
        c.put(1,0)
        c.done=0
        data=dict(model='mask',device='cpu',ttl=2,timestamp=10,cameras=[c.report(1,1,2)])
        self.assertIn('1/1',screen(data,10))
        self.assertIn('0/1',screen(data,11.5))
        self.assertIn('устарели',screen(data,13))

    @patch.dict('os.environ',{'HEDIN_CAM_01':'rtsp://example.invalid/a'})
    def test_config(self):
        self.assertEqual(load({'cameras':[1]})[0].id,'cam01')
        for config in [dict(cameras=[1,1]),dict(cameras=[1],zones={'1':[0,0,2,1]})]:
            with self.assertRaises(ValueError):load(config)

    def test_activity(self):
        import numpy as np
        c=Camera(1,'',[0,0,.5,1])
        im=np.zeros((80,80,3),dtype=np.uint8)
        self.assertIsNone(c.motion(im))
        im[:,40:]=255
        self.assertEqual(c.motion(im),0)
        im[:]=255
        self.assertEqual(c.motion(im),1)
