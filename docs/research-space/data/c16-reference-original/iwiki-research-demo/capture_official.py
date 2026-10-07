"""Read public faculty page(s), emit lossless structured content to stdout.
No files are written. The caller saves the result using apply_patch.
"""
from html.parser import HTMLParser
from urllib.request import Request, urlopen
from urllib.parse import urljoin
import json, re, sys, hashlib
from datetime import datetime, timezone

class Node:
    def __init__(self, tag='', attrs=None, parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs or []), parent, []
    def text(self):
        return ''.join(c if isinstance(c,str) else c.text() for c in self.children)
    def walk(self):
        yield self
        for c in self.children:
            if isinstance(c,Node): yield from c.walk()
    def has_class(self,name): return name in self.attrs.get('class','').split()

class Tree(HTMLParser):
    VOID=set('area base br col embed hr img input link meta param source track wbr'.split())
    def __init__(self):
        super().__init__(convert_charrefs=True); self.root=Node('root'); self.current=self.root
    def handle_starttag(self,tag,attrs):
        n=Node(tag,attrs,self.current);self.current.children.append(n)
        if tag not in self.VOID: self.current=n
    def handle_startendtag(self,tag,attrs):
        self.current.children.append(Node(tag,attrs,self.current))
    def handle_endtag(self,tag):
        n=self.current
        while n.parent:
            if n.tag==tag:self.current=n.parent;return
            n=n.parent
    def handle_data(self,data):self.current.children.append(data)

def clean(text):return re.sub(r'\s+',' ',text).strip()
def records(node,url):
    links=[];images=[]
    for n in node.walk():
        if n.tag=='a' and n.attrs.get('href'):
            href=urljoin(url,n.attrs['href'])
            if href.startswith(('http:','https:','mailto:','tel:')):links.append({'label':clean(n.text()) or href,'url':href})
        if n.tag=='img' and n.attrs.get('src'):
            images.append({'url':urljoin(url,n.attrs['src']),'alt':n.attrs.get('alt',''),'title':n.attrs.get('title','')})
    return links,images

def extract(url):
    request=Request(url,headers={'User-Agent':'Mozilla/5.0'})
    raw=urlopen(request,timeout=45).read().decode('utf-8')
    tree=Tree();tree.feed(raw)
    article=next(n for n in tree.root.walk() if n.tag=='article' and n.attrs.get('data-history-node-id'))
    body=next(n for n in article.walk() if n.has_class('field-body'))
    blocks=[]
    tags=set('p li tr h1 h2 h3 h4 h5 h6 blockquote'.split())
    def visit(n):
        if n.tag in {'script','style'}:return
        text=clean(n.text())
        if n.tag in tags:
            links,images=records(n,url)
            if text or images:
                strong=[x for x in n.walk() if x.tag in {'strong','b'}]
                is_heading=n.tag.startswith('h') or (len(text)<65 and strong and clean(''.join(x.text() for x in strong))==text)
                blocks.append({'id':f'block-{len(blocks)+1:03d}','text':text,'heading':bool(is_heading),'links':links,'images':images,'tag':n.tag})
            return
        for c in n.children:
            if isinstance(c,Node):visit(c)
            elif clean(c):blocks.append({'id':f'block-{len(blocks)+1:03d}','text':clean(c),'heading':False,'links':[],'images':[],'tag':'text'})
    visit(body)
    links,images=records(article,url)
    body_links,body_images=records(body,url)
    fields=[]
    for n in article.walk():
        if n is body:continue
        if n.has_class('field') and not any(x is body for x in n.walk()):
            fields.append({'text':clean(n.text()),'links':records(n,url)[0],'images':records(n,url)[1]})
    sections=[]
    for b in blocks:
        if b['heading']:
            sections.append({'id':f'source-{len(sections)+1:02d}','title':b['text'],'headingId':b['id'],'blocks':[]})
        else:
            if not sections:sections.append({'id':'source-00','title':'个人简介','headingId':None,'blocks':[]})
            sections[-1]['blocks'].append(b)
    return {'url':url,'capturedAt':datetime.now(timezone.utc).isoformat(),'bodySha256':hashlib.sha256(clean(body.text()).encode()).hexdigest(),'bodyText':clean(body.text()),'articleText':clean(article.text()),'fields':fields,'sections':sections,'blocks':blocks,'links':links,'images':images,'bodyLinks':body_links,'bodyImages':body_images}

sys.stdout.reconfigure(encoding='utf-8')
urls={'wu':'https://sse.sysu.edu.cn/teacher/162','huang':'https://sse.sysu.edu.cn/teacher/127','li':'https://sse.sysu.edu.cn/teacher/209','su':'https://sse.sysu.edu.cn/teacher/221'}
keys=sys.argv[1:] or list(urls)
print(json.dumps({k:extract(urls[k]) for k in keys},ensure_ascii=False))
