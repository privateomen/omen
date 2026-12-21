// Christmas on omenagent.com (src/xmas.ts adds this file): the countdown, the snow, and the sealed gift.
(() => {
  const root = document.documentElement;
  const night = root.classList.contains('xm-night');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (s) => document.querySelector(s);

  // ---- The countdown, on the server's clock ----
  const clock = $('.xm-clock');
  if (clock) {
    const skew = Number(root.dataset.xmNow) * 1000 - Date.now();
    const out = clock.querySelector('b');
    const tick = () => {
      const s = Math.max(0, Math.floor(Number(clock.dataset.until) - (Date.now() + skew) / 1000));
      if (!s) { clock.textContent = night ? 'Wall Street is open again.' : 'Wall Street is closed. Reload the page.'; clearInterval(timer); return; }
      const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
      out.textContent = [d && `${d} ${d === 1 ? 'day' : 'days'}`, (d || h) && `${h} h`, `${m} min`].filter(Boolean).join(' ');
    };
    const timer = setInterval(tick, 15_000);
    tick();
  }

  // ---- The ornaments: snow lying on the letters and buttons, and the red hat ----
  const seeded = (n) => () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
  const overlay = (host, l, t, w, h) => {
    const c = document.createElement('canvas'), dpr = Math.min(devicePixelRatio || 1, 2);
    c.className = 'xm-orn';
    c.setAttribute('aria-hidden', 'true');
    c.width = Math.ceil(w * dpr); c.height = Math.ceil(h * dpr);
    c.style.cssText = `left:${l}px;top:${t}px;width:${w}px;height:${h}px`;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    host.append(c);
    return g;
  };

  /** One lump of snow on an edge. tops: [x, y] of what it lies on, left to right, 1 px apart. */
  const lump = (g, tops, deep, rnd) => {
    const n = tops.length;
    if (n < 4) return;
    const p1 = rnd() * 6, p2 = rnd() * 6, p3 = rnd() * 6;
    const round = Math.min(n / 2, deep * 1.1);
    const up = [], down = [];
    for (let i = 0; i < n; i++) {
      const [x, y] = tops[i];
      const a = tops[Math.max(0, i - 4)], b = tops[Math.min(n - 1, i + 4)];
      const slope = (b[1] - a[1]) / Math.max(1, b[0] - a[0]);
      const e = Math.min(1, Math.min(i, n - 1 - i) / round), end = Math.sqrt(1 - (1 - e) ** 2);
      const bumps = .8 + .16 * Math.sin(x / deep * 1.15 + p1) + .12 * Math.sin(x / deep * 2.7 + p2);
      up.push([x, y - deep * end * bumps / (1 + slope * slope * .9)]);
      // The lower edge sags into drips of different lengths.
      const drip = Math.max(0, Math.sin(x / deep * 1.9 + p3)) ** 3 * .62 + Math.max(0, Math.sin(x / deep * .83 + p1)) ** 5 * .5;
      down.push([x, y + deep * end * (.16 + drip)]);
    }
    const shape = new Path2D();
    up.forEach(([x, y], i) => shape[i ? 'lineTo' : 'moveTo'](x, y));
    down.reverse().forEach(([x, y]) => shape.lineTo(x, y));
    shape.closePath();
    const hi = Math.min(...up.map((p) => p[1])), lo = Math.max(...down.map((p) => p[1]));
    g.save();
    g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = deep * .3 * 2; g.shadowOffsetY = deep * .24;
    g.fillStyle = '#fff'; g.fill(shape);
    g.restore();
    g.save();
    g.clip(shape);
    const shade = g.createLinearGradient(0, hi, 0, lo);
    shade.addColorStop(0, '#ffffff'); shade.addColorStop(.5, '#f6f7f7'); shade.addColorStop(1, '#bcc7ce');
    g.fillStyle = shade; g.fillRect(tops[0][0] - 2, hi - 2, n + 4, lo - hi + 4);
    // Grain, thicker towards the underside, where snow goes blue.
    for (let i = 0; i < n * deep * .22; i++) {
      const k = Math.floor(rnd() * n), d = Math.sqrt(rnd());
      const y = up[k][1] + (down[n - 1 - k][1] - up[k][1]) * d;
      g.globalAlpha = .12 + d * .3;
      g.fillStyle = rnd() < .45 ? '#fff' : '#93a3ad';
      g.beginPath(); g.arc(up[k][0], y, .4 + rnd() * .6, 0, 7); g.fill();
    }
    g.restore();
    g.strokeStyle = night ? 'rgba(160,175,184,.5)' : 'rgba(96,104,108,.6)';
    g.lineWidth = .8; g.stroke(shape);
  };

  /** A red hat with a fur brim: its brim is centred on 0,0 and w wide, the tip falls to the right. */
  const hat = (g, w, rnd) => {
    const big = w > 40;
    g.save(); g.scale(w, w);
    const felt = new Path2D('M-.43 0C-.43-.34-.27-.72.06-.8C.36-.86.62-.66.71-.34C.6-.45.5-.49.41-.46C.45-.3.46-.14.43 0Z');
    const red = g.createLinearGradient(-.4, -.6, .5, .05);
    red.addColorStop(0, '#d5352a'); red.addColorStop(.45, '#b3211a'); red.addColorStop(1, '#6d0f0c');
    g.save();
    if (big) { g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = w * .06; g.shadowOffsetY = w * .03; }
    g.fillStyle = red; g.fill(felt);
    g.restore();
    if (big) {
      g.save(); g.clip(felt);
      // Folds where the felt bends over.
      for (const [d, c, lw] of [['M.41-.46C.3-.5.14-.46.02-.34', 'rgba(60,4,4,.55)', .05], ['M.5-.5C.38-.62.2-.62.06-.54', 'rgba(60,4,4,.35)', .05], ['M-.3-.1C-.26-.34-.12-.56.06-.68', 'rgba(255,140,120,.3)', .07], ['M.22 0C.24-.16.2-.28.12-.38', 'rgba(60,4,4,.35)', .06], ['M-.08 0C-.1-.14-.08-.26-.02-.36', 'rgba(60,4,4,.22)', .05]]) {
        g.filter = `blur(${w * .016}px)`;
        g.strokeStyle = c; g.lineWidth = lw; g.lineCap = 'round'; g.stroke(new Path2D(d));
      }
      g.filter = 'none';
      for (let i = 0; i < w * 14; i++) {
        g.globalAlpha = .05 + rnd() * .12;
        g.fillStyle = rnd() < .5 ? '#ff9a88' : '#3d0505';
        g.beginPath(); g.arc(rnd() * 1.2 - .45, -rnd() * .85, .7 / w, 0, 7); g.fill();
      }
      g.restore();
    }
    // Fur: short hairs out of a soft core, lit from above.
    const fur = (at, r, count) => {
      g.save();
      if (big) { g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = w * .05; g.shadowOffsetY = w * .02; }
      g.fillStyle = '#dcd9d2'; g.beginPath();
      for (let t = 0; t <= 1.001; t += .05) { const [x, y] = at(t); g.moveTo(x + r * .86, y); g.arc(x, y, r * .86, 0, 7); }
      g.fill(); g.restore();
      g.lineCap = 'round';
      for (let i = 0; i < count; i++) {
        const [x, y] = at(rnd()), a = rnd() * 6.283, d = Math.sqrt(rnd()) * r, len = r * (.18 + rnd() * .3);
        const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d, lit = -Math.sin(a) * (d / r);
        const v = Math.round(222 + lit * 34 + (rnd() - .5) * 30), q = Math.min(255, v);
        g.strokeStyle = `rgb(${q},${Math.min(255, q + 1)},${Math.min(255, q + 2)})`;
        g.lineWidth = big ? 1.1 / w : .9 / w;
        g.beginPath(); g.moveTo(px, py);
        g.quadraticCurveTo(px + Math.cos(a) * len * .6, py + Math.sin(a) * len * .6, px + Math.cos(a + .5) * len, py + Math.sin(a + .5) * len); g.stroke();
      }
    };
    const hairs = big ? w * 16 : w * 5;
    fur((t) => [-.43 + t * .86, .015 + Math.sin(t * Math.PI) * .045], .105, hairs);
    fur(() => [.71, -.27], .125, hairs * .4);
    g.restore();
  };

  const dressWord = (h1) => {
    h1.querySelector('.xm-orn')?.remove();
    const text = h1.firstChild, cs = getComputedStyle(h1), fs = parseFloat(cs.fontSize), host = h1.getBoundingClientRect();
    const pad = fs * .5, rnd = seeded(2412);
    // The same letters on a spare canvas, to find the top edge of the ink.
    const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    // Never wider than the screen: a phone would zoom out to show it.
    const w = Math.floor(Math.min(host.width + pad * 2, document.documentElement.clientWidth - host.left + pad)), h = Math.ceil(host.height + pad * 2);
    ink.canvas.width = w; ink.canvas.height = h;
    ink.font = `${fs}px ${cs.fontFamily}`;
    const range = document.createRange(), boxes = [];
    for (let i = 0; i < text.length; i++) {
      range.setStart(text, i); range.setEnd(text, i + 1);
      const r = range.getBoundingClientRect();
      boxes.push(r);
      ink.fillText(text.data[i], r.left - host.left + pad, r.top - host.top + pad + ink.measureText('O').fontBoundingBoxAscent);
    }
    const px = ink.getImageData(0, 0, w, h).data, g = overlay(h1, -pad, -pad, w, h);
    const top = (x) => { for (let y = 0; y < h; y++) if (px[(y * w + x) * 4 + 3] > 110) return y; return -1; };
    const runs = [];
    let run = [];
    for (let x = 0; x < w; x++) {
      const y = top(x), last = run[run.length - 1];
      if (y < 0 || (last && Math.abs(y - last[1]) > fs * .022)) { if (run.length > fs * .05) runs.push(run); run = []; }
      if (y >= 0) run.push([x, y]);
    }
    if (run.length > fs * .05) runs.push(run);
    const deep = fs * .085, floor = Math.max(...runs.flat().map((p) => p[1]));
    for (const r of runs) {
      // Snow slides off what is too steep: keep the flatter middle of a round letter.
      const peak = Math.min(...r.map((p) => p[1])), lie = r.filter((p) => p[1] < peak + fs * .075);
      // Feet of letters sit under the rest of them: nothing falls there.
      if (lie.length < fs * .05 || peak > floor - fs * .2) continue;
      const [a, z] = [lie[0], lie[lie.length - 1]], over = Math.round(deep * .2);
      lump(g, [...Array.from({ length: over }, (_, i) => [a[0] - over + i, a[1]]), ...lie, ...Array.from({ length: over }, (_, i) => [z[0] + 1 + i, z[1]])], deep, rnd);
    }
    const n = boxes[boxes.length - 1], nTop = Math.min(...Array.from({ length: Math.floor(n.width * .8) }, (_, i) => top(Math.round(n.left - host.left + pad + n.width * .1) + i)).filter((y) => y > 0));
    g.save();
    g.translate(n.left - host.left + pad + n.width * .56, nTop + fs * .005);
    g.rotate(.2);
    hat(g, fs * .46, rnd);
    g.restore();
  };

  const mark = $('.nav .mark');
  if (mark && root.dataset.xmNow) { // in season only: an old gift still loads this file
    const g = overlay(mark, -12, -19, 40, 30);
    g.translate(15, 19); g.rotate(-.16);
    hat(g, 17, seeded(7));
  }

  const word = $('.hero h1');
  if (word) {
    const dress = () => {
      dressWord(word);
      document.querySelectorAll('.hero-cta .btn').forEach((btn, i) => {
        btn.querySelector('.xm-orn')?.remove();
        const w = btn.offsetWidth, g = overlay(btn, -9, -17, w + 16, 34), rnd = seeded(90 + i * 13);
        // Two heaps with a bare stretch between them, not a frosted bar.
        const cut = Math.round(w * (i ? .34 : .58)), gap = Math.round(w * .1);
        for (const [a, z] of [[4, cut], [cut + gap, w + 10]]) lump(g, Array.from({ length: z - a }, (_, k) => [a + k, 17]), 8, rnd);
      });
    };
    const px = getComputedStyle(word).fontSize;
    document.fonts.load(`${px} "Instrument Serif"`, 'Omen').catch(() => {}).then(() => {
      let was = 0;
      new ResizeObserver(() => { if (innerWidth !== was) { was = innerWidth; dress(); } }).observe(word);
    });
  }

  // ---- Snow ----
  const cv = $('canvas.xm-flakes');
  const art = $('.hero-art img');
  if (cv && art) {
    const g = cv.getContext('2d');
    const btn = $('.xm-pause');
    // The hood's top edge on the statue image, in its own 1024 px, left to right.
    const RIDGE = [[214, 560], [240, 490], [275, 448], [292, 395], [320, 325], [362, 272], [430, 232], [500, 202], [560, 184], [620, 178], [650, 183], [684, 207], [704, 250], [740, 298], [772, 336], [786, 384]];
    const ridgeY = (x) => {
      for (let i = 1; i < RIDGE.length; i++) if (x <= RIDGE[i][0]) {
        const [a, b] = [RIDGE[i - 1], RIDGE[i]];
        return { y: a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]), steep: Math.abs((b[1] - a[1]) / (b[0] - a[0])) };
      }
      return null;
    };
    let W = 0, H = 0, text = 0, box = { x: 0, y: 0, k: 1 }, flakes = [];
    const grains = [], TONES = ['#ffffff', '#f3f0ea', '#dcd7cf', '#b9b3aa'];
    // The settled snow is its own layer: drawn once, added to, and copied whole each frame.
    const bank = document.createElement('canvas');
    bank.width = bank.height = 1024;
    const b = bank.getContext('2d');
    // What has settled on the hood: it starts where the night's fall would have left it, and builds up while you watch.
    const settle = (x) => {
      const r = ridgeY(x);
      if (!r || r.steep > 1.7 || grains.length > 15000) return;
      // Deep where the cloth lies flat, a dusting where it falls away; the drift's own edge is uneven.
      const lie = 1 / (1 + r.steep * r.steep * 2.2);
      const drift = 8 + 34 * lie * (.65 + .35 * Math.sin(x / 23) * Math.sin(x / 9 + 1));
      const d = -Math.log(1 - Math.random() * .985) * drift * .34;
      const tone = Math.min(3, Math.floor((d / drift) * 2.4 + Math.random() * 1.1));
      grains.push(1);
      b.globalAlpha = Math.max(.25, 1 - d / drift * .6);
      b.fillStyle = TONES[tone];
      b.beginPath(); b.arc(x, r.y + 4 + r.steep * 4 + d, .8 + Math.random() * 1.2, 0, 7); b.fill();
    };
    const flake = (y = -10) => {
      const z = Math.random();
      return { x: Math.random() * W, y, r: .8 + z * z * 2.6, v: 14 + z * 34, w: Math.random() * 6.28, f: .4 + Math.random() * .7 };
    };
    const size = () => {
      const r = cv.getBoundingClientRect(), a = art.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
      W = r.width; H = r.height;
      cv.width = W * dpr; cv.height = H * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = $('.hero-text').getBoundingClientRect();
      text = t.right - r.left;
      box = { x: a.left - r.left, y: a.top - r.top, k: a.width / 1024 };
      const n = Math.round(Math.min(150, W / 9));
      flakes = Array.from({ length: n }, () => flake(Math.random() * H));
    };
    if (!night) for (let i = 0; i < 9000; i++) settle(214 + Math.random() * 572);
    const draw = () => {
      g.clearRect(0, 0, W, H);
      if (!night) {
        g.globalAlpha = 1;
        g.drawImage(bank, box.x, box.y, 1024 * box.k, 1024 * box.k);
      }
      for (const p of flakes) {
        const ix = (p.x - box.x) / box.k, iy = (p.y - box.y) / box.k;
        const r = night ? null : ridgeY(ix);
        const onCloth = r && ix > 214 && iy > r.y && iy < 840;
        // Thinner behind the words, so they stay easy to read.
        g.globalAlpha = (night ? .35 + p.r / 6 : onCloth ? .9 : .5) * (p.x < text ? .35 : 1);
        g.fillStyle = night || onCloth ? '#fff' : '#8d8375';
        g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
    };
    let last = 0, id = 0, paused = calm, seen = true;
    const step = (t) => {
      const dt = Math.min(.05, (t - last) / 1000 || 0);
      last = t;
      for (let i = 0; i < flakes.length; i++) {
        const p = flakes[i], before = p.y;
        p.w += dt * p.f;
        p.x += Math.sin(p.w) * 9 * dt;
        p.y += p.v * dt;
        if (!night) {
          const ix = (p.x - box.x) / box.k, r = ridgeY(ix);
          const edge = r && ix > 214 ? box.y + r.y * box.k : null;
          if (edge != null && before < edge && p.y >= edge && Math.random() < .6) { for (let n = 0; n < 40; n++) settle(ix + (Math.random() - .5) * 14); flakes[i] = flake(); continue; }
        }
        if (p.y > H + 6) flakes[i] = flake();
      }
      draw();
      id = requestAnimationFrame(step);
    };
    const run = () => { cancelAnimationFrame(id); if (!paused && seen && !document.hidden) { last = performance.now(); id = requestAnimationFrame(step); } else draw(); };
    const label = () => { btn.textContent = paused ? 'Let it snow' : 'Pause the snow'; btn.setAttribute('aria-pressed', String(paused)); };
    btn.addEventListener('click', () => { paused = !paused; label(); run(); });
    document.addEventListener('visibilitychange', run);
    new IntersectionObserver(([e]) => { seen = e.isIntersecting; run(); }).observe(cv);
    new ResizeObserver(() => { size(); draw(); }).observe(cv);
    art.complete || art.addEventListener('load', () => { size(); draw(); });
    size(); label(); run();
  }

  // ---- Making a gift ----
  const form = $('#xm-form');
  if (form) {
    const said = $('#xm-said'), link = $('#xm-link');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(form), names = new URLSearchParams();
      for (const k of ['to', 'from']) { const v = String(f.get(k) || '').trim(); if (v) names.set(k, v); }
      const tail = names.toString();
      link.value = `${location.origin}/gift/${f.get('call')}${tail ? `#${tail}` : ''}`;
      $('#xm-open').href = link.value;
      $('#xm-done').hidden = false;
      said.textContent = '';
      link.focus(); link.select();
    });
    // A changed call or name makes the old link wrong: take it away.
    form.addEventListener('input', () => { $('#xm-done').hidden = true; });
    $('#xm-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(link.value); said.textContent = 'Copied.'; }
      catch { link.focus(); link.select(); said.textContent = 'The link is selected. Copy it from there.'; }
    });
  }

  // ---- Opening one ----
  const wax = $('#xm-wax');
  if (wax) {
    const names = () => {
      const n = new URLSearchParams(location.hash.slice(1));
      const name = (k) => (n.get(k) || '').trim().slice(0, 24);
      $('#xm-for').textContent = `A call from Omen, for ${name('to') || 'you'}`;
      $('#xm-from').textContent = name('from') ? `Sent by ${name('from')}. Break the seal.` : 'Break the seal to read it.';
    };
    names();
    addEventListener('hashchange', names);
    wax.addEventListener('click', () => {
      const sealed = $('#xm-sealed'), inside = $('#xm-inside');
      wax.disabled = true;
      sealed.classList.add('broken');
      setTimeout(() => { sealed.hidden = true; sealed.style.display = 'none'; inside.hidden = false; scrollTo(0, 0); inside.focus({ preventScroll: true }); }, calm ? 0 : 1200);
    });
  }
})();
