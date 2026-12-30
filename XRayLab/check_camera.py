"""Local Chromium camera soak test. All requests are intercepted by Playwright."""
import argparse
import hashlib
import json
from pathlib import Path
import time
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
DIGEST = '2a35e71f92bd9a5005b70581f841a3db84807bd0c9e6e8c66304483ba3a6cf5f'

START = r"""async () => {
 const source=document.createElement('video')
 source.muted=true;source.loop=true;source.src='test.webm'
 await source.play()
 const c=document.createElement('canvas')
 c.width=720;c.height=1280
 const g=c.getContext('2d')
 setInterval(()=>g.drawImage(source,0,0,c.width,c.height),33)
 navigator.mediaDevices.getUserMedia=async()=>c.captureStream(30)
 window.feed=c
 window.latencies=[]
 const info=document.getElementById('inference')
 new MutationObserver(()=>{
  const t=info.textContent.match(/Обработано (\d+).*? (\d+) мс/)
  if(t)latencies.push(+t[2])
 }).observe(info,{childList:true})
}"""
SAMPLE = """()=>{
 const a=latencies.splice(0).sort((a,b)=>a-b)
 const q=p=>a[Math.floor(a.length*p)]??null
 const v=document.getElementById('video')
 return {count:a.length,median_ms:q(.5),p95_ms:q(.95),
 video_time:v.currentTime,width:v.videoWidth,height:v.videoHeight,
 heap_mb:Math.round(performance.memory.usedJSHeapSize/1e6),
 status:document.getElementById('carsHUD').textContent}
}"""


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('video', type=Path, help='local short WebM clip')
    p.add_argument('model', type=Path, help='pinned yolo11n-seg.onnx')
    p.add_argument('dist', type=Path, help='onnxruntime-web 1.22.0 dist folder')
    p.add_argument('--browser')
    p.add_argument('--clip-test', action='store_true',
                   help='Analyze the same short clip after the soak test, then restart camera')
    p.add_argument('--seconds', type=int, default=3600)
    p.add_argument('--phase', type=int, default=180)
    args = p.parse_args()
    if args.phase < 10 or args.seconds < 10:
        p.error('Test and phase must be at least 10 seconds')
    if hashlib.sha256(args.model.read_bytes()).hexdigest() != DIGEST:
        p.error('Unexpected model digest')
    files = {f: ROOT/f for f in ['index.html','vision.js','resize-yolo.js','anatomy.js']}
    files.update({'test.webm':args.video, 'yolo11n-seg.onnx':args.model})
    for f in ['ort.wasm.min.js','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm']:
        files[f] = args.dist/f
    for path in files.values():
        if not path.is_file():
            p.error(f'Missing {path}')

    def route(request):
        name = request.request.url.split('?')[0].split('/')[-1]
        if name in files:
            request.fulfill(path=files[name],headers={'Access-Control-Allow-Origin':'*'})
        else:
            request.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.browser,
                                     args=['--enable-precise-memory-info'])
        page = browser.new_page(viewport={'width':390,'height':750},
                                is_mobile=True,service_workers='block')
        errors = []
        page.on('pageerror',lambda e: errors.append(str(e)))
        page.route('**/*',route)
        page.goto('https://localhost/index.html#cars')
        page.evaluate(START)
        page.click('#start')
        start = time.monotonic()
        last_result, phase, total = start, -1, 0
        while (elapsed := time.monotonic()-start) < args.seconds:
            current = int(elapsed/args.phase)
            if current != phase:
                phase = current
                action = phase%6
                if action in (1,2):
                    page.select_option('#detectSize','640' if action==1 else '320')
                elif action == 3:
                    page.evaluate('()=>{feed.width=1280;feed.height=720}')
                elif action == 4:
                    page.evaluate('()=>{feed.width=720;feed.height=1280}')
                    page.click('#wide')
                    page.click('#exitWide')
                elif action == 5:
                    page.click('#camera')
                    page.wait_for_timeout(500)
                    page.click('#start')
                    page.select_option('#detectSize','auto')
            page.wait_for_timeout(1000*min(15,args.phase/2))
            row = page.evaluate(SAMPLE)
            now = time.monotonic()
            total += row['count']
            print(json.dumps(dict(row,seconds=round(now-start,2),phase=phase,
                                  total=total),ensure_ascii=False),flush=True)
            if row['count']:
                last_result = now
            if errors or now-last_result > 60 or 'Сбой' in row['status']:
                raise RuntimeError(errors or row['status'])
        if args.clip_test:
            page.select_option('#detectSize','auto')
            page.set_input_files('#clip',args.video)
            page.click('#analyzeClip')
            page.wait_for_function("""() => {
              const info=document.getElementById('clipInfo').textContent
              return info.startsWith('Готово')||info.startsWith('Разбор остановлен')
            }""",timeout=300000)
            summary=page.locator('#clipInfo').text_content()
            if not summary.startswith('Готово') or page.locator('#clipProgress').evaluate('el=>el.value')!=100:
                raise RuntimeError(summary)
            if '640×640' not in page.locator('#carsHUD').text_content():
                raise RuntimeError('File not analyzed in full detail')
            page.click('#camera')
            page.wait_for_function("() => !window.clipActive")
            if page.locator('#detectSize').is_disabled():
                raise RuntimeError('Resolution control still locked')
            page.click('#start')
            page.wait_for_function("() => document.getElementById('carsHUD').textContent.includes('256×320')",
                                   timeout=90000)
            if errors:
                raise RuntimeError(errors)
            print(json.dumps(dict(clip=summary,resumed=True),ensure_ascii=False),flush=True)
        page.click('#camera')
        page.wait_for_function("() => !document.getElementById('video').srcObject")
        if not total or page.evaluate("document.getElementById('video').srcObject!==null"):
            raise RuntimeError('No measurements or camera still attached')
        browser.close()


if __name__ == '__main__':
    main()
