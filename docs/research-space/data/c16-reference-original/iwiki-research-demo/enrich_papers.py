"""Discover all listed works with both search engines and emit source metadata.
Search matches are candidates, not a replacement for primary-source verification.
"""
import sys,json,re,pathlib,difflib
from concurrent.futures import ThreadPoolExecutor, as_completed
sys.stdout.reconfigure(encoding='utf-8');sys.stderr.reconfigure(encoding='utf-8')
sys.path.insert(0,r'D:\AI-Apps\Data\Codex\dot-codex\skills\cumcm-step-review\tools\paper_search\scripts')
from hybrid_scholar import HybridScholar
raw=pathlib.Path(__file__).with_name('catalogue.js').read_text(encoding='utf-8')
catalogue=json.loads(raw.split('=',1)[1].strip().removesuffix(';'))
items={row[1]:row for key,rows in catalogue.items() if not sys.argv[1:] or key in sys.argv[1:] for row in rows}
def norm(s):return re.sub('[^a-z0-9]','',s.lower())
def get(item):
    key,row=item
    try:
        scholar=HybridScholar()
        tokens=re.findall(r'[A-Za-z0-9]+',row[2])
        query=' '.join(tokens[:8])
        result=json.loads(scholar.results_to_json(scholar.search_papers(query,limit=3)))
        candidates=sum([result.get(k,[]) for k in ('cross_validated','openalex_only','anysearch_only')],[])
        for p in candidates:p['titleMatch']=difflib.SequenceMatcher(None,norm(row[2]),norm(p['title'])).ratio()
        candidates.sort(key=lambda p:p['titleMatch'],reverse=True)
        best=candidates[0] if candidates and candidates[0]['titleMatch']>=0.86 else None
        return key,{'query':row[2],'candidate':best,'stats':result.get('stats',{}),'status':'matched' if best else 'not_matched'}
    except Exception as e:return key,{'query':row[2],'status':'error','error':str(e)}
out={}
with ThreadPoolExecutor(max_workers=2) as pool:
    for f in as_completed([pool.submit(get,item) for item in items.items()]):
        key,value=f.result();out[key]=value
        print(f'{len(out)}/{len(items)} {key}: {value["status"]}',file=sys.stderr,flush=True)
print(json.dumps(out,ensure_ascii=False))
