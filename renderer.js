const state = {
  files: [],
  selected: null,
  mode: 'single',
  bg: 'checker',
  pixelated: false,
  sync: true,
  zoom: 1,
  panX: 0,
  panY: 0,
  rotation: 0,
  flipX: false,
  compareA: null,
  compareB: null,
  zoomB: 1,
  panXB: 0,
  panYB: 0,
  rotationB: 0,
  flipXB: false,
  brightness: 100,
  contrast: 100,
  saturation: 100
};

const $ = (id) => document.getElementById(id);

/* ---------- ����: Electron ��� WebView ---------- */
const isElectron = !!window.api;
const picker = $('filePicker');

function fileToPayload(file) {
  return new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve({
      path: file.name + '|' + file.size + '|' + (file.lastModified || 0),
      name: file.name,
      size: file.size,
      ext: (file.name.split('.').pop() || '').toUpperCase(),
      mime: file.type || 'application/octet-stream',
      dataUrl: fr.result
    });
    fr.onerror = () => resolve(null);
    fr.readAsDataURL(file);
  });
}

const mobileApi = {
  openDialog: () => new Promise((resolve) => {
    picker.onchange = async () => {
      const files = Array.from(picker.files || []);
      const out = [];
      for (const f of files) out.push(await fileToPayload(f));
      picker.value = '';
      resolve(out.filter(Boolean));
    };
    picker.click();
  }),
  readPaths: async () => [],
  pathForFile: () => null,
  saveFile: async ({ name, dataUrl }) => {
    try {
      if (window.AndroidBridge && window.AndroidBridge.saveFile) {
        window.AndroidBridge.saveFile(name, dataUrl);
        return name;
      }
    } catch (e) { }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return name;
  },
  selftestDone: async () => true
};

const bridge = isElectron ? window.api : mobileApi;

window.addEventListener('error', (e) => {
  try {
    bridge.selftestDone('WINDOW ERROR: ' + e.message + ' @' + e.filename + ':' + e.lineno);
  } catch (err) { }
});
const canvasA = $('canvasA');
const canvasB = $('canvasB');
const statusEl = $('status');
const dimsEl = $('dims');

let imgA = null;
let imgB = null;

/* ---------- утилиты ---------- */
function fmtSize(n) {
  if (n < 1024) return n + ' Б';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' КБ';
  return (n / 1024 / 1024).toFixed(2) + ' МБ';
}

function setStatus(t) { statusEl.textContent = t; }

function isSvg(f) { return f.ext === 'SVG'; }

/* ---------- добавление файлов ---------- */
async function addPayloads(payloads) {
  let added = 0;
  for (const p of payloads) {
    if (!p) continue;
    if (state.files.some((f) => f.path === p.path)) continue;
    if (p.ext === 'GIF') p.gif = await gifInfoOf(p);
    state.files.push(p);
    added++;
  }
  renderList();
  if (added) setStatus('Добавлено: ' + added + ' · всего ' + state.files.length);
  if (added && !state.selected) {
    selectFile(state.files[state.files.length - 1]);
    if (state.files.length > 1) {
      state.compareA = state.files[0];
      state.compareB = state.files[1];
      setMode('compare');
    }
  }
}

async function addPaths(paths) {
  if (!paths || !paths.length) return;
  const payloads = await bridge.readPaths(paths);
  await addPayloads(payloads);
}

function makeImage(payload, onload) {
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => onload(img);
  img.onerror = () => setStatus('Не удалось открыть: ' + payload.name);
  img.src = payload.dataUrl;
  return img;
}

/* ---------- список ---------- */
function renderList() {
  const list = $('fileList');
  list.innerHTML = '';
  $('count').textContent = state.files.length;

  if (!state.files.length) {
    const p = document.createElement('div');
    p.className = 'empty-list';
    p.textContent = 'Файлы не добавлены';
    list.appendChild(p);
    return;
  }

  state.files.forEach((f) => {
    const el = document.createElement('div');
    el.className = 'item' + (state.selected && state.selected.path === f.path ? ' active' : '');
    el.title = f.path;

    const img = document.createElement('img');
    img.className = 'thumb';
    img.src = f.dataUrl;
    img.alt = '';

    const info = document.createElement('div');
    info.className = 'item-info';
    const name = document.createElement('div');
    name.className = 'item-name';
    name.textContent = f.name;
    const sub = document.createElement('div');
    sub.className = 'item-sub';
    sub.textContent = (f.ext || 'двоичный') + ' · ' + fmtSize(f.size);
    info.append(name, sub);

    el.append(img, info);
    el.addEventListener('click', () => selectFile(f));
    el.addEventListener('dblclick', () => {
      if (state.mode === 'compare') assignCompare(f);
    });
    list.appendChild(el);
  });
}

function selectFile(f) {
  state.selected = f;
  state.rotation = 0;
  state.flipX = false;
  renderList();
  if (state.mode === 'single') loadSingle(f);
  else { state.compareA = f; loadCompare(); }
  renderProps();
}

/* ---------- просмотр ---------- */
function clearCanvas(c, keepImg) {
  Array.from(c.children).forEach((el) => {
    if (el.classList.contains('empty')) el.remove();
    else if (el.tagName !== 'IMG') el.remove();
  });
  if (!keepImg) {
    Array.from(c.querySelectorAll('img')).forEach((el) => el.remove());
  }
}

function showPlaceholder(c, text) {
  clearCanvas(c, false);
  const d = document.createElement('div');
  d.className = 'empty';
  d.innerHTML = '<p>' + text + '</p>';
  c.appendChild(d);
}

function loadSingle(f) {
  $('nameA').textContent = f.name;
  showPlaceholder(canvasA, '');
  canvasA.querySelector('.empty')?.remove();
  if (imgA) { imgA.remove(); imgA = null; }

  imgA = makeImage(f, (img) => {
    imgA = img;
    canvasA.querySelector('.empty')?.remove();
    canvasA.appendChild(img);
    fitZoom();
    applyFilter();
    updateDims();
    renderProps();
  });
}

function applyFilter() {
  const css = `brightness(${state.brightness}%) contrast(${state.contrast}%) saturate(${state.saturation}%)`;
  if (imgA) imgA.style.filter = css;
  if (imgB) imgB.style.filter = css;
}

function applyTransform() {
  if (imgA) {
    imgA.style.width = (imgA.naturalWidth * state.zoom) + 'px';
    imgA.style.height = (imgA.naturalHeight * state.zoom) + 'px';
    imgA.style.transform =
      `translate(-50%, -50%) translate(${state.panX}px, ${state.panY}px) ` +
      `rotate(${state.rotation}deg) scaleX(${state.flipX ? -1 : 1})`;
  }
  $('zoomVal').textContent = Math.round(state.zoom * 100) + '%';
}

function fitZoom() {
  if (!imgA) return;
  const cw = canvasA.clientWidth - 24;
  const ch = canvasA.clientHeight - 24;
  const rotated = state.rotation % 180 !== 0;
  const iw = rotated ? imgA.naturalHeight : imgA.naturalWidth;
  const ih = rotated ? imgA.naturalWidth : imgA.naturalHeight;
  state.zoom = Math.max(0.02, Math.min(cw / iw, ch / ih, 1));
  state.panX = state.panY = 0;
  applyTransform();
}

function setZoom(z, cx, cy) {
  if (!imgA) return;
  const zoom = Math.max(0.02, Math.min(40, z));
  if (cx != null) {
    const rect = canvasA.getBoundingClientRect();
    const mx = cx - rect.left - rect.width / 2;
    const my = cy - rect.top - rect.height / 2;
    const k = zoom / state.zoom;
    state.panX = mx - k * (mx - state.panX);
    state.panY = my - k * (my - state.panY);
  } else {
    state.panX = state.panY = 0;
  }
  state.zoom = zoom;
  applyTransform();
  if (state.sync && state.mode === 'compare') syncB();
}

function updateDims() {
  if (!imgA) { dimsEl.textContent = ''; return; }
  const r = state.rotation % 360;
  const w = (r === 90 || r === 270) ? imgA.naturalHeight : imgA.naturalWidth;
  const h = (r === 90 || r === 270) ? imgA.naturalWidth : imgA.naturalHeight;
  dimsEl.textContent = w + ' × ' + h + ' px';
}

/* ---------- сравнение ---------- */
function setMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.mode').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  $('stageGrid').classList.toggle('compare', mode === 'compare');
  $('viewB').hidden = mode !== 'compare';

  if (mode === 'compare') {
    const files = state.files;
    if (!state.compareA) state.compareA = state.selected || files[0] || null;
    if (!state.compareB) state.compareB = files.find((f) => f !== state.compareA) || files[1] || null;
    loadCompare();
  } else {
    if (state.selected) loadSingle(state.selected);
  }
  $('syncBtn').style.display = mode === 'compare' ? '' : 'none';
  renderProps();
}

function assignCompare(f) {
  const side = state.compareSide === 'B' ? 'B' : 'A';
  if (side === 'A') state.compareA = f; else state.compareB = f;
  loadCompare();
}

function loadCompare() {
  const fA = state.compareA;
  const fB = state.compareB;
  $('nameA').textContent = fA ? fA.name : 'файл не выбран';
  $('nameB').textContent = fB ? fB.name : 'файл не выбран';

  if (imgA) { imgA.remove(); imgA = null; }
  if (imgB) { imgB.remove(); imgB = null; }
  clearCanvas(canvasA, false);
  clearCanvas(canvasB, false);

  if (fA) {
    imgA = makeImage(fA, (img) => {
      imgA = img; canvasA.querySelector('.empty')?.remove(); canvasA.appendChild(img);
      state.rotation = 0; state.flipX = false;
      fitZoom();
      applyFilter();
      updateDims();
    });
  } else {
    showPlaceholder(canvasA, 'Выберите файл слева');
  }
  if (fB) {
    imgB = makeImage(fB, (img) => {
      imgB = img; canvasB.querySelector('.empty')?.remove(); canvasB.appendChild(img);
      state.rotationB = 0; state.flipXB = false;
      fitZoomB();
      applyFilter();
      if (state.sync) syncB();
    });
  } else {
    showPlaceholder(canvasB, 'Выберите файл справа');
  }
  renderProps();
}

function fitZoomB() {
  if (!imgB) return;
  const cw = canvasB.clientWidth - 24;
  const ch = canvasB.clientHeight - 24;
  state.zoomB = Math.max(0.02, Math.min(cw / imgB.naturalWidth, ch / imgB.naturalHeight, 1));
  state.panXB = state.panYB = 0;
  applyTransformB();
}

function applyTransformB() {
  if (!imgB) return;
  imgB.style.width = (imgB.naturalWidth * state.zoomB) + 'px';
  imgB.style.height = (imgB.naturalHeight * state.zoomB) + 'px';
  imgB.style.transform =
    `translate(-50%, -50%) translate(${state.panXB}px, ${state.panYB}px) ` +
    `rotate(${state.rotationB}deg) scaleX(${state.flipXB ? -1 : 1})`;
}

function syncB() {
  if (!imgB || !imgA) return;
  state.zoomB = state.zoom;
  state.panXB = state.panX;
  state.panYB = state.panY;
  applyTransformB();
}

function countGifFrames(bytes) {
  let count = 0;
  if (bytes.length < 13) return 0;
  let pos = 13;
  const packed = bytes[10];
  if (packed & 0x80) pos += 3 * (1 << ((packed & 7) + 1));
  const skipBlocks = () => {
    while (pos < bytes.length) {
      const n = bytes[pos++];
      if (!n) break;
      pos += n;
    }
  };
  while (pos < bytes.length) {
    const marker = bytes[pos++];
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      pos++;
      skipBlocks();
    } else if (marker === 0x2c) {
      count++;
      const lp = bytes[pos + 8];
      pos += 9;
      if (lp & 0x80) pos += 3 * (1 << ((lp & 7) + 1));
      pos++;
      skipBlocks();
    } else {
      break;
    }
  }
  return count;
}

async function readGifInfo(payload) {
  try {
    const comma = payload.dataUrl.indexOf(',');
    const bin = atob(payload.dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return countGifFrames(bytes);
  } catch (e) {
    return 0;
  }
}

/* ---------- сборка GIF ---------- */
async function buildGif() {
  const files = state.files;
  if (files.length < 2) return setStatus('Для GIF нужно минимум два изображения');

  const width = 480;
  const delay = 120;

  const encoder = GifEnc.GIFEncoder();
  let canvas = null;
  let count = 0;

  for (const f of files) {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = f.dataUrl;
    });

    if (!canvas) {
      const scale = Math.min(width / img.naturalWidth, width / img.naturalHeight, 1);
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = Math.min(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
    const dw = img.naturalWidth * s;
    const dh = img.naturalHeight * s;
    ctx.fillStyle = 'rgba(0,0,0,0)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);

    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const palette = GifEnc.quantize(data, 256);
    const index = GifEnc.applyPalette(data, palette);
    encoder.writeFrame(index, canvas.width, canvas.height, { palette, delay });
    count++;
    await new Promise((r) => setTimeout(r, 0));
  }

  encoder.finish();
  const blob = new Blob([encoder.bytes()], { type: 'image/gif' });
  const dataUrl = await new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.readAsDataURL(blob);
  });

  const saved = await bridge.saveFile({ name: 'animation.gif', dataUrl });
  if (saved) setStatus('GIF сохранён: ' + saved + ' · кадров ' + count);
}

/* ---------- свойства ---------- */
function renderProps() {
  const box = $('props');
  box.innerHTML = '';
  const f = state.mode === 'compare' ? state.compareA : state.selected;
  if (!f) {
    box.innerHTML = '<p class="muted">Выберите файл в списке</p>';
    return;
  }

  const rows = [
    ['Файл', f.name],
    ['Формат', f.ext || '—'],
    ['Размер', fmtSize(f.size)]
  ];

  const img = state.mode === 'compare' ? imgA : imgA;
  if (img && img.naturalWidth) {
    rows.push(['Ширина', img.naturalWidth + ' px']);
    rows.push(['Высота', img.naturalHeight + ' px']);
    rows.push(['Пиксели', (img.naturalWidth * img.naturalHeight).toLocaleString('ru-RU')]);
  }
  if (f.ext === 'SVG') rows.push(['Тип', 'Векторный (SVG)']);
  if (f.ext === 'GIF') {
    const g = f.gif || { frames: 0, delays: [] };
    rows.push(['Кадров', String(g.frames || '—')]);
    if (g.frames && g.delays && g.delays.length) {
      const total = g.delays.reduce((a, b) => a + b, 0);
      const fps = total > 0 ? (g.frames * 1000 / total) : 0;
      rows.push(['FPS', fps.toFixed(1)]);
      rows.push(['Длительность', (total / 1000).toFixed(2) + ' с']);
      $('gifFps').value = Math.max(1, Math.round(fps));
    }
  }

  if (state.mode === 'compare' && state.compareB) {
    rows.push(['Сравнение', state.compareB.name]);
    if (imgA && imgB) {
      rows.push(['Разница', (imgA.naturalWidth - imgB.naturalWidth) + ' × ' + (imgA.naturalHeight - imgB.naturalHeight)]);
    }
  }

  for (const [k, v] of rows) {
    const row = document.createElement('div');
    row.className = 'prop-row';
    const kk = document.createElement('span');
    kk.className = 'prop-key';
    kk.textContent = k;
    const vv = document.createElement('span');
    vv.className = 'prop-val';
    vv.textContent = v;
    vv.title = v;
    row.append(kk, vv);
    box.appendChild(row);
  }
}

/* ---------- действия ---------- */
function rotate() {
  state.rotation = (state.rotation + 90) % 360;
  applyTransform();
  updateDims();
  if (state.mode === 'compare' && imgB) {
    state.rotationB = (state.rotationB + 90) % 360;
    applyTransformB();
  }
}

function flip() {
  state.flipX = !state.flipX;
  applyTransform();
}

async function savePng() {
  const f = state.selected;
  if (!f) return setStatus('Сначала выберите файл');

  const img = new Image();
  await new Promise((res, rej) => {
    img.onload = res;
    img.onerror = rej;
    img.src = f.dataUrl;
  });

  const rot = state.rotation % 360;
  const w = (rot === 90 || rot === 270) ? img.naturalHeight : img.naturalWidth;
  const h = (rot === 90 || rot === 270) ? img.naturalWidth : img.naturalHeight;

  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.filter = 'brightness(' + state.brightness + '%) contrast(' + state.contrast + '%) saturate(' + state.saturation + '%)';
  ctx.translate(w / 2, h / 2);
  ctx.rotate(rot * Math.PI / 180);
  ctx.scale(state.flipX ? -1 : 1, 1);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

  const dataUrl = cv.toDataURL('image/png');
  const base = f.name.replace(/\.[^.]+$/, '');
  const saved = await bridge.saveFile({ name: base + '.png', dataUrl });
  if (saved) setStatus('Сохранено: ' + saved);
}

function removeSelected() {
  const f = state.selected;
  if (!f) return;
  state.files = state.files.filter((x) => x.path !== f.path);
  if (state.compareA === f) state.compareA = null;
  if (state.compareB === f) state.compareB = null;
  state.selected = state.files[0] || null;
  if (imgA) { imgA.remove(); imgA = null; }
  if (imgB) { imgB.remove(); imgB = null; }
  renderList();
  if (state.selected) selectFile(state.selected);
  else {
    canvasA.innerHTML = '<div class="empty"><p>Файл не выбран</p></div>';
    $('nameA').textContent = 'файл не выбран';
    renderProps();
    dimsEl.textContent = '';
  }
}

/* ---------- события ---------- */
$('openBtn').addEventListener('click', async () => {
  const payloads = await bridge.openDialog();
  await addPayloads(payloads);
});

$('rotBtn').addEventListener('click', rotate);
$('flipBtn').addEventListener('click', flip);
$('saveBtn').addEventListener('click', savePng);
$('gifBtn').addEventListener('click', buildGif);
$('removeBtn').addEventListener('click', removeSelected);

document.querySelectorAll('.mode').forEach((b) => {
  b.addEventListener('click', () => setMode(b.dataset.mode));
});

document.querySelectorAll('[data-zoom]').forEach((b) => {
  b.addEventListener('click', () => {
    const a = b.dataset.zoom;
    if (a === 'fit') fitZoom();
    else if (a === 'one') setZoom(1);
    else if (a === 'in') setZoom(state.zoom * 1.25);
    else if (a === 'out') setZoom(state.zoom / 1.25);
  });
});

$('bgBtn').addEventListener('click', () => {
  const order = ['checker', 'dark', 'light'];
  const labels = { checker: 'Шахматка', dark: 'Тёмный', light: 'Светлый' };
  state.bg = order[(order.indexOf(state.bg) + 1) % order.length];
  [canvasA, canvasB].forEach((c) => {
    c.classList.toggle('bg-dark', state.bg === 'dark');
    c.classList.toggle('bg-light', state.bg === 'light');
  });
  $('bgBtn').textContent = labels[state.bg];
});

$('syncBtn').addEventListener('click', () => {
  state.sync = !state.sync;
  $('syncBtn').classList.toggle('on', state.sync);
  if (state.sync) syncB();
});
$('syncBtn').classList.toggle('on', state.sync);

function zoomAt(el, e, isB) {
  const factor = e.deltaY > 0 ? 1 / 1.12 : 1.12;
  if (!isB) {
    setZoom(state.zoom * factor, e.clientX, e.clientY);
    if (state.sync && state.mode === 'compare') syncB();
    return;
  }
  if (!imgB) return;
  const rect = el.getBoundingClientRect();
  const mx = e.clientX - rect.left - rect.width / 2;
  const my = e.clientY - rect.top - rect.height / 2;
  const zoom = Math.max(0.02, Math.min(40, state.zoomB * factor));
  const k = zoom / state.zoomB;
  state.panXB = mx - k * (mx - state.panXB);
  state.panYB = my - k * (my - state.panYB);
  state.zoomB = zoom;
  applyTransformB();
}

canvasA.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(canvasA, e, false); }, { passive: false });
canvasB.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(canvasB, e, true); }, { passive: false });

function bindPan(el, isB) {
  let dragging = false;
  let lx = 0;
  let ly = 0;

  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (isB ? !imgB : !imgA) return;
    dragging = true;
    lx = e.clientX;
    ly = e.clientY;
    el.classList.add('panning');
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lx;
    const dy = e.clientY - ly;
    lx = e.clientX;
    ly = e.clientY;
    if (isB) {
      state.panXB += dx;
      state.panYB += dy;
      applyTransformB();
    } else {
      state.panX += dx;
      state.panY += dy;
      applyTransform();
      if (state.sync && state.mode === 'compare') syncB();
    }
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    el.classList.remove('panning');
  });
  el.addEventListener('dblclick', () => { if (!isB) fitZoom(); else fitZoomB(); });
}

bindPan(canvasA, false);
bindPan(canvasB, true);

/* ---------- перетаскивание файлов ---------- */
const dz = $('dropzone');
let dragDepth = 0;

window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  dz.classList.add('on');
});
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth--;
  if (dragDepth <= 0) { dragDepth = 0; dz.classList.remove('on'); }
});
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dz.classList.remove('on');
  const paths = [];
  for (const f of e.dataTransfer.files) {
    try {
      const p = bridge.pathForFile(f);
      if (p) paths.push(p);
    } catch (err) { }
  }
  await addPaths(paths);
});

/* ---------- самотест ---------- */
async function runSelfTest() {
  const log = [];
  try {
    const files = (window.__selftestFiles || []).slice();
    log.push('input=' + files.length);
    log.push('first=' + (files[0] || 'нет'));
    const payloads = await bridge.readPaths(files);
    log.push('read=' + payloads.length);
    await addPayloads(payloads);
    log.push('files=' + state.files.length);
    await new Promise((r) => setTimeout(r, 1200));
    log.push('zoom=' + state.zoom.toFixed(3));
    const listA = state.files.map((f) => f.ext + ':' + f.name);
    log.push('list=' + listA.join(','));

    const svgFile = state.files.find((f) => f.ext === 'SVG');
    const pngFile = state.files.find((f) => f.ext !== 'SVG');
    if (svgFile) {
      setMode('single');
      selectFile(svgFile);
      await new Promise((r) => setTimeout(r, 1200));
      log.push('svg=' + (imgA ? imgA.naturalWidth + 'x' + imgA.naturalHeight : 'null'));
    }

    if (svgFile) {
      setMode('single');
      selectFile(svgFile);
      await new Promise((r) => setTimeout(r, 1200));
      log.push('svg=' + (imgA ? imgA.naturalWidth + 'x' + imgA.naturalHeight : 'null'));
    }

    setMode('compare');
    state.compareA = pngFile || state.files[0];
    state.compareB = svgFile || state.files[1];
    loadCompare();
    await new Promise((r) => setTimeout(r, 1400));
    log.push('A=' + (imgA ? imgA.naturalWidth + 'x' + imgA.naturalHeight : 'null'));
    log.push('B=' + (imgB ? imgB.naturalWidth + 'x' + imgB.naturalHeight : 'null'));
    log.push('props=' + document.querySelectorAll('.prop-row').length);

    state.rotation = 90;
    applyTransform();
    log.push('rot=' + imgA.style.transform.slice(0, 40));

    const gifFile = state.files.find((f) => f.ext === 'GIF');
    log.push('gifFrames=' + (gifFile ? gifFile.counted : 'нет'));
    if (gifFile) {
      const comma = gifFile.dataUrl.indexOf(',');
      const bin = atob(gifFile.dataUrl.slice(comma + 1));
      log.push('gifHead=' + bin.slice(0, 6).replace(/[^\x20-\x7e]/g, '.') + ' len=' + bin.length + ' pct=' + bin.indexOf('NETSCAPE'));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const poses = [];
      for (let i = 0; i < Math.min(bytes.length, 400); i++) if (bytes[i] === 0x2c) poses.push(i);
      log.push('commaPositions=' + poses.join(',').slice(0, 120));
    }

    const srcFiles = state.files.filter((f) => f.ext !== 'SVG').slice(0, 2);
    if (srcFiles.length >= 2) {
      const enc = GifEnc.GIFEncoder();
      let made = 0;
      for (const f of srcFiles) {
        const im = await new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = f.dataUrl;
        });
        const size = Math.min(180, im.naturalWidth, im.naturalHeight);
        const cv = document.createElement('canvas');
        cv.width = size;
        cv.height = size;
        const cx = cv.getContext('2d');
        cx.drawImage(im, 0, 0, size, size);
        const px = cx.getImageData(0, 0, size, size).data;
        const pal = GifEnc.quantize(px, 256);
        enc.writeFrame(GifEnc.applyPalette(px, pal), size, size, { palette: pal, delay: 100 });
        made++;
      }
      enc.finish();
      const bytes = enc.bytes();
      log.push('encFrames=' + countGifFrames(bytes) + ' bytes=' + bytes.length + ' made=' + made);
      try {
        const rt = await decodeGifFrames(bytes);
        log.push('roundtrip=' + rt.length + ' first=' + rt[0].width + 'x' + rt[0].height);
      } catch (e) { log.push('roundtripFAIL ' + e.message); }
    }
    const gifF = state.files.find((f) => f.ext === 'GIF');
    if (gifF) {
      try {
        const dfr = await decodeGifFrames(bytesFromDataUrl(gifF.dataUrl));
        log.push('decoded=' + dfr.length + ' first=' + dfr[0].width + 'x' + dfr[0].height);
        const enc2 = GifEnc.GIFEncoder();
        for (const cv of dfr) {
          const px2 = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
          const p2 = GifEnc.quantize(px2, 256);
          enc2.writeFrame(GifEnc.applyPalette(px2, p2), cv.width, cv.height, { palette: p2, delay: 50 });
        }
        enc2.finish();
        const b2 = enc2.bytes();
        const i2 = parseGifInfo(b2);
        log.push('fps20=' + i2.frames + ' delays=' + i2.delays.join('/') + ' bytes=' + b2.length);
      } catch (e) { log.push('decodeFAIL ' + e.message); }
    }
    const pngF = state.files.find((f) => f.ext !== 'SVG' && f.ext !== 'GIF');
    if (pngF) {
      try {
        const im2 = await loadImageSrc(pngF.dataUrl);
        const cv2 = document.createElement('canvas');
        cv2.width = 120; cv2.height = 120;
        cv2.getContext('2d').drawImage(im2, 0, 0, 120, 120);
        const px3 = cv2.getContext('2d').getImageData(0, 0, 120, 120).data;
        const pal3 = GifEnc.quantize(px3, 4);
        const idx3 = GifEnc.applyPalette(px3, pal3);
        const usedCol = new Set(idx3);
        let totalLoops = 0;
        for (const c of usedCol) totalLoops += traceLayer(idx3, 120, 120, c).length;
        log.push('vec colors=' + usedCol.size + ' loops=' + totalLoops);
      } catch (e) { log.push('vecFAIL ' + e.message); }
    }
    log.push('RESULT=OK');
  } catch (e) {
    log.push('RESULT=FAIL ' + (e && e.stack ? e.stack : e));
  }
  await bridge.selftestDone(log.join('\n'));
}

/* ---------- старт ---------- */
const params = new URLSearchParams(location.search);
if (params.get('selftest') === '1') {
  window.addEventListener('DOMContentLoaded', () => setTimeout(runSelfTest, 300));
}


/* ---------- GIF: информация и FPS ---------- */
function bytesFromDataUrl(dataUrl) {
  const comma = dataUrl.indexOf(',');
  const bin = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function parseGifInfo(bytes) {
  const out = { frames: 0, delays: [] };
  if (bytes.length < 13) return out;
  let pos = 13;
  const packed = bytes[10];
  if (packed & 0x80) pos += 3 * (1 << ((packed & 7) + 1));
  let pendingDelay = 0;
  while (pos < bytes.length) {
    const marker = bytes[pos++];
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = bytes[pos++];
      if (label === 0xf9) {
        const size = bytes[pos];
        if (size >= 4) pendingDelay = (bytes[pos + 2] | (bytes[pos + 3] << 8)) * 10;
      }
      while (pos < bytes.length) {
        const n = bytes[pos++];
        if (!n) break;
        pos += n;
      }
    } else if (marker === 0x2c) {
      out.frames++;
      out.delays.push(pendingDelay > 0 ? pendingDelay : 100);
      pendingDelay = 0;
      const lp = bytes[pos + 8];
      pos += 9;
      if (lp & 0x80) pos += 3 * (1 << ((lp & 7) + 1));
      pos++;
      while (pos < bytes.length) {
        const n = bytes[pos++];
        if (!n) break;
        pos += n;
      }
    } else break;
  }
  return out;
}

async function gifInfoOf(payload) {
  try { return parseGifInfo(bytesFromDataUrl(payload.dataUrl)); }
  catch (e) { return { frames: 0, delays: [] }; }
}

function blobToDataUrl(blob) {
  return new Promise((res) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.readAsDataURL(blob);
  });
}

async function decodeGifFrames(bytes) {
  if (!('ImageDecoder' in window)) throw new Error('ImageDecoder недоступен в этой версии');
  const dec = new ImageDecoder({ data: bytes, type: 'image/gif' });
  await dec.tracks.ready;
  try { await dec.completed; } catch (e) { }
  const track = dec.tracks.selectedTrack;
  const n = track.frameCount || 0;
  const frames = [];
  for (let i = 0; i < n; i++) {
    const { image } = await dec.decode({ frameIndex: i });
    const c = document.createElement('canvas');
    c.width = image.displayWidth;
    c.height = image.displayHeight;
    c.getContext('2d').drawImage(image, 0, 0);
    image.close();
    frames.push(c);
  }
  return frames;
}

async function applyFps() {
  const f = state.mode === 'compare' ? (state.compareA || state.selected) : state.selected;
  if (!f) return setStatus('Выберите GIF в списке');
  if (f.ext !== 'GIF') return setStatus('FPS можно менять только у GIF');
  const fps = Math.max(1, Math.min(60, parseInt($('gifFps').value, 10) || 10));
  try {
    setStatus('Разбираю кадры…');
    const frames = await decodeGifFrames(bytesFromDataUrl(f.dataUrl));
    if (!frames.length) return setStatus('Кадры не найдены');
    const enc = GifEnc.GIFEncoder();
    const delay = Math.round(1000 / fps);
    for (const cv of frames) {
      const px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      const pal = GifEnc.quantize(px, 256);
      enc.writeFrame(GifEnc.applyPalette(px, pal), cv.width, cv.height, { palette: pal, delay });
      await new Promise((r) => setTimeout(r, 0));
    }
    enc.finish();
    const dataUrl = await blobToDataUrl(new Blob([enc.bytes()], { type: 'image/gif' }));
    const base = f.name.replace(/\.gif$/i, '');
    const saved = await bridge.saveFile({ name: base + '-' + fps + 'fps.gif', dataUrl });
    if (saved) setStatus('Сохранено: ' + saved + ' · ' + fps + ' FPS · кадров ' + frames.length);
  } catch (e) {
    setStatus('Ошибка FPS: ' + e.message);
  }
}

/* ---------- векторизация ---------- */
function traceLayer(idx, w, h, k) {
  const edges = new Map();
  const add = (x1, y1, x2, y2) => {
    const key = x1 + ',' + y1;
    let arr = edges.get(key);
    if (!arr) { arr = []; edges.set(key, arr); }
    arr.push([x2, y2]);
  };
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? -1 : idx[y * w + x];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (at(x, y) !== k) continue;
      if (at(x, y - 1) !== k) add(x, y, x + 1, y);
      if (at(x + 1, y) !== k) add(x + 1, y, x + 1, y + 1);
      if (at(x, y + 1) !== k) add(x + 1, y + 1, x, y + 1);
      if (at(x - 1, y) !== k) add(x, y + 1, x, y);
    }
  }
  const loops = [];
  edges.forEach((outs, key) => {
    while (outs.length) {
      const pts = [];
      let curKey = key;
      let guard = 0;
      while (guard++ < 1000000) {
        const arr = edges.get(curKey);
        if (!arr || !arr.length) break;
        const c = curKey.split(',');
        pts.push([+c[0], +c[1]]);
        const nx = arr.pop();
        curKey = nx[0] + ',' + nx[1];
        if (curKey === key) break;
      }
      if (pts.length > 3) loops.push(pts);
    }
  });
  return loops;
}

function rdpOpen(points, eps) {
  if (points.length < 3) return points;
  let maxD = 0;
  let at = 0;
  const x1 = points[0][0], y1 = points[0][1];
  const x2 = points[points.length - 1][0], y2 = points[points.length - 1][1];
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < points.length - 1; i++) {
    const px = points[i][0], py = points[i][1];
    const d = Math.abs(dy * px - dx * py + x2 * y1 - y2 * x1) / len;
    if (d > maxD) { maxD = d; at = i; }
  }
  if (maxD > eps) {
    const left = rdpOpen(points.slice(0, at + 1), eps);
    const right = rdpOpen(points.slice(at), eps);
    return left.slice(0, -1).concat(right);
  }
  return [points[0], points[points.length - 1]];
}

function simplifyLoop(points, eps) {
  if (points.length < 6) return points;
  const half = Math.floor(points.length / 2);
  const a = rdpOpen(points.slice(0, half + 1), eps);
  const b = rdpOpen(points.slice(half).concat([points[0]]), eps);
  return a.slice(0, -1).concat(b.slice(0, -1));
}

function svgDataUrl(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return 'data:image/svg+xml;base64,' + btoa(bin);
}

function loadImageSrc(src) {
  return new Promise((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = src;
  });
}

async function toSvg() {
  const f = state.mode === 'compare' ? (state.compareA || state.selected) : state.selected;
  if (!f) return setStatus('Выберите изображение');
  try {
    setStatus('Векторизую…');
    const img = await loadImageSrc(f.dataUrl);
    const maxSide = 400;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(8, Math.round(img.naturalWidth * scale));
    const h = Math.max(8, Math.round(img.naturalHeight * scale));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data;
    const colorCount = Math.max(2, Math.min(64, parseInt($('svgColors').value, 10) || 8));
    const palette = GifEnc.quantize(px, colorCount);
    const idx = GifEnc.applyPalette(px, palette);
    const used = new Set();
    for (let i = 0; i < idx.length; i++) used.add(idx[i]);
    const parts = [];
    for (const k of used) {
      const loops = traceLayer(idx, w, h, k);
      if (!loops.length) continue;
      const col = palette[k] || [0, 0, 0];
      let d = '';
      for (const loop of loops) {
        const simp = simplifyLoop(loop, 1.1);
        if (simp.length < 3) continue;
        d += 'M' + simp.map((p) => p[0] + ' ' + p[1]).join('L') + 'Z';
      }
      if (d) parts.push('<path fill="rgb(' + col[0] + ',' + col[1] + ',' + col[2] + ')" fill-rule="evenodd" d="' + d + '"/>');
      await new Promise((r) => setTimeout(r, 0));
    }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + img.naturalWidth + '" height="' + img.naturalHeight +
      '" viewBox="0 0 ' + w + ' ' + h + '">' + parts.join('') + '</svg>';
    const base = f.name.replace(/\.[^.]+$/, '');
    const saved = await bridge.saveFile({ name: base + '.svg', dataUrl: svgDataUrl(svg) });
    if (saved) setStatus('SVG сохранён: ' + saved + ' · фигур ' + parts.length);
  } catch (e) {
    setStatus('Ошибка векторизации: ' + e.message);
  }
}

/* ---------- коррекция ---------- */
function bindSlider(id, key) {
  const el = $(id);
  const out = $(id + 'V');
  if (!el || !out) return;
  el.addEventListener('input', () => {
    state[key] = +el.value;
    out.textContent = el.value;
    applyFilter();
  });
  el.addEventListener('dblclick', () => {
    el.value = 100;
    state[key] = 100;
    out.textContent = '100';
    applyFilter();
  });
}
bindSlider('brightness', 'brightness');
bindSlider('contrast', 'contrast');
bindSlider('saturation', 'saturation');

const fpsBtn = $('applyFps');
if (fpsBtn) fpsBtn.addEventListener('click', applyFps);
const svgBtn = $('toSvg');
if (svgBtn) svgBtn.addEventListener('click', toSvg);
