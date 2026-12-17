(function () {
  'use strict';
  var MAXPIX = 12000000;

  async function load(f) {
    var bmp;
    try { bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }); }
    catch (e) {
      try { bmp = await createImageBitmap(f); }
      catch (e2) { throw new Error(window.kbT ? window.kbT('eImgFmt') : 'This image format is not supported by your browser. Please use JPG or PNG.'); }
    }
    var s = Math.min(3000, Math.max(bmp.width, 1800)) / bmp.width;
    if (bmp.width * bmp.height * s * s > MAXPIX) { s = Math.sqrt(MAXPIX / (bmp.width * bmp.height)); }
    var cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * s);
    cv.height = Math.round(bmp.height * s);
    var x = cv.getContext('2d', { willReadFrequently: true });
    x.drawImage(bmp, 0, 0, cv.width, cv.height);
    if (bmp.close) { bmp.close(); }
    return { cv: cv, x: x };
  }

  function binarize(cv, x) {
    var w = cv.width, h = cv.height, d = x.getImageData(0, 0, w, h).data;
    var g = new Uint8Array(w * h), i, r, c, sum;
    for (i = 0; i < g.length; i++) { g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; }
    var W = w + 1, ii = new Uint32Array(W * (h + 1));
    for (r = 0; r < h; r++) {
      sum = 0;
      for (c = 0; c < w; c++) { sum += g[r * w + c]; ii[(r + 1) * W + c + 1] = ii[r * W + c + 1] + sum; }
    }
    var R = Math.max(10, Math.round(w / 90)), out = new Uint8Array(w * h);
    for (r = 0; r < h; r++) {
      var y0 = Math.max(0, r - R), y1 = Math.min(h, r + R + 1);
      for (c = 0; c < w; c++) {
        var x0 = Math.max(0, c - R), x1 = Math.min(w, c + R + 1);
        var mean = (ii[y1 * W + x1] - ii[y0 * W + x1] - ii[y1 * W + x0] + ii[y0 * W + x0]) / ((y1 - y0) * (x1 - x0));
        out[r * w + c] = g[r * w + c] < mean - 15 ? 1 : 0;
      }
    }
    return out;
  }

  function stripLines(b, w, h) {
    var minH = Math.max(80, Math.round(w * 0.05)), minV = Math.max(80, Math.round(h * 0.03));
    var kill = new Uint8Array(w * h), r, c, s, k;
    for (r = 0; r < h; r++) {
      c = 0;
      while (c < w) {
        if (!b[r * w + c]) { c++; continue; }
        s = c;
        while (c < w && b[r * w + c]) { c++; }
        if (c - s >= minH) { for (k = s; k < c; k++) { kill[r * w + k] = 1; } }
      }
    }
    for (c = 0; c < w; c++) {
      r = 0;
      while (r < h) {
        if (!b[r * w + c]) { r++; continue; }
        s = r;
        while (r < h && b[r * w + c]) { r++; }
        if (r - s >= minV) { for (k = s; k < r; k++) { kill[k * w + c] = 1; } }
      }
    }
    for (r = 0; r < h; r++) {
      for (c = 0; c < w; c++) {
        if (kill[r * w + c]) {
          b[r * w + c] = 0;
          if (r > 0) { b[(r - 1) * w + c] = 0; }
          if (r < h - 1) { b[(r + 1) * w + c] = 0; }
          if (c > 0) { b[r * w + c - 1] = 0; }
          if (c < w - 1) { b[r * w + c + 1] = 0; }
        }
      }
    }
  }

  function paint(b, cv, x) {
    var w = cv.width, h = cv.height, img = x.createImageData(w, h), d = img.data, i, v;
    for (i = 0; i < b.length; i++) {
      v = b[i] ? 0 : 255;
      d[i * 4] = v; d[i * 4 + 1] = v; d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
  }

  function tr(k, d, v) {
    var s = window.kbT ? window.kbT(k, v) : d;
    return (!window.kbT && v) ? s.replace('{n}', v.n) : s;
  }

  function clean(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }

  window.kbOcr = async function (f, say) {
    say(tr('sPrepImg', 'Preparing image…'));
    var p = await load(f), b = binarize(p.cv, p.x);
    stripLines(b, p.cv.width, p.cv.height);
    paint(b, p.cv, p.x);
    say(tr('sOcrLoad', 'Loading OCR engine (first use can take a moment)…'));
    var worker = await Tesseract.createWorker('eng', 1, {
      logger: function (m) { if (m.status === 'recognizing text') { say(tr('sOcrRec', 'Recognizing text… {n}%', { n: Math.round(m.progress * 100) })); } }
    });
    var res;
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
      res = await worker.recognize(p.cv);
    } finally {
      await worker.terminate();
    }
    var rows = [];
    (res.data.lines || []).forEach(function (l) {
      var w = (l.words || []).filter(function (x) { return x.confidence >= 45 && /[A-Za-z0-9]/.test(x.text); })
        .sort(function (a, b2) { return a.bbox.x0 - b2.bbox.x0; });
      if (!w.length) { return; }
      var h = Math.max(8, l.bbox.y1 - l.bbox.y0), cells = [], cur = null;
      w.forEach(function (x) {
        if (cur && x.bbox.x0 - cur.end <= h * 1.2) { cur.t += ' ' + x.text; cur.end = x.bbox.x1; }
        else { cur = { t: x.text, end: x.bbox.x1 }; cells.push(cur); }
      });
      var texts = cells.map(function (c) { return clean(c.t); });
      if (texts.join('').replace(/[^A-Za-z0-9]/g, '').length >= 3) { rows.push(texts); }
    });
    return rows;
  };
})();