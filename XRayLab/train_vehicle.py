"""Run python train_vehicle.py DATA_DIR with the two Udacity Vehicle_Tracking archives.
Dependencies: Pillow, numpy, scikit-learn and Node.js. GTI is held out entirely.
"""
import json,sys,zipfile,io,subprocess,hashlib
from pathlib import Path
import numpy as np
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import confusion_matrix
root=Path(sys.argv[1])
here=Path(__file__).parent
rows=[]
for label,name,digest in [(1,'vehicles','dd551410122424a19f804ba0ee2302776cfcb49745e2bd56be3808f2c378868f'),(0,'non-vehicles','c8a073ecc963442c1f671b5147566519c05260352f7c5b180529266e353fa5e2')]:
    path=root/(name+'.zip')
    if hashlib.sha256(path.read_bytes()).hexdigest()!=digest:
        raise ValueError(name)
    with zipfile.ZipFile(path) as z:
        for key in sorted(z.namelist()):
            if not key.startswith(name+'/') or not key.endswith('.png'):continue
            image=Image.open(io.BytesIO(z.read(key))).convert('L').resize((32,32),Image.Resampling.BOX)
            rows.append((image.tobytes(),label,key.split('/')[1]))
train_images={p for p,_,group in rows if not group.startswith('GTI')}
rows=[r for r in rows if not r[2].startswith('GTI') or r[0] not in train_images]
js="""const f=require('./vehicle-check.js'),p=require('fs').readFileSync(0)
const out=Buffer.alloc(p.length)
for(let i=0;i<p.length;i+=1024)Buffer.from(f(p.subarray(i,i+1024)).buffer).copy(out,i)
process.stdout.write(out)"""
X=np.frombuffer(subprocess.check_output(['node','-e',js],cwd=here,input=b''.join(r[0] for r in rows)),dtype=np.float64).reshape(-1,128)
y=np.array([r[1] for r in rows])
test=np.array([r[2].startswith('GTI') for r in rows])
model=LogisticRegression(C=1,max_iter=500,class_weight='balanced').fit(X[~test],y[~test])
w=np.r_[model.intercept_,model.coef_[0]].round(7)
score=X@w[1:]+w[0]
print('Train, test',sum(~test),sum(test))
for group in sorted(set(r[2] for r in rows)):
    mask=np.array([r[2]==group for r in rows])
    print(group,mask.sum(),(score[mask]>=3).sum())
print('GTI TN FP FN TP',confusion_matrix(y[test],score[test]>=3).ravel())
(here/'vehicle-weights.js').write_text('const carWeights='+json.dumps(w.tolist())+'\n')
