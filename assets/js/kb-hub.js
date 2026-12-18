(function () {
  'use strict';
  var CDN = {
    xlsx: 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
    pdfjs: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    mammoth: 'https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js',
    jszip: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    tess: 'https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.0.5/tesseract.min.js',
    jspdf: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    atable: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js',
    docx: 'https://cdn.jsdelivr.net/npm/docx@7.8.2/build/index.js',
    pptx: 'https://cdnjs.cloudflare.com/ajax/libs/pptxgenjs/3.12.0/pptxgen.bundle.js',
    ocr: '/assets/js/kb-ocr.js'
  };
  var XL = /\.(xlsx|xls|xlsm|csv)$/i, MAXROWS = 2000, IMGROWS = 300, cut = false;
  var el = function (id) { return document.getElementById(id); };
  var T = function (k, v) { return window.kbT(k, v); };
  var FMT = function (k) { return k === 'img' ? T('fmtImg') : ({ pdf: 'PDF', word: 'Word', ppt: 'PowerPoint', xl: 'Excel' })[k]; };
  var input = el('kbFile'), drop = el('kbDrop'), dropT = el('kbDropT'), go = el('kbGo'), dl = el('kbDl');
  var st = el('kbStatus'), pv = el('kbPrev'), nm = el('kbName');
  var chips = document.querySelectorAll('.chip');
  var M = null, file = null, blob = null, carry = null, loaded = {};

  function say(m, e) { st.textContent = m; st.className = 'kb-status' + (e ? ' err' : ''); }
  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function num(v) { return /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v) ? Number(v) : v; }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }

  function loadScript(u) {
    if (!loaded[u]) {
      loaded[u] = new Promise(function (res, rej) {
        var s = document.createElement('script');
        s.src = u; s.onload = res;
        s.onerror = function () { delete loaded[u]; rej(new Error(T('eLib'))); };
        document.head.appendChild(s);
      });
    }
    return loaded[u];
  }
  async function loadLibs(l) { for (var i = 0; i < l.length; i++) { await loadScript(CDN[l[i]]); } }

  /* ---------- Into Excel ---------- */
  async function fromPdf(f) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    var pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise, out = [];
    for (var p = 1; p <= pdf.numPages; p++) {
      say(T('sPage', { a: p, b: pdf.numPages }));
      var tc = await (await pdf.getPage(p)).getTextContent();
      var items = tc.items.filter(function (i) { return clean(i.str) !== ''; }).map(function (i) {
        return { s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || 10 };
      });
      items.sort(function (a, b) { return b.y - a.y || a.x - b.x; });
      var lines = [];
      items.forEach(function (it) {
        var l = lines[lines.length - 1];
        if (l && Math.abs(l.y - it.y) <= Math.max(2, it.h * 0.4)) { l.it.push(it); } else { lines.push({ y: it.y, it: [it] }); }
      });
      var rows = lines.map(function (l) {
        l.it.sort(function (a, b) { return a.x - b.x; });
        var cells = [], cur = null;
        l.it.forEach(function (it) {
          if (cur && it.x - cur.end <= Math.max(it.h * 0.6, 4)) { cur.t += (it.x - cur.end > 1 ? ' ' : '') + it.s; cur.end = it.x + it.w; }
          else { cur = { t: it.s, end: it.x + it.w }; cells.push(cur); }
        });
        return cells.map(function (c) { return clean(c.t); });
      });
      if (rows.length) out.push({ name: 'Page ' + p, rows: rows });
    }
    return out;
  }

  async function fromDocx(f) {
    say(T('sWord'));
    var r = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() });
    var doc = new DOMParser().parseFromString(r.value, 'text/html'), out = [];
    each(doc.querySelectorAll('table'), function (t, i) {
      var rows = [];
      each(t.querySelectorAll('tr'), function (tr) {
        rows.push(Array.prototype.map.call(tr.children, function (c) { return clean(c.textContent); }));
      });
      if (rows.length) out.push({ name: 'Table ' + (i + 1), rows: rows });
    });
    if (!out.length) {
      var rows2 = [];
      each(doc.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li'), function (n) { var t = clean(n.textContent); if (t) rows2.push([t]); });
      if (rows2.length) out.push({ name: 'Text', rows: rows2 });
    }
    return out;
  }

  async function fromPptx(f) {
    var zip = await JSZip.loadAsync(await f.arrayBuffer());
    var names = Object.keys(zip.files).filter(function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); })
      .sort(function (a, b) { return parseInt(a.match(/(\d+)\.xml/)[1], 10) - parseInt(b.match(/(\d+)\.xml/)[1], 10); });
    if (!names.length) throw new Error(T('eNoSlides'));
    var out = [];
    function ptext(p) { return clean(Array.prototype.map.call(p.getElementsByTagName('a:t'), function (t) { return t.textContent; }).join('')); }
    for (var i = 0; i < names.length; i++) {
      say(T('sSlide', { a: i + 1, b: names.length }));
      var d = new DOMParser().parseFromString(await zip.file(names[i]).async('string'), 'application/xml'), rows = [];
      each(d.getElementsByTagName('a:tr'), function (tr) {
        var row = [];
        each(tr.getElementsByTagName('a:tc'), function (tc) {
          row.push(clean(Array.prototype.map.call(tc.getElementsByTagName('a:p'), ptext).join(' ')));
        });
        rows.push(row);
      });
      each(d.getElementsByTagName('p:sp'), function (sp) {
        each(sp.getElementsByTagName('a:p'), function (p) { var t = ptext(p); if (t) rows.push([t]); });
      });
      if (rows.length) out.push({ name: 'Slide ' + (i + 1), rows: rows });
    }
    return out;
  }

  async function fromImage(f) {
    var rows = await window.kbOcr(f, say);
    return rows.length ? [{ name: 'Image text', rows: rows }] : [];
  }

  function xlsxBlob(sheets) {
    var w = XLSX.utils.book_new(), used = {};
    sheets.forEach(function (s) {
      var n = s.name.replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31) || 'Sheet', base = n, k = 2;
      while (used[n.toLowerCase()]) { n = base.slice(0, 27) + ' ' + k++; }
      used[n.toLowerCase()] = 1;
      var rows = s.rows.map(function (r) { return r.map(num); }), wid = [];
      rows.forEach(function (r) { r.forEach(function (c, i) { wid[i] = Math.min(60, Math.max(wid[i] || 8, String(c).length + 2)); }); });
      var ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = wid.map(function (x) { return { wch: x }; });
      XLSX.utils.book_append_sheet(w, ws, n);
    });
    return new Blob([XLSX.write(w, { bookType: 'xlsx', type: 'array' })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ---------- Out of Excel ---------- */
  async function readBook(f) {
    var b = XLSX.read(await f.arrayBuffer(), { type: 'array' }), out = [];
    cut = false;
    b.SheetNames.forEach(function (n) {
      var rows = XLSX.utils.sheet_to_json(b.Sheets[n], { header: 1, raw: false, defval: '' })
        .map(function (r) { return r.map(clean); })
        .filter(function (r) { return r.some(function (c) { return c !== ''; }); });
      if (!rows.length) return;
      if (rows.length > MAXROWS) { rows = rows.slice(0, MAXROWS); cut = true; }
      var w = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
      rows.forEach(function (r) { while (r.length < w) r.push(''); });
      out.push({ name: n, rows: rows, cols: w });
    });
    return out;
  }

  function toPdf(sheets) {
    var J = window.jspdf.jsPDF;
    function orient(s) { return s.cols > 6 ? 'landscape' : 'portrait'; }
    var doc = new J({ orientation: orient(sheets[0]), unit: 'pt', format: 'a4' });
    sheets.forEach(function (s, i) {
      if (i) doc.addPage('a4', orient(s));
      doc.setFontSize(12); doc.text(s.name, 40, 34);
      doc.autoTable({ head: [s.rows[0]], body: s.rows.slice(1), startY: 46, margin: { left: 40, right: 40 }, styles: { fontSize: 8, cellPadding: 3 }, headStyles: { fillColor: [18, 27, 46] } });
    });
    return doc.output('blob');
  }

  function toDocx(sheets) {
    var D = docx, kids = [];
    sheets.forEach(function (s) {
      kids.push(new D.Paragraph({ text: s.name, heading: D.HeadingLevel.HEADING_2 }));
      kids.push(new D.Table({
        width: { size: 100, type: D.WidthType.PERCENTAGE },
        rows: s.rows.map(function (r, ri) {
          return new D.TableRow({
            tableHeader: ri === 0,
            children: r.map(function (c) {
              return new D.TableCell({ children: [new D.Paragraph({ children: [new D.TextRun({ text: c, bold: ri === 0, size: 18 })] })] });
            })
          });
        })
      }));
      kids.push(new D.Paragraph({ text: '' }));
    });
    return D.Packer.toBlob(new D.Document({ sections: [{ properties: { page: { size: { orientation: D.PageOrientation.LANDSCAPE } } }, children: kids }] }));
  }

  function toPptx(sheets) {
    var p = new PptxGenJS();
    p.layout = 'LAYOUT_WIDE';
    sheets.forEach(function (s) {
      var head = s.rows[0], body = s.rows.slice(1), part = 0;
      for (var i = 0; i < Math.max(body.length, 1); i += 12) {
        part++;
        var sl = p.addSlide();
        sl.addText(s.name + (part > 1 ? ' (' + part + ')' : ''), { x: 0.4, y: 0.2, w: 12.5, h: 0.5, fontSize: 20, bold: true, color: '1F2A44' });
        var data = [head].concat(body.slice(i, i + 12)).map(function (r, ri) {
          return r.map(function (c) {
            return { text: c, options: { bold: ri === 0, fontSize: s.cols > 8 ? 8 : 11, fill: { color: ri === 0 ? 'DCE6F5' : 'FFFFFF' } } };
          });
        });
        sl.addTable(data, { x: 0.4, y: 0.9, w: 12.5, border: { type: 'solid', pt: 0.5, color: '999999' } });
      }
    });
    return p.write({ outputType: 'blob' });
  }

  function toPng(sheets) {
    var s = sheets[0], rows = s.rows.slice(0, IMGROWS), cv = document.createElement('canvas'), x = cv.getContext('2d');
    var RH = 30, widths = [], total = 0, i, j;
    x.font = '14px Arial, sans-serif';
    for (j = 0; j < s.cols; j++) {
      var m = 0;
      for (i = 0; i < rows.length; i++) { m = Math.max(m, x.measureText(rows[i][j]).width); }
      widths[j] = Math.min(260, Math.max(60, Math.ceil(m) + 20)); total += widths[j];
    }
    var H = rows.length * RH, k = (total > 7000 || H > 7000) ? 1 : 2;
    cv.width = total * k; cv.height = H * k; x.scale(k, k);
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, total, H);
    function fit(t, w) {
      if (x.measureText(t).width <= w - 14) return t;
      while (t.length > 1 && x.measureText(t + '…').width > w - 14) t = t.slice(0, -1);
      return t + '…';
    }
    rows.forEach(function (r, ri) {
      var cx = 0;
      if (ri === 0) { x.fillStyle = '#e6edf7'; x.fillRect(0, 0, total, RH); }
      r.forEach(function (c, cj) {
        x.strokeStyle = '#c8d0dc'; x.strokeRect(cx + 0.5, ri * RH + 0.5, widths[cj], RH);
        x.fillStyle = '#10182b'; x.font = (ri === 0 ? 'bold ' : '') + '14px Arial, sans-serif';
        x.textBaseline = 'middle'; x.fillText(fit(c, widths[cj]), cx + 7, ri * RH + RH / 2);
        cx += widths[cj];
      });
    });
    return new Promise(function (res, rej) {
      cv.toBlob(function (b) { b ? res(b) : rej(new Error(T('eImgBig'))); }, 'image/png');
    });
  }

  /* ---------- Modes ---------- */
  var XLMIME = /(spreadsheetml\.sheet|ms-excel|macroenabled\.12|csv)/i;
  var XLACC = '.xlsx,.xls,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv';
  var isZip = function (g) { return g.zip; };
  var isXl = function (g) { return g.zip || g.ole; };

  var MODES = {
    'pdf-to-excel': { kind: 'in', a: 'pdf', b: 'xl', hk: 'hPdfXl', libs: ['xlsx', 'pdfjs'], ext: /\.pdf$/i, mime: /^application\/pdf$/i, magic: function (g) { return g.pdf; }, acc: '.pdf,application/pdf', ext2: 'xlsx', max: 25, run: fromPdf },
    'word-to-excel': { kind: 'in', a: 'word', b: 'xl', hk: 'hWordXl', libs: ['xlsx', 'mammoth'], ext: /\.docx$/i, mime: /wordprocessingml\.document$/i, magic: isZip, acc: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext2: 'xlsx', max: 25, run: fromDocx },
    'ppt-to-excel': { kind: 'in', a: 'ppt', b: 'xl', hk: 'hPptXl', libs: ['xlsx', 'jszip'], ext: /\.pptx$/i, mime: /presentationml\.presentation$/i, magic: isZip, acc: '.pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation', ext2: 'xlsx', max: 25, run: fromPptx },
    'image-to-excel': { kind: 'in', a: 'img', b: 'xl', hk: 'hImgXl', warn: 'warnImg', libs: ['xlsx', 'tess', 'ocr'], ext: /\.(jpe?g|png|webp|bmp|gif)$/i, mime: /^image\//, magic: function (g) { return g.img; }, acc: '.jpg,.jpeg,.png,.webp,.bmp,image/*', ext2: 'xlsx', max: 25, run: fromImage },
    'excel-to-pdf': { kind: 'out', a: 'xl', b: 'pdf', hk: 'hXlPdf', libs: ['xlsx', 'jspdf', 'atable'], ext: XL, mime: XLMIME, magic: isXl, acc: XLACC, ext2: 'pdf', max: 15, run: toPdf },
    'excel-to-word': { kind: 'out', a: 'xl', b: 'word', hk: 'hXlWord', libs: ['xlsx', 'docx'], ext: XL, mime: XLMIME, magic: isXl, acc: XLACC, ext2: 'docx', max: 15, run: toDocx },
    'excel-to-ppt': { kind: 'out', a: 'xl', b: 'ppt', hk: 'hXlPpt', libs: ['xlsx', 'pptx'], ext: XL, mime: XLMIME, magic: isXl, acc: XLACC, ext2: 'pptx', max: 15, run: toPptx },
    'excel-to-image': { kind: 'out', a: 'xl', b: 'img', hk: 'hXlImg', libs: ['xlsx'], ext: XL, mime: XLMIME, magic: isXl, acc: XLACC, ext2: 'png', max: 15, run: toPng }
  };

  async function sniff(f) {
    var b = new Uint8Array(await f.slice(0, 12).arrayBuffer());
    var s = String.fromCharCode.apply(null, b);
    return {
      pdf: s.slice(0, 4) === '%PDF',
      zip: s.slice(0, 2) === 'PK',
      ole: b[0] === 0xD0 && b[1] === 0xCF,
      img: (b[0] === 0x89 && s.slice(1, 4) === 'PNG') || (b[0] === 0xFF && b[1] === 0xD8) || s.slice(0, 4) === 'GIF8' || s.slice(0, 2) === 'BM' || (s.slice(0, 4) === 'RIFF' && s.slice(8, 12) === 'WEBP')
    };
  }

  async function pick(f) {
    if (!f) return;
    var ok = M.ext.test(f.name) || M.mime.test(f.type);
    if (!ok) {
      try { ok = M.magic(await sniff(f)); } catch (e) { ok = false; }
    }
    if (!ok) { say(T('sBad'), true); return; }
    if (f.size > M.max * 1024 * 1024) { say(T('sBig', { n: M.max }), true); return; }
    file = f; blob = null; dl.disabled = true; pv.textContent = '';
    nm.textContent = f.name; go.disabled = false; say(T('sReady'));
  }

  function renderTexts() {
    each(chips, function (c) {
      var m = MODES[c.getAttribute('data-mode')];
      c.textContent = FMT(m.a) + ' ' + T('arrow') + ' ' + FMT(m.b);
    });
    if (!M) return;
    el('kbTitle').textContent = T('titleFmt', { a: FMT(M.a), b: FMT(M.b) });
    dropT.textContent = T('dropT', { x: FMT(M.a) });
    go.textContent = T('btnGo', { x: FMT(M.b) });
  }

  function setMode(id) {
    M = MODES[id];
    each(chips, function (c) { var on = c.getAttribute('data-mode') === id; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    input.setAttribute('accept', M.acc);
    file = null; blob = null; dl.disabled = true; go.disabled = true; pv.textContent = ''; nm.textContent = ''; input.value = '';
    renderTexts();
    say(T(M.hk));
    if (history.replaceState) history.replaceState(null, '', '#' + id);
    loadLibs(M.libs).catch(function () {});
    if (M.kind === 'out' && carry) { pick(carry); say(T('sUsing')); }
  }

  function preview(s) {
    pv.textContent = '';
    var t = document.createElement('table');
    s.rows.slice(0, 8).forEach(function (r) {
      var tr = document.createElement('tr');
      r.slice(0, 12).forEach(function (c) { var td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
      t.appendChild(tr);
    });
    pv.appendChild(t);
  }

  each(chips, function (c) { c.addEventListener('click', function () { setMode(c.getAttribute('data-mode')); }); });
  input.addEventListener('change', function () { pick(input.files[0]); });
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('on'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('on'); }); });
  drop.addEventListener('drop', function (e) { pick(e.dataTransfer.files[0]); });

  go.addEventListener('click', async function () {
    if (!file) return;
    go.disabled = true; dl.disabled = true; say(T('sPrep'));
    try {
      await loadLibs(M.libs);
      var sheets, note = '';
      if (M.kind === 'in') {
        sheets = await M.run(file);
        if (!sheets.length) throw new Error(T('eNoText'));
        blob = xlsxBlob(sheets);
        carry = new File([blob], file.name.replace(/\.[^.]+$/, '') + '.xlsx', { type: blob.type });
        note = ' ' + T('sChain') + (M.warn ? ' ' + T(M.warn) : '');
      } else {
        say(T('sConv'));
        sheets = await readBook(file);
        if (!sheets.length) throw new Error(T('eNoData'));
        blob = await M.run(sheets);
        if (cut) note = ' ' + T('sCut', { n: MAXROWS });
      }
      preview(sheets[0]); dl.disabled = false;
      say(T('sDone', { n: sheets.length }) + note);
    } catch (e) {
      say(e && e.message ? e.message : T('eFail'), true);
    }
    go.disabled = false;
  });

  dl.addEventListener('click', function () {
    if (!blob) return;
    var a = document.createElement('a'), u = URL.createObjectURL(blob);
    a.href = u; a.download = file.name.replace(/\.[^.]+$/, '') + '.' + M.ext2;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
  });

  document.addEventListener('kblang', function () {
    renderTexts();
    if (M && !file) { say(T(M.hk)); }
  });

  function fromHash() {
    var h = location.hash.slice(1);
    setMode(MODES[h] ? h : 'pdf-to-excel');
  }
  window.addEventListener('hashchange', function () {
    var h = location.hash.slice(1);
    if (MODES[h] && MODES[h] !== M) { setMode(h); }
  });
  fromHash();
})();