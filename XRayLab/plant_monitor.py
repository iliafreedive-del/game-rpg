"""Read local status snapshots. No web server or remote access."""
import argparse
import json
from pathlib import Path
import time


def screen(data, now):
    if not 0<=now-data['timestamp']<=data['ttl']:
        return 'Данные устарели. Проверьте обработчик камер.'
    rows=data['cameras']
    fresh=sum(c['state']=='fresh' for c in rows)
    out=[f"{data['model']}  {data['device']}   Актуальные камеры {fresh}/{len(rows)}",
         'Камера   Статус         Люди  Транспорт   FPS    P95 мс   Пропуски  Зона']
    for c in rows:
        delay=now-data['timestamp']
        active=c['state']=='fresh' and c['age_ms']+delay*1000<=data['ttl']*1000
        if not active and c['state']=='fresh':fresh-=1
        status='В эфире' if active else 'Нет связи' if c['state']=='offline' else 'Устарело'
        change=c['zone_change']
        zone=f'{change:.1%}' if active and change is not None else '—'
        out.append(f"{c['camera']:<9}{status:<14}{c['people'] if active else '—':>4}"
                   f"{c['vehicles'] if active else '—':>10}{c['fps']:>8.2f}"
                   f"{c['p95_ms'] if c['p95_ms'] is not None else '—':>10}{c['dropped']:>11}  {zone}")
    out[0]=f"{data['model']}  {data['device']}   Актуальные камеры {fresh}/{len(rows)}"
    return '\n'.join(out)


if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--out',type=Path,default=Path.home()/'.hedin/plant')
    args=p.parse_args()
    while True:
        try:
            status=json.loads((args.out/'status.json').read_text(encoding='utf8'))
            view=screen(status,time.time())
        except (OSError,ValueError):
            view='Ожидаю данные камер'
        print('\033[2J\033[H'+view,flush=True)
        time.sleep(1)
