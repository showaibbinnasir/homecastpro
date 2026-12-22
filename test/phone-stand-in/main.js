// Runs the phone app's real pages in a phone-sized window. preload.js plays the part of Android.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const www = process.env.PHONE_WWW;
const shared = process.env.PHONE_FILES;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.whenReady().then(() => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/shared/')) {
      const [, , name, from, length] = url.pathname.split('/').map((v, i) => (i > 2 ? Number(v) : v));
      const buffer = Buffer.alloc(length);
      const fd = fs.openSync(path.join(shared, Buffer.from(name, 'hex').toString()), 'r');
      const n = fs.readSync(fd, buffer, 0, length, from); fs.closeSync(fd);
      res.end(buffer.subarray(0, n));
      return;
    }
    const file = path.join(www, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  }).listen(0, '127.0.0.1', () => {
    const win = new BrowserWindow({ width: 412, height: 860, useContentSize: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: false, sandbox: false, backgroundThrottling: false } });
    win.loadURL(`http://localhost:${server.address().port}/`);
  });
});
app.on('window-all-closed', () => app.quit());
