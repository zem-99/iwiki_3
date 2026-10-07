import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.IWIKI_RESEARCH_PORT || 5191);
const mime = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml','.pdf':'application/pdf','.md':'text/plain; charset=utf-8' };
http.createServer((req,res) => {
  let target;
  try { target = path.resolve(root, '.' + decodeURIComponent(new URL(req.url,'http://localhost').pathname)); }
  catch { res.writeHead(400).end('Bad request'); return; }
  if (target !== root && !target.startsWith(root + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
  if (target === root) target = path.join(root,'index.html');
  fs.stat(target,(error,stat) => {
    if(error || !stat.isFile()) { res.writeHead(404).end('Not found'); return; }
    const headers = {'Content-Type':mime[path.extname(target)] || 'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
    res.writeHead(200,headers);
    if(req.method === 'HEAD') res.end(); else fs.createReadStream(target).pipe(res);
  });
}).listen(port,'127.0.0.1',() => console.log(`iWiki research demo: http://127.0.0.1:${port}/`));
