import http from 'node:http';

const port = Number.parseInt(process.env.PORT ?? '4100', 10);

const server = http.createServer((req, res) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.url}`);
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'sample-api' }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ message: 'sample-api running', port }));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`sample-api listening on http://127.0.0.1:${port}`);
});

process.on('SIGTERM', () => {
  console.log('sample-api shutting down');
  server.close(() => process.exit(0));
});
