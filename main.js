const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const os = require('os');
const OUT_DIR = app.isPackaged ? os.tmpdir() : __dirname;
const fs = require('fs');

let win = null;

const MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff'
};

function makePayload(filePath) {
  const st = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const data = fs.readFileSync(filePath);
  return {
    path: filePath,
    name: path.basename(filePath),
    size: st.size,
    ext: ext.replace('.', '').toUpperCase(),
    mime,
    dataUrl: 'data:' + mime + ';base64,' + data.toString('base64')
  };
}

ipcMain.handle('open-dialog', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'РћС‚РєСЂС‹С‚СЊ РёР·РѕР±СЂР°Р¶РµРЅРёСЏ',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'РР·РѕР±СЂР°Р¶РµРЅРёСЏ', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg', 'ico', 'avif', 'tif', 'tiff'] },
      { name: 'Р’СЃРµ С„Р°Р№Р»С‹', extensions: ['*'] }
    ]
  });
  if (res.canceled) return [];
  return res.filePaths.map((p) => {
    try { return makePayload(p); } catch (e) { return null; }
  }).filter(Boolean);
});

ipcMain.handle('read-paths', async (event, paths) => {
  const out = [];
  for (const p of paths || []) {
    try { out.push(makePayload(p)); } catch (e) { }
  }
  return out;
});

ipcMain.handle('save-file', async (event, opts) => {
  const res = await dialog.showSaveDialog(win, {
    title: 'РЎРѕС…СЂР°РЅРёС‚СЊ',
    defaultPath: opts.name || 'image.png'
  });
  if (res.canceled || !res.filePath) return null;
  const comma = opts.dataUrl.indexOf(',');
  fs.writeFileSync(res.filePath, Buffer.from(opts.dataUrl.slice(comma + 1), 'base64'));
  return res.filePath;
});

ipcMain.handle('selftest-done', async (event, text) => {
  fs.writeFileSync(path.join(OUT_DIR, 'selftest.txt'), text);
  return true;
});

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1020,
    minHeight: 640,
    backgroundColor: '#14161a',
    title: 'Image Lab',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadFile('index.html', { search: process.argv.includes('--selftest') ? 'selftest=1' : '' });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
}

const smoke = process.argv.includes('--smoke');
const selftest = process.argv.includes('--selftest');

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();

  if (smoke || selftest) {
    win.webContents.on('console-message', (event, level, message) => {
      fs.appendFileSync(path.join(OUT_DIR, 'console.log'), '[console] ' + message + ' @' + (arguments[3] || '') + ':' + (arguments[4] || '') + '\n');
    });
    win.webContents.on('did-fail-load', (event, code, desc) => {
      fs.appendFileSync(path.join(OUT_DIR, 'console.log'), '[fail-load] ' + code + ' ' + desc + '\n');
    });
    const testFiles = [];
    const idx = process.argv.indexOf('--files');
    if (idx > 0) {
      for (const a of process.argv.slice(idx + 1)) {
        if (a === '--smoke') break;
        testFiles.push(a);
      }
    }
    win.webContents.once('did-finish-load', () => {
      if (testFiles.length) {
        win.webContents.executeJavaScript('window.__selftestFiles = ' + JSON.stringify(testFiles)).catch(() => { });
      }
      setTimeout(async () => {
        try {
          if (smoke || selftest) {
            const filesArg = testFiles.length ? testFiles : [];
            await win.webContents.executeJavaScript(
              '(async () => { const p = await window.api.readPaths(' + JSON.stringify(filesArg) + '); await addPayloads(p); })()'
            );
            await new Promise((r) => setTimeout(r, 1600));
          }
          if (smoke) {
            const img = await win.webContents.capturePage();
            fs.writeFileSync(path.join(OUT_DIR, 'smoke.png'), img.toPNG());
          }
          if (selftest) {
            await win.webContents.executeJavaScript('runSelfTest()');
          }
        } catch (e) {
          fs.writeFileSync(path.join(OUT_DIR, 'selftest.txt'), 'FAIL ' + e);
        }
        setTimeout(() => app.quit(), selftest ? 1500 : 300);
      }, 1200);
    });
  }
});

app.on('window-all-closed', () => app.quit());

