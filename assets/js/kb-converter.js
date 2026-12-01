(function () {
  'use strict';
  var MAX = 25 * 1024 * 1024;
  var tool = document.body.getAttribute('data-kb-tool');
  var EXT = { pdf: /\.pdf$/i, docx: /\.docx$/i, pptx: /\.pptx$/i, image: /\.(jpe?g|png|webp|bmp|gif)$/i };
  var input = document.getElementById('kbFile');
  var drop = document.getElementById('kbDrop');
  var go = document.getElementById('kbGo');
  var dl = document.getElementById('kbDl');
  var st = document.getElementById('kbStatus');
  var pv = document.getElementById('kbPrev');
  var nm = document.getElementById('kbName');
  var file = null;
  var wb = null;

  function say(m, e) { st.textContent = m; st.className = 'kb-status' + (e ? ' err' : ''); }
  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function num(v) { return /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v) ? Number(v) : v; }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }

  function pick(f) {
    if (!f) return;
    if (!EXT[tool].test(f.name)) { say('Unsupported file type for this tool.', true); return; }
    if (f.size > MAX) { say('File is larger than 25 MB.', true); return; }
    file = f; wb = null; dl.disabled = true; pv.textContent = '';
    nm.textContent = f.name; go.disabled = false; say('Ready to convert.');
  }

  async function fromPdf(f) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    var pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise;
    var out = [];
    for (var p = 1; p <= pdf.numPages; p++) {
      say('Reading page ' + p + ' of ' + pdf.numPages + '…');
      var page = await pdf.getPage(p);
      var tc = await page.getTextContent();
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
          if (cur && it.x - cur.end <= Math.max(it.h * 0.6, 4)) {
            cur.t += (it.x - cur.end > 1 ? ' ' : '') + it.s; cur.end = it.x + it.w;
          } else { cur = { t: it.s, end: it.x + it.w }; cells.push(cur); }
        });
        return cells.map(function (c) { return clean(c.t); });
      });
      if (rows.length) out.push({ name: 'Page ' + p, rows: rows });
    }
    return out;
  }

  async function fromDocx(f) {
    say('Reading Word file…');
    var r = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() });
    var doc = new DOMParser().parseFromString(r.value, 'text/html');
    var out = [];
    each(doc.querySelectorAll('table'), function (t, i) {
      var rows = [];
      each(t.querySelectorAll('tr'), function (tr) {
        rows.push(Array.prototype.map.call(tr.children, function (c) { return clean(c.textContent); }));
      });
      if (rows.length) out.push({ name: 'Table ' + (i + 1), rows: rows });
    });
    if (!out.length) {
      var rows2 = [];
      each(doc.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li'), function (n) {
        var t = clean(n.textContent); if (t) rows2.push([t]);
      });
      if (rows2.length) out.push({ name: 'Text', rows: rows2 });
    }
    return out;
  }

  async function fromPptx(f) {
    var zip = await JSZip.loadAsync(await f.arrayBuffer());
    var names = Object.keys(zip.files).filter(function (n) { return /^ppt\/slides\/slide\d+\.xml$/.test(n); })
      .sort(function (a, b) { return parseInt(a.match(/(\d+)\.xml/)[1], 10) - parseInt(b.match(/(\d+)\.xml/)[1], 10); });
    if (!names.length) throw new Error('No slides found. Only .pptx files are supported.');
    var out = [];
    function ptext(p) {
      return clean(Array.prototype.map.call(p.getElementsByTagName('a:t'), function (t) { return t.textContent; }).join(''));
    }
    for (var i = 0; i < names.length; i++) {
      say('Reading slide ' + (i + 1) + ' of ' + names.length + '…');
      var d = new DOMParser().parseFromString(await zip.file(names[i]).async('string'), 'application/xml');
      var rows = [];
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
    say('Loading OCR engine (first use can take a moment)…');
    var res = await Tesseract.recognize(f, 'eng', {
      logger: function (m) { if (m.status === 'recognizing text') say('Recognizing text… ' + Math.round(m.progress * 100) + '%'); }
    });
    var rows = [];
    (res.data.lines || []).forEach(function (l) {
      var w = (l.words || []).slice().sort(function (a, b) { return a.bbox.x0 - b.bbox.x0; });
      if (!w.length) return;
      var h = Math.max(8, l.bbox.y1 - l.bbox.y0), cells = [], cur = null;
      w.forEach(function (x) {
        if (cur && x.bbox.x0 - cur.end <= h * 1.2) { cur.t += ' ' + x.text; cur.end = x.bbox.x1; }
        else { cur = { t: x.text, end: x.bbox.x1 }; cells.push(cur); }
      });
      rows.push(cells.map(function (c) { return clean(c.t); }));
    });
    if (!rows.length && res.data.text) {
      res.data.text.split('\n').forEach(function (t) { t = clean(t); if (t) rows.push([t]); });
    }
    return rows.length ? [{ name: 'Image text', rows: rows }] : [];
  }

  var RUN = { pdf: fromPdf, docx: fromDocx, pptx: fromPptx, image: fromImage };

  function build(sheets) {
    var w = XLSX.utils.book_new(), used = {};
    sheets.forEach(function (s) {
      var n = s.name.replace(/[\\\/?*\[\]:]/g, ' ').slice(0, 31) || 'Sheet', base = n, k = 2;
      while (used[n.toLowerCase()]) { n = base.slice(0, 27) + ' ' + k++; }
      used[n.toLowerCase()] = 1;
      var rows = s.rows.map(function (r) { return r.map(num); }), wid = [];
      rows.forEach(function (r) {
        r.forEach(function (c, i) { wid[i] = Math.min(60, Math.max(wid[i] || 8, String(c).length + 2)); });
      });
      var ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = wid.map(function (x) { return { wch: x }; });
      XLSX.utils.book_append_sheet(w, ws, n);
    });
    return w;
  }

  function preview(sheet) {
    pv.textContent = '';
    var t = document.createElement('table');
    sheet.rows.slice(0, 15).forEach(function (r) {
      var tr = document.createElement('tr');
      r.slice(0, 12).forEach(function (c) { var td = document.createElement('td'); td.textContent = c; tr.appendChild(td); });
      t.appendChild(tr);
    });
    pv.appendChild(t);
  }

  input.addEventListener('change', function () { pick(input.files[0]); });
  ['dragenter', 'dragover'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('on'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('on'); });
  });
  drop.addEventListener('drop', function (e) { pick(e.dataTransfer.files[0]); });

  go.addEventListener('click', async function () {
    if (!file) return;
    go.disabled = true; dl.disabled = true;
    try {
      var sheets = await RUN[tool](file);
      if (!sheets.length) throw new Error('No readable text or tables found in this file.');
      wb = build(sheets); preview(sheets[0]); dl.disabled = false;
      say('Done. ' + sheets.length + (sheets.length > 1 ? ' sheets' : ' sheet') + ' created. Tap Download.');
    } catch (e) {
      say(e && e.message ? e.message : 'Conversion failed. Please try another file.', true);
    }
    go.disabled = false;
  });

  dl.addEventListener('click', function () {
    if (wb) XLSX.writeFile(wb, file.name.replace(/\.[^.]+$/, '') + '.xlsx');
  });
})();