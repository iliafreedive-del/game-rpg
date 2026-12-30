"""Convert reviewed DataCluster Labs cardboard photos to XRay Lab archives."""
import hashlib
import io
import json
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

from PIL import Image, ImageOps
from box_server import read_zip

SOURCE = 'https://www.kaggle.com/datasets/dataclusterlabs/cardboard-object-detection'
SHA = 'fb6247164c435844639af43f362b3bef8d04e69366e3e6a9643b7610b2ee8718'
# Indices refer to the exact pinned archive, sorted by image path.
TRAIN = [2,3,6,8,11,12,13,14,15,16,18,20,24,26,27,29,30,31,32,34,36,39,42,43,46,49,51,54,56,57]
CHECK = [0,28,37,47,50,53,55,58]


def convert(z, name):
    annotation = ET.fromstring(z.read(name.replace('cardboard_images','cardboard_annotation')[:-4]+'.xml'))
    with Image.open(io.BytesIO(z.read(name))) as im:
        im = ImageOps.exif_transpose(im)
        w,h = im.size
        if [w,h] != [int(annotation.findtext('size/'+k)) for k in ('width','height')]:
            raise ValueError('Размер снимка отличается от XML: '+name)
        im.thumbnail((960,960))
        jpeg = io.BytesIO()
        im.convert('RGB').save(jpeg, 'JPEG', quality=92)
    rows = []
    for obj in annotation.findall('object'):
        if obj.findtext('name').strip().lower() != 'cardboard':
            raise ValueError('Неизвестный класс: '+name)
        x,y,r,b = [int(obj.findtext('bndbox/'+k)) for k in ('xmin','ymin','xmax','ymax')]
        x,y = max(0,x-1),max(0,y-1)
        if not (x < r <= w and y < b <= h):
            raise ValueError(name)
        rows.append(f'0 {(x+r)/(2*w)} {(y+b)/(2*h)} {(r-x)/w} {(b-y)/h}')
    if not rows:
        raise ValueError('Нет разметки: '+name)
    return jpeg.getvalue(), '\n'.join(rows)


def prepare_archive(path, out):
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA:
        raise ValueError('Другая версия архива. Проверьте разметку и разделение кадров.')
    out.mkdir(exist_ok=False, parents=True)
    manifest = dict(source=SOURCE,sha256=SHA)
    with zipfile.ZipFile(path) as z:
        names = sorted(n for n in z.namelist() if n.endswith('.jpg'))
        for split, selection in [('train',TRAIN), ('check',CHECK)]:
            data = io.BytesIO()
            manifest[split] = [names[i] for i in selection]
            with zipfile.ZipFile(data,'w') as dest:
                dest.writestr('classes.txt','box')
                for i,name in enumerate(manifest[split]):
                    jpeg, rows = convert(z,name)
                    dest.writestr(f'images/{i}.jpg',jpeg)
                    dest.writestr(f'labels/{i}.txt',rows)
            count = sum(len(labels) for _,_,labels in read_zip(data.getvalue()))
            print(split,len(selection),count)
            (out/(split+'.zip')).write_bytes(data.getvalue())
    (out/'sources.json').write_text(json.dumps(manifest,indent=2))


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('archive',type=Path)
    parser.add_argument('output',type=Path)
    args = parser.parse_args()
    prepare_archive(args.archive,args.output)
