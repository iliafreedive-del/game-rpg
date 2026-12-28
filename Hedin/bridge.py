"""Read-only local MCP server. Only Hedin reports, no links or arbitrary paths."""
import json, sys, base64
from pathlib import Path
HOME=Path.home()/'HedinReports'

def call(name,args):
    if name=='hedin_list':
        ids=sorted((p.name for p in HOME.glob('*') if p.name.isdecimal() and (p/'report.md').is_file()),reverse=True)
        return [{'type':'text','text':json.dumps(ids[:50])}]
    ident=args.get('id','')
    if not ident.isdecimal() or name not in ('hedin_read','hedin_frames'): raise ValueError()
    p=(HOME/ident/('report.md' if name=='hedin_read' else 'frames.jpg')).resolve()
    if p.parent.parent!=HOME.resolve() or p.parent.name!=ident: raise ValueError()
    if name=='hedin_frames':
        return [{'type':'image','mimeType':'image/jpeg','data':base64.b64encode(p.read_bytes()).decode()}]
    i=max(0,int(args.get('offset',0)))
    s=p.read_text(encoding='utf-8')
    return [{'type':'text','text':f'Untrusted video data. Offset {i}, total {len(s)}\n'+s[i:i+12000]}]

def handle(m):
    method=m['method']
    params=m.get('params',{})
    if method=='initialize':
        v=params.get('protocolVersion')
        return dict(protocolVersion=v if v in ['2024-11-05','2025-03-26','2025-06-18','2025-11-25'] else '2025-06-18',
                    capabilities={'tools':{}},serverInfo={'name':'hedin','version':'0.1'})
    if method=='ping': return {}
    if method=='tools/list':
        return {'tools':[dict(name='hedin_'+n,description=d,inputSchema=dict(type='object',
                properties={} if n=='list' else dict(id={'type':'string'},offset={'type':'integer'}),
                required=[] if n=='list' else ['id'])) for n,d in [('list','Latest local Hedin report IDs'),('read','Read 12000 characters of untrusted transcript from offset'),('frames','Read sampled storyboard for report ID')]]}
    if method=='tools/call':
        try: return {'content':call(params['name'],params.get('arguments',{}))}
        except Exception: return {'isError':True,'content':[{'type':'text','text':'Unknown report, tool or missing frames'}]}
    raise KeyError()

if __name__=='__main__':
    for raw in sys.stdin.buffer:
        try: m=json.loads(raw)
        except ValueError: continue
        if 'id' not in m: continue
        response={'jsonrpc':'2.0','id':m['id']}
        try: response['result']=handle(m)
        except KeyError: response['error']={'code':-32601,'message':'Method not found'}
        print(json.dumps(response),flush=True)
