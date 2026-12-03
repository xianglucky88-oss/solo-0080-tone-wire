import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
const root = resolve('dist');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
export function handler(entry) {
  return async (req, res) => {
    try {
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
      const uri = new URL(req.url, 'http://localhost');
      let pathname = decodeURIComponent(uri.pathname);
      if (pathname === '/') pathname = '/' + entry + '/index.html';
      const target = resolve(root, '.' + pathname);
      const type = mime[extname(target)];
      if (!target.startsWith(root + sep) || !type) { res.writeHead(404).end(); return; }
      const bytes = await readFile(target);
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length, 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch (error) {
      res.writeHead(error instanceof URIError ? 400 : error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 500).end();
    }
  };
}
const port = Number(process.env.PORT ?? 8080);
createServer(handler("ui")).listen(port, process.env.BIND_HOST ?? '127.0.0.1', function () {
  console.log(`http://${this.address().address}:${this.address().port}`);
});
