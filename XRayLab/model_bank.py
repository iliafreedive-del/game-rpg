"""Download pinned source weights for offline review. Never deserialize them."""
from pathlib import Path
import argparse
import hashlib
import urllib.request

BANK = {
    'ppe': ('thalostech2025/thalos-industrial-ppe-v1','1c47e4fef0af03e0d746f32e7c54f1f56a875476','industrial_ppe_weights.pt','c31a365a1fec36a5e0f52d7708642e7dcc7d9002a082cfe4445e5c9f711b7ab8'),
    'thalos': ('thalostech2025/thalos-forklift-safety-v1','d8ef8ad334593db8aaef1f0347a955e1b1048962','forklift_weights.pt','42a5e8222ea29940d79b2c1bfdff9729be6ec91d6cb2f4caf27fd6fd8fada942'),
    'keremberke': ('keremberke/yolov8n-forklift-detection','d8b594f321dd4c64eda16e435601fd266089fc32','best.pt','0dc3816283226f0f7ac5410620394c8ddeef32c5200b371194ac4df4a1ee7d38')
}


def fetch(key,folder):
    repo,revision,name,sha = BANK[key]
    dest = folder/name
    if dest.exists():
        data = dest.read_bytes()
    else:
        with urllib.request.urlopen(f'https://huggingface.co/{repo}/resolve/{revision}/{name}',timeout=90) as r:
            data = r.read(128*1024*1024)
    if hashlib.sha256(data).hexdigest()!=sha:
        raise ValueError(f'Checksum failed: {key}')
    if not dest.exists():
        folder.mkdir(parents=True,exist_ok=True)
        with dest.open('xb') as f:
            f.write(data)
    return dest


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('model',choices=[*BANK,'all'])
    args = parser.parse_args()
    for key in BANK if args.model=='all' else [args.model]:
        print(fetch(key,Path.home()/'.xraylab'/'review'))
