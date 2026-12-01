(function () {
  'use strict';
  var MAX = 15 * 1024 * 1024, MAXROWS = 2000, IMGROWS = 300;
  var tool = document.body.getAttribute('data-kb-tool');
  var input = document.getElementById('kbFile');
  var drop = document.getElementById('kbDrop');
  var go = document.getElementById('kbGo');
  var dl = document.getElementById('kbDl');
  var st = document.getElementById('kbStatus');
  var pv = document.getElementById('kbPrev');
  var nm = document.getElementById('kbName');
  var file = null, blob = null, cut = false;

  function say(m, e) { st.textContent = m; st.className = 'kb-status' + (e ? ' err' : ''); }
  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  function pick(f) {
    if (!f) return;
    if (!/\.(xlsx|xls|xlsm|csv)$/i.test(f.name)) { say('Please choose an Excel (.xlsx, .xls) or CSV file.', true); return; }
    if (f.size > MAX) { say('File is larger than 15 MB.', true); return; }
    file = f; blob = null; dl.disabled = true; pv.textContent = '';
    nm.textContent = f.name; go.disabled = false; say('Ready to convert.');
  }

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
      doc.autoTable({
        head: [s.rows[0]], body: s.rows.slice(1), startY: 46, margin: { left: 40, right: 40 },
        styles: { fontSize: 8, cellPadding: 3 }, headStyles: { fillColor: [18, 27, 46] }
      });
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
    var doc = new D.Document({ sections: [{ properties: { page: { size: { orientation: D.PageOrientation.LANDSCAPE } } }, children: kids }] });
    return D.Packer.toBlob(doc);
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
      cv.toBlob(function (b) { b ? res(b) : rej(new Error('Image is too large to create.')); }, 'image/png');
    });
  }

  var RUN = { pdf: toPdf, docx: toDocx, pptx: toPptx, png: toPng };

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
    go.disabled = true; dl.disabled = true; say('Converting…');
    try {
      var sheets = await readBook(file);
      if (!sheets.length) throw new Error('This file has no data to convert.');
      blob = await RUN[tool](sheets); preview(sheets[0]); dl.disabled = false;
      say('Done.' + (cut ? ' Only the first ' + MAXROWS + ' rows of each sheet were converted.' : '') + ' Tap Download.');
    } catch (e) {
      say(e && e.message ? e.message : 'Conversion failed. Please try another file.', true);
    }
    go.disabled = false;
  });

  dl.addEventListener('click', function () {
    if (!blob) return;
    var a = document.createElement('a'), u = URL.createObjectURL(blob);
    a.href = u; a.download = file.name.replace(/\.[^.]+$/, '') + '.' + tool;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
  });
})();