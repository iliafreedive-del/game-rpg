import csv
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from laptop import Schedule, archive, np,cv2

class LaptopTests(unittest.TestCase):
    def test_static_and_removed(self):
        from laptop import visible,thumbnail
        im=np.zeros((480,640,3),np.uint8)
        ref=thumbnail(im)
        rows=[dict(xyxy=(0,0,80,60)),dict(xyxy=(320,240,400,300))]
        self.assertEqual(visible(im,.89,.1,rows,ref),rows)
        self.assertEqual(visible(im,1.4,.8,rows,ref),rows)
        self.assertFalse(visible(im,3,.8,rows,ref))
        im[:60,:80]=255
        self.assertEqual(visible(im,.1,.1,rows,ref),rows[1:])
        im[:]=255
        self.assertFalse(visible(im,.1,.1,rows,ref))

    def test_idle_heartbeat_and_motion(self):
        im=np.zeros((80,80,3),np.uint8)
        sched=Schedule()
        self.assertTrue(sched.due(im,0))
        self.assertFalse(sched.due(im,.5))
        self.assertTrue(sched.due(im,.76))
        self.assertTrue(sched.due(255-im,.87))

    def test_no_backlog(self):
        sched=Schedule()
        im=np.zeros((80,80,3),np.uint8)
        sched.due(im,0)
        sched.measured(1)
        self.assertFalse(sched.due(255-im,.2))
        self.assertTrue(sched.due(255-im,.6))

    def test_archive(self):
        with tempfile.TemporaryDirectory() as d:
            src=str(Path(d)/'a.avi')
            dest=Path(d)/'result.csv'
            writer=cv2.VideoWriter(src,cv2.VideoWriter_fourcc(*'MJPG'),30,(64,64))
            for _ in range(60):writer.write(np.zeros((64,64,3),np.uint8))
            writer.release()
            with patch('laptop.CPU') as net:
                net.detect.return_value=[{'label':'bus'},{'label':'person'}]
                self.assertEqual(archive(net,src,dest,2),4)
                with self.assertRaises(FileExistsError):archive(net,src,dest,2)
            with dest.open(encoding='utf-8-sig') as f:
                rows=list(csv.reader(f,delimiter=';'))
            self.assertEqual(rows[-1][:3],['1.5','1','1'])
