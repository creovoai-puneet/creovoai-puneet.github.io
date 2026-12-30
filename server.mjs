import { applyFirewall } from './firewall.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8080;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const BLOCKED = new Set(['server.mjs', 'package.json', 'package-lock.json', '.gcloudignore', '.gitignore']);
const VISITS_FILE = '/tmp/creovo-visits.json';
let recentVisits = [];
fs.readFile(VISITS_FILE, 'utf8').then((raw) => {
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) recentVisits = parsed.slice(0, 100);
}).catch(() => {});

function readJsonBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      if (body.length < 8192) body += chunk;
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

const server = http.createServer(async (req, res) => {
  if (applyFirewall(req, res)) return;
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    if (reqUrl.pathname === '/api/visits' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
      });
      return res.end(JSON.stringify({ ok: true, count: recentVisits.length, visits: recentVisits }));
    }

    if (reqUrl.pathname === '/api/track-visit' && req.method === 'POST') {
      const payload = await readJsonBody(req);
      const entry = {
        site: String(payload.site || req.headers.origin || 'creovo-hub').slice(0, 80),
        visitor_name: String(payload.visitor_name || 'Guest Visitor').slice(0, 80),
        search_query: String(payload.search_query || '').slice(0, 120),
        path: String(payload.path || '/').slice(0, 120),
        referrer: String(payload.referrer || 'Direct').slice(0, 120),
        country: String(req.headers['x-appengine-country'] || req.headers['cf-ipcountry'] || payload.country || 'Global').slice(0, 32),
        created_at: new Date().toISOString(),
      };
      recentVisits.unshift(entry);
      if (recentVisits.length > 100) recentVisits.length = 100;
      fs.writeFile(VISITS_FILE, JSON.stringify(recentVisits)).catch(() => {});
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      return res.end(JSON.stringify({ ok: true, visit: entry }));
    }

    let relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
    if (!relPath || relPath.endsWith('/')) relPath += 'index.html';
    const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    const baseName = path.basename(safePath);
    if (BLOCKED.has(safePath) || BLOCKED.has(baseName) || safePath.startsWith('.')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    let targetPath = path.join(__dirname, safePath);
    if (!targetPath.startsWith(__dirname)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }
    let data;
    try {
      const st = await fs.stat(targetPath);
      if (st.isDirectory()) targetPath = path.join(targetPath, 'index.html');
      data = await fs.readFile(targetPath);
    } catch {
      targetPath = path.join(__dirname, 'index.html');
      data = await fs.readFile(targetPath);
    }
    const ext = path.extname(targetPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=60',
    });
    res.end(data);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`Listening on ${PORT}`));
