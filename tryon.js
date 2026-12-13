(() => {
  'use strict';

  const GARMENTS = [
    { id: 'white-stripe', name: 'أبيض بخط كحلي', file: 'https://nw-try-3fc863a9.surge.sh/assets/garments/white-stripe.png' },
    { id: 'black', name: 'أسود', file: 'https://nw-try-3fc863a9.surge.sh/assets/garments/black.png' },
    { id: 'olive', name: 'زيتي', file: 'https://nw-try-3fc863a9.surge.sh/assets/garments/olive.png' },
    { id: 'red', name: 'أحمر', file: 'https://nw-try-3fc863a9.surge.sh/assets/garments/red.png' },
    { id: 'hoodie', name: 'هودي', file: 'https://nw-try-3fc863a9.surge.sh/assets/garments/hoodie.png' },
    { id: 'denim-jacket', name: 'جاكت جينز', file: 'https://nw-try-3fc863a9.surge.sh/assets/garments/denim-jacket-white.png', cat: 'tops', cut: 0.10 },
    { id: 'red-dress', name: 'فستان أحمر', file: 'https://nw-try-3fc863a9.surge.sh/assets/garments/red-dress-white.png', cat: 'one-pieces', cut: 0.05 },
  ];

  // warm the strip so the first render never waits on a cutout download
  GARMENTS.forEach((g) => { const im = new Image(); im.decoding = 'async'; im.src = g.file; });

  // Each space: host, endpoint, and how to build the payload from [personBlob, garmentBlob]
  const PUBLIC_SPACES = [
    {
      // proved reliable tonight, clean edges with a flattened garment
      host: 'https://wearo-io-virtual-try-on.hf.space',
      ep: 'try_on',
      build: (p, g) => [p, g],
      label: 'wearo',
    },
    {
      // official FASHN VTON v1.5 demo: best quality when its queue is short
      host: 'https://fashn-ai-fashn-vton-1-5.hf.space',
      ep: 'try_on',
      build: (p, g) => [p, g, (selected.cat || 'tops'), PTYPE, STEPS, GUID, 42, true],
      label: 'fashn',
    },
    {
      host: 'https://miragic-ai-miragic-virtual-try-on.hf.space',
      ep: 'virtual_tryon',
      build: (p, g) => [p, g, 'Top'],
      label: 'miragic',
    },
  ];
  // quality knobs for our own server; overridable from the URL while tuning
  const Q = new URLSearchParams(location.search);
  const STEPS = Math.min(40, Math.max(10, parseInt(Q.get('steps') || '30', 10) || 30));
  const GUID = Math.min(3, Math.max(1, parseFloat(Q.get('guid') || '1.5') || 1.5));
  const PTYPE = (Q.get('pt') === 'model') ? 'model' : 'flat-lay';
  let SPACES = PUBLIC_SPACES.slice();

  let serverUrlCache = { url: '', at: 0 };
  async function resolveServerUrl() {
    const now = Date.now();
    if (serverUrlCache.url && now - serverUrlCache.at < 60000) return serverUrlCache.url;
    let url = '';
    try {
      const r = await fetch('https://ntfy.sh/nw-try-9f3a2c7b41/json?poll=1&since=all', { cache: 'no-store' });
      if (r.ok) {
        const txt = await r.text();
        const m = txt.match(/https:\/\/[-a-z0-9]+\.trycloudflare\.com/g);
        if (m && m.length) url = m[m.length - 1];
      }
    } catch (e) { url = ''; }
    if (!url) {
      try {
        const r = await fetch('./server.json?ts=' + Date.now(), { cache: 'no-store' });
        if (r.ok) url = (await r.json()).url || '';
      } catch (e) { url = ''; }
    }
    serverUrlCache = { url: url, at: now };
    return url;
  }

  async function loadSpaces() {
    const url = await resolveServerUrl();
    const ours = url ? [{
      host: url.replace(/\/+$/, ''),
      ep: 'try_on',
      build: (p, g) => [p, g, (selected.cat || 'tops'), STEPS, GUID, PTYPE],
      label: 'nilewear',
    }] : [];
    SPACES = ours.concat(PUBLIC_SPACES);
  }

  let healthTimer = null;
  let serverUp = null;          // null = unknown, true/false once checked
  let serverWaking = false;     // the tunnel answers but the app is still starting
  let serverModern = false;     // our server accepts the quality knobs

  async function pingServer(url, ms) {
    const ctrl = new AbortController();
    const kill = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url.replace(/\/+$/, '') + '/gradio_api/info', { signal: ctrl.signal, cache: 'no-store' });
      if (r.ok) {
        try {
          const info = await r.json();
          const ep = info && info.named_endpoints && info.named_endpoints['/try_on'];
          const names = (ep && ep.parameters ? ep.parameters : []).map((x) => x.parameter_name || '');
          serverModern = names.indexOf('garment_photo_type') >= 0;
        } catch (e) { /* keep the last answer */ }
      }
      return r.status;
    } catch (e) {
      return 0;
    } finally {
      clearTimeout(kill);
    }
  }

  // a phone on mobile data can take a while: give it 20 s, and one second chance
  async function checkHealth(quiet) {
    try { fallbackOk = localStorage.getItem(FALLBACK_KEY) === 'yes'; } catch (e) { /* ignore */ }
    let url = await resolveServerUrl();
    let st = url ? await pingServer(url, 20000) : 0;
    if (st === 200) { serverUp = true; paintHealth(); return true; }
    serverUrlCache.at = 0;            // the address may have changed; re-read the notice board
    url = await resolveServerUrl();
    st = url ? await pingServer(url, 20000) : 0;
    if (st === 200) { serverUp = true; paintHealth(); return true; }
    serverUp = false;
    // 502/503/504 = the tunnel is there but our server is still booting
    serverWaking = (st === 502 || st === 503 || st === 504);
    paintHealth();
    return false;
  }

  function paintHealth() {
    const el = document.getElementById('health');
    if (!el) return;
    if (serverUp === null) { el.textContent = 'بنجهز الخدمة…'; el.dataset.state = 'unknown'; return; }
    if (serverUp) {
      el.textContent = 'الخدمة جاهزة. اضغط الزرار.';
      el.dataset.state = 'ok';
    } else if (serverWaking) {
      el.textContent = 'الخدمة بتقوم دلوقتي، استنى دقيقة وجرب تاني.';
      el.dataset.state = 'waking';
    } else if (fallbackOk) {
      el.textContent = 'خادمنا واقف دلوقتي، هنستخدم خدمة تانية تلقائيًا لو ضغطت، واسمها هيتكتب تحت الصورة.';
      el.dataset.state = 'backup';
    } else {
      el.textContent = 'خادمنا واقف دلوقتي. لو ضغطت الزرار هنطلب إذنك الأول نبعت الصورة لخدمة تانية، وهنقولك مين.';
      el.dataset.state = 'down';
    }
  }

  const $ = (s) => document.querySelector(s);
  const cam = $('#cam'), shot = $('#shot'), strip = $('#strip'), statusEl = $('#status');
  const go = $('#go'), flip = $('#flip'), result = $('#result'), resultImg = $('#resultImg');
  const hint = $('#hint');

  let stream = null, facing = 'user', selected = GARMENTS[0], busy = false, lastBlob = null, uploadedBlob = null, uploadedP = null;

  const workEl = document.getElementById('work'), workTxt = document.getElementById('wtxt');
  function say(t) {
    const msg = t || '';
    // the waiting overlay carries the live counter; the status line stays free for real messages
    const working = /بيتم التركيب|بنحاول|بنجهز/.test(msg);
    if (workEl) workEl.dataset.on = working ? '1' : '0';
    if (workTxt && working) workTxt.textContent = msg;
    statusEl.textContent = working ? '' : msg;
  }

  GARMENTS.forEach((g, i) => {
    const b = document.createElement('button');
    b.className = 'garment';
    b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
    b.innerHTML = '<img alt="' + g.name + '" src="' + g.file + '"><span class="gname">' + g.name + '</span>';
    b.onclick = () => {
      selected = g;
      [...strip.children].forEach((c) => c.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true');
    };
    strip.appendChild(b);
  });

  function hideDemo() {
    const d = document.getElementById('demo'), t = document.getElementById('demoTag');
    if (d) d.style.display = 'none';
    if (t) t.style.display = 'none';
  }

  async function startCamera() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 1280 } },
        audio: false,
      });
      cam.srcObject = stream;
      hideDemo();
      await cam.play().catch(() => {});
      hint.style.display = '';
    } catch (e) {
      say('مش قادر أفتح الكاميرا. لازم تسمح للمتصفح بالكاميرا.');
    }
  }
  startCamera();
  checkHealth(false);
  healthTimer = setInterval(() => checkHealth(true), 60000);

  flip.onclick = () => { facing = facing === 'user' ? 'environment' : 'user'; startCamera(); };

  // the model wants a single person, 2:3 portrait, cropped tight; so crop to 2:3 around the centre
  function cropTo23(srcW, srcH) {
    const target = 2 / 3;
    let w = srcW, h = Math.round(srcW / target);
    if (h > srcH) { h = srcH; w = Math.round(srcH * target); }
    return { sx: Math.round((srcW - w) / 2), sy: Math.round((srcH - h) / 2), w, h };
  }

  function grabFrame() {
    const vw = cam.videoWidth || 720, vh = cam.videoHeight || 960;
    const box = cropTo23(vw, vh);
    const max = 720;
    const s = Math.min(1, max / Math.max(box.w, box.h));
    const c = document.createElement('canvas');
    c.width = Math.round(box.w * s); c.height = Math.round(box.h * s);
    const ctx = c.getContext('2d');
    if (facing === 'user') { ctx.translate(c.width, 0); ctx.scale(-1, 1); }  // un-mirror so the person is as they are
    ctx.drawImage(cam, box.sx, box.sy, box.w, box.h, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
  }

  async function upload(host, blob, name) {
    const fd = new FormData();
    fd.append('files', blob, name);
    const r = await fetch(host + '/gradio_api/upload?upload_id=' + Math.random().toString(36).slice(2), {
      method: 'POST', body: fd,
    });
    if (!r.ok) throw new Error('upload ' + r.status);
    const j = await r.json();
    return j[0];
  }

  function parseSSE(text) {
    const out = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const raw = t.slice(5).trim();
      if (!raw || raw === 'null') continue;
      try { out.push(JSON.parse(raw)); } catch (e) { /* ignore */ }
    }
    return out.length ? out[out.length - 1] : null;
  }

  async function runSpace(sp, personBlob, garmentBlob, legacy) {
    const pPath = await upload(sp.host, personBlob, 'person.jpg');
    const gPath = await upload(sp.host, garmentBlob, 'garment.png');
    const fd = (p) => ({ path: p, meta: { _type: 'gradio.FileData' } });
    // legacy = the 3-argument version of our own server, kept so a stale server still works
    const data = legacy ? [fd(pPath), fd(gPath), (selected.cat || 'tops')] : sp.build(fd(pPath), fd(gPath));
    const r = await fetch(sp.host + '/gradio_api/call/' + sp.ep, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data }),
    });
    if (!r.ok) throw new Error('call ' + r.status);
    const { event_id } = await r.json();
    const ctrl = new AbortController();
    const kill = setTimeout(() => ctrl.abort(), 120000);   // a queued provider must not hang the page
    let text = '';
    try {
      const streamRes = await fetch(sp.host + '/gradio_api/call/' + sp.ep + '/' + event_id, { signal: ctrl.signal });
      text = await streamRes.text();
    } finally {
      clearTimeout(kill);
    }
    const last = parseSSE(text);
    if (!last || !Array.isArray(last) || !last[0]) throw new Error('no result');
    const item = Array.isArray(last) ? last[0] : last;
    const url = item && item.url ? item.url : null;
    if (!url) throw new Error('no url');
    return url.startsWith('http') ? url : sp.host + '/gradio_api/file=' + url;
  }

  // The garment PNGs have transparent backgrounds and their own collar band.
  // Flatten onto white, trim the empty margin, then cut the top band off so the model
  // places fabric and keeps the person's own neckline instead of pasting a collar on.
  function prepareGarment(blob) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const w = img.width, h = img.height;
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0);

        // bounding box of non-white pixels
        let top = 0, bottom = h - 1, left = 0, right = w - 1;
        try {
          const d = ctx.getImageData(0, 0, w, h).data;
          const isInk = (x, y) => {
            const i = (y * w + x) * 4;
            return d[i] < 246 || d[i + 1] < 246 || d[i + 2] < 246;
          };
          let found = false;
          for (let y = 0; y < h && !found; y++) for (let x = 0; x < w; x += 2) if (isInk(x, y)) { top = y; found = true; break; }
          found = false;
          for (let y = h - 1; y >= 0 && !found; y--) for (let x = 0; x < w; x += 2) if (isInk(x, y)) { bottom = y; found = true; break; }
          found = false;
          for (let x = 0; x < w && !found; x++) for (let y = 0; y < h; y += 2) if (isInk(x, y)) { left = x; found = true; break; }
          found = false;
          for (let x = w - 1; x >= 0 && !found; x--) for (let y = 0; y < h; y += 2) if (isInk(x, y)) { right = x; found = true; break; }
        } catch (e) { /* unreadable: use the whole image */ }

        const bh = bottom - top;
        const cut = Math.round(bh * (selected.cut || 0.15));   // drop the garment's own collar band
        const sx = left, sy = top + cut, sw = right - left + 1, sh = bh - cut;
        const out = document.createElement('canvas');
        out.width = sw; out.height = sh;
        const octx = out.getContext('2d');
        octx.fillStyle = '#ffffff';
        octx.fillRect(0, 0, sw, sh);
        octx.drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
        out.toBlob((b) => resolve(b || blob), 'image/png');
      };
      img.onerror = () => resolve(blob);
      img.src = URL.createObjectURL(blob);
    });
  }

  // a yes/no box; resolves true only when the person taps the affirmative
  function ask(text, yesLabel) {
    return new Promise((resolve) => {
      const box = document.getElementById('ask');
      document.getElementById('askText').textContent = text;
      const yes = document.getElementById('askYes');
      const no = document.getElementById('askNo');
      yes.textContent = yesLabel;
      box.style.display = 'flex';
      const done = (v) => { box.style.display = 'none'; yes.onclick = null; no.onclick = null; resolve(v); };
      yes.onclick = () => done(true);
      no.onclick = () => done(false);
    });
  }

  const CONSENT_KEY = 'nw-consent-v1';
  const FALLBACK_KEY = 'nw-fallback-v1';
  let fallbackOk = false;
  try { fallbackOk = localStorage.getItem(FALLBACK_KEY) === 'yes'; } catch (e) { /* private mode */ }
  async function ensureFallbackConsent() {
    if (fallbackOk) return true;
    const ok = await ask('لو خادمنا مش شغال، أوافق إننا نجرب خدمة تانية تلقائيًا؟ بنقولك اسم الخدمة تحت الصورة.', 'موافق، جرب لوحدك');
    if (ok) { fallbackOk = true; try { localStorage.setItem(FALLBACK_KEY, 'yes'); } catch (e) { /* ignore */ } }
    return ok;
  }
  const NAMES = { nilewear: 'خادم NILE WEAR', fashn: 'FASHN', wearo: 'wearo', miragic: 'Miragic' };

  // the cutout is identical for every render of the same garment, so pay for it once
  const garmentCache = new Map();
  async function preparedGarment(g) {
    if (garmentCache.has(g.id)) return garmentCache.get(g.id);
    const raw = await (await fetch(g.file)).blob();
    const out = await prepareGarment(raw);
    garmentCache.set(g.id, out);
    return out;
  }

  async function ensureConsent() {
    try { if (localStorage.getItem(CONSENT_KEY) === 'yes') return true; } catch (e) { /* private mode */ }
    const ok = await ask('صورتك هتتبعت لخدمة تركيب خارجية (FASHN) عشان تطلع صورة التيشيرت عليك. مش بنخزنها عندنا، بس الخدمة الخارجية بتشوفها. موافق؟', 'موافق، جرب');
    if (ok) { try { localStorage.setItem(CONSENT_KEY, 'yes'); } catch (e) { /* ignore */ } }
    return ok;
  }

  async function tryOn() {
    if (busy) return;
    await loadSpaces();
    if (!(await ensureConsent())) return;
    busy = true; go.disabled = true;
    const failEl0 = document.getElementById('fail');
    if (failEl0) failEl0.dataset.on = '0';
    const t0 = Date.now();
    let timer = setInterval(() => say('بيتم التركيب… ' + Math.round((Date.now() - t0) / 1000) + ' ثانية'), 500);
    say('بيتم التركيب…');
    try {
      // the chosen photo wins even if its blob is still being encoded
      let personBlob = uploadedBlob || (uploadedP ? await uploadedP : null);
      if (!personBlob) {
        if (!stream || !cam.videoWidth) {
          // no photo yet: open the gallery straight away instead of telling him off
          say('اختار صورة من معرضك وهنلبسك التيشيرت.');
          try { document.getElementById('file').click(); } catch (e) { /* ignore */ }
          return;
        }
        const cd = document.getElementById('count');
        cd.style.display = 'flex';
        for (const n of ['3', '2', '1']) { cd.textContent = n; await new Promise((r) => setTimeout(r, 700)); }
        cd.style.display = 'none';
        personBlob = await grabFrame();
      }
      if (!personBlob) { say('مقدرتش آخد صورة. جرب تاني.'); return; }
      lastBlob = personBlob;
      const garmentBlob = await preparedGarment(selected);
      let url = null, used = null, lastErr = null;
      for (let i = 0; i < SPACES.length; i++) {
        const sp = SPACES[i];
        const tries = sp.label === 'nilewear' ? 2 : 1;   // a cold start is not a dead server
        for (let t = 0; t < tries && !url; t++) {
          if (t > 0) { say('بنحاول تاني…'); await new Promise((r) => setTimeout(r, 4000)); }
          try {
            url = await runSpace(sp, personBlob, garmentBlob, sp.label === 'nilewear' && t > 0);
            if (url) { used = sp; break; }
          } catch (e) {
            lastErr = e;
          }
        }
        if (url) break;
        // never send someone's photo to a second service without asking
        if (i < SPACES.length - 1) {
          const next = SPACES[i + 1];
          clearInterval(timer);
          say('');
          let ok = fallbackOk;
          if (!ok) {
            ok = await ask('خدمة ' + NAMES[sp.label] + ' مش ردّت. تحب نجرب خدمة تانية (' + NAMES[next.label] + ')؟ صورك هتتبعتلها.', 'جرب ' + NAMES[next.label]);
          } else {
            say('خادمنا مش شغال، بنجرب خدمة تانية…');
          }
          if (!ok) break;
          say('بيتم التركيب…');
          timer = setInterval(() => say('بيتم التركيب… ' + Math.round((Date.now() - t0) / 1000) + ' ثانية'), 500);
        }
      }
      if (!url) throw lastErr || new Error('failed');
      resultImg.src = url;
      document.getElementById('madeby').textContent = 'الصورة دي اتعملت بخدمة ' + NAMES[used.label] + '.';
      result.style.display = 'flex';
      say('');
    } catch (e) {
      const names = SPACES.map((x) => NAMES[x.label]).join('، ');
      const failEl = document.getElementById('fail');
      const failTxt = document.getElementById('failTxt');
      if (failTxt) failTxt.textContent = 'مفيش خدمة ردّت دلوقتي (' + names + '). صورتك لسه عندك، جرّب تاني من غير ما تصور من جديد.';
      if (failEl) failEl.dataset.on = '1';
      say('');
      checkHealth(true);
      console.error(e);
    } finally {
      clearInterval(timer);
      busy = false; go.disabled = false;
    }
  }

  const pick = $('#pick'), fileInput = $('#file');
  pick.onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const box = cropTo23(img.width, img.height);
      const max = 720, s2 = Math.min(1, max / Math.max(box.w, box.h));
      const c = document.createElement('canvas');
      c.width = Math.round(box.w * s2); c.height = Math.round(box.h * s2);
      c.getContext('2d').drawImage(img, box.sx, box.sy, box.w, box.h, 0, 0, c.width, c.height);
      shot.src = c.toDataURL('image/jpeg', 0.92);
      hideDemo();
      shot.style.display = 'block';
      hint.textContent = 'الصورة اتظبطت. اضغط الزرار عشان تشوف التيشيرت عليها.';
      uploadedBlob = null;
      uploadedP = new Promise((res) => {
        c.toBlob((b) => { uploadedBlob = b; res(b); }, 'image/jpeg', 0.92);
      });
    };
    img.src = URL.createObjectURL(f);
  };

  go.onclick = tryOn;
  const failAgain = document.getElementById('failAgain');
  if (failAgain) failAgain.onclick = () => {
    const f = document.getElementById('fail'); if (f) f.dataset.on = '0';
    tryOn();
  };
  $('#again').onclick = () => { result.style.display = 'none'; resultImg.src = ''; };
  $('#save').onclick = async () => {
    const src = resultImg.src;
    try {
      const b = await (await fetch(src)).blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = 'nilewear-tryon.jpg';
      a.click();
    } catch (e) { window.open(src, '_blank'); }
  };
})();
