"""Review local pose logs against a reference and a sequence of object observations."""
import argparse
import csv
import json
from pathlib import Path


def load(folder):
    with (folder/'motion.jsonl').open(encoding='utf8') as f:
        return [json.loads(line) for line in f if line.strip()]


def differences(frames, reference):
    # Compare one trimmed movement at equal percentages of duration.
    if not frames or not reference:
        return
    j=0
    for frame in frames:
        phase=(frame['seconds']-frames[0]['seconds'])/max(.001,frames[-1]['seconds']-frames[0]['seconds'])
        goal=reference[0]['seconds']+phase*(reference[-1]['seconds']-reference[0]['seconds'])
        while j+1<len(reference) and abs(reference[j+1]['seconds']-goal)<abs(reference[j]['seconds']-goal):
            j+=1
        ref=reference[j]
        for joint,value in frame['angles'].items():
            if joint in ref['angles']:
                target=ref['angles'][joint]
                yield frame['seconds'],ref['seconds'],joint,value,target,round(value-target,2)


def observations(frames, steps):
    """Object presence inside the zone for three consecutive frames. No action inference."""
    index=0
    streak={}
    latched=set()
    for f in frames:
        seen={obj['label'] for obj in f['objects'] if obj.get('zone') in ('inside','entered')}
        streak={name:streak.get(name,0)+1 for name in seen}
        latched.intersection_update(seen)
        fresh={key for key,count in streak.items() if count>=3}-latched
        latched.update(fresh)
        if index>=len(steps):
            break
        expected=steps[index]
        if expected in fresh:
            yield f['seconds'],'observed',expected,expected
            index+=1
        elif fresh.intersection(steps[index+1:]):
            yield f['seconds'],'check_order',expected,','.join(sorted(fresh))
    for missing in steps[index:]:
        yield None,'unconfirmed',missing,None


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('folder',type=Path)
    parser.add_argument('--reference',type=Path)
    parser.add_argument('--steps',nargs='+')
    args=parser.parse_args()
    if not (args.steps or args.reference):
        parser.error('Specify --reference or --steps')
    frames=load(args.folder)
    if args.reference:
        with (args.folder/'comparison.csv').open('x',newline='') as f:
            writer=csv.writer(f)
            writer.writerow(['seconds','reference_seconds','joint','angle','reference_angle','delta_deg'])
            writer.writerows(differences(frames,load(args.reference)))
    if args.steps:
        with (args.folder/'observations.csv').open('x',newline='',encoding='utf8') as f:
            writer=csv.writer(f)
            writer.writerow(['seconds','event','expected','observed'])
            writer.writerows(observations(frames,args.steps))


if __name__=='__main__':
    main()
