import unittest,tempfile,app,bridge,av
from PIL import Image
from pathlib import Path
from unittest.mock import patch

class Test(unittest.TestCase):
    def setUp(self):
        d=tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root=app.HOME=bridge.HOME=Path(d.name)
    def test_links(self):
        for h in ('youtu.be','www.youtube.com','vkvideo.ru','instagram.com'):
            self.assertTrue(app.valid('https://'+h+'/abc'))
        for h in ('https://vk.com.fake.org','http://vk.com','https://me@vk.ru','file:///etc'):
            self.assertFalse(app.valid(h))
    def test_text(self):
        p=self.root/'a.vtt'
        p.write_text('WEBVTT\n\n01:20:30.000 --> 01:20:31.100\nПривет мир',encoding='utf-8')
        out,_=app.analyze(str(p),'',False,print)
        self.assertIn('01:20:30 Привет',bridge.call('hedin_read',{'id':out.name})[0]['text'])
        self.assertIn(out.name,bridge.call('hedin_list',{})[0]['text'])
    def test_reject(self):
        with self.assertRaises(ValueError):bridge.call('hedin_read',{'id':'../'})
    def test_video(self):
        p=self.root/'v.mp4'
        with av.open(str(p),'w') as c:
            s=c.add_stream('mpeg4',rate=5)
            s.width=s.height=128
            for i in range(40):
                for pkt in s.encode(av.VideoFrame.from_image(Image.new('RGB',(128,128),(i*5,10,120)))): c.mux(pkt)
            for pkt in s.encode(): c.mux(pkt)
        with patch.object(app,'ask',return_value='Описание'):
            out,_=app.analyze(str(p),'model',True,print)
        self.assertIn('Описание',(out/'report.md').read_text(encoding='utf-8'))
        self.assertEqual(bridge.call('hedin_frames',{'id':out.name})[0]['type'],'image')
    def test_online(self):
        with patch.object(app,'obtain',return_value=('test',[(3,'слово')])),patch.object(app,'ask',side_effect=TimeoutError()):
            out,msg=app.analyze('https://vkvideo.ru/test','test',False,print)
            self.assertTrue(msg and (out/'text.txt').exists())
