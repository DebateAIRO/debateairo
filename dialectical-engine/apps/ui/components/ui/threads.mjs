/*
 * The threads: two families of lines, blue (For) and orange (Against), that pour in from the edges and meet at a focus.
 * Copied from the landing page design (build/landing/hero.js, makeFlow) so the app and the landing page draw the same
 * threads. startThreads() runs one engine on a host that holds a canvas; destroy() stops it and removes its listeners.
 *   host: the part of the page the threads fill; cvs: its canvas.flow; focus: where they meet; lands: parts a comet can
 *   fly to; quiet: [selector, reach, how much it dims, scope?] where the words are; tall: on a phone the focus is taller
 *   than the screen; dens: how dense, 0 to 1.
 */
export function startThreads(cfg) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, html = document.documentElement;
  let alive = true;
  const offs = [], obs = [], flows = [];
  const on = (target, type, fn, o) => { target.addEventListener(type, fn, o); offs.push(() => target.removeEventListener(type, fn, o)); };
  function makeFlow(cfg) {
    const hero = cfg.host, cvs = cfg.cvs, ctx = cvs.getContext("2d"), map = cfg.focus, lands = cfg.lands || [], dens = cfg.dens || 1;
    let W = 0, H = 0, parts = [], comets = [], ripples = [], kicks = [], quiet = [];
    let tg = [[], []], mapR = { l: 0, r: 0, t: 0, b: 0 }, F = { x: 0, y: 0 }, F2 = F;
    let narrow = false, col = {}, raf = 0, frame = 0, intro = 0, started = false, nMain = 0, nCorner = 0, gustIn = 150;
    const energy = [0, 0], hot = [-1, -1], shimmerAt = [-1e9, -1e9], mouse = { x: -1e4, y: -1e4 };
    const NB = 12, buckets = Array.from({ length: 4 * NB }, () => []); // strokes batched by thread kind, side and alpha
    const SWIRL = -.2; // most threads turn the same way as they close in, so the two colours wind around each other

    function rgb(s, v) {
      const h = s.getPropertyValue(v).trim().replace("#", "");
      const n = parseInt(h.length === 3 ? h.split("").map(x => x + x).join("") : h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function readColors() {
      const s = getComputedStyle(html), num = (v, d) => parseFloat(s.getPropertyValue(v)) || d;
      const pro = rgb(s, "--pro"), con = rgb(s, "--con"), muted = rgb(s, "--muted");
      const soft = c => c.map((x, i) => Math.round(x + (muted[i] - x) * .35)).join(",");
      col = { rgb: [pro.join(","), con.join(","), soft(pro), soft(con)], width: [1.25, 1.25, .8, .8],
              alpha: num("--thread-alpha", .6), fade: num("--thread-fade", .08), glow: num("--thread-glow", 12),
              corner: num("--thread-corner", .4), blend: s.getPropertyValue("--thread-blend").trim() || "source-over" };
    }
    /* The middle is the centre of the map. On phones the card is taller than the screen, so the threads meet where its
       top edge is (F), and the ones from the two bottom corners meet at its bottom edge (F2). Each path also keeps two
       landing spots, one on each of its edges, which the comets fly to under the map's veil. */
    function measure() {
      const r = hero.getBoundingClientRect(), m = map.getBoundingClientRect();
      W = r.width; H = r.height; narrow = W < 760;
      mapR = { l: m.left - r.left, r: m.right - r.left, t: m.top - r.top, b: m.bottom - r.top };
      const cx = (mapR.l + mapR.r) / 2;
      const tall = narrow && cfg.tall;
      F = tall ? { x: cx, y: mapR.t + 30 } : { x: cx, y: (mapR.t + mapR.b) / 2 };
      F2 = tall ? { x: cx, y: mapR.b - 30 } : F;
      tg = [[], []];
      lands.forEach(li => { // For threads land on a path's left edge, Against threads on its right edge
        const c = li.getBoundingClientRect(), y = c.top - r.top + c.height / 2;
        tg[0].push({ x: c.left - r.left - 2, y }); tg[1].push({ x: c.right - r.left + 2, y });
      });
      // where the words are: [element, how far the dimming reaches past it, how much it dims]
      // (a part of the nav bar is measured from the bar's own top: the bar sticks to the screen while the page scrolls)
      quiet = cfg.quiet.flatMap(([sel, pad, s, scope]) => [...(scope || hero).querySelectorAll(sel)].map(el => {
        const b = el.getBoundingClientRect(), top = scope ? scope.getBoundingClientRect().top : r.top;
        return { l: b.left - r.left, r: b.right - r.left, t: b.top - top, b: b.bottom - top, pad, s };
      })).filter(q => q.r > q.l);
    }
    function calm(x, y) {
      let m = 1;
      for (const q of quiet) {
        const dx = x < q.l ? q.l - x : x > q.r ? x - q.r : 0, dy = y < q.t ? q.t - y : y > q.b ? y - q.b : 0;
        if (dx < q.pad && dy < q.pad) { const d = Math.hypot(dx, dy) / q.pad; if (d < 1) m *= 1 - q.s * (1 - d * d * (3 - 2 * d)); }
      }
      return m;
    }
    // Where a thread enters the screen.
    function origin(p) {
      if (!p.kind) { // main: its own side edge, thickest level with the map, thinning toward the top and bottom
        const bell = (Math.random() + Math.random() + Math.random()) / 3;
        const lean = p.side ? .09 : -.07, wide = p.side ? .9 : 1.2; // not mirror images: For sits higher and spreads wider
        p.ox = p.side ? W + 6 : -6;
        p.oy = Math.min(H, Math.max(0, narrow ? F.y - 50 + (bell - .5) * wide * 640 : F.y + lean * H + (bell - .5) * wide * H));
      } else { // corner: along the two edges that meet there, densest at the corner itself
        const top = p.corner % 2 === 0, u = Math.random() * Math.random();
        if (Math.random() < .68) { p.ox = p.side ? W - u * W * .3 : u * W * .3; p.oy = top ? -6 : H + 6; }
        else { p.ox = p.side ? W + 6 : -6; p.oy = top ? u * H * .34 : H - u * H * .34; }
      }
    }
    function spawn(p, anywhere) {
      origin(p);
      const f = p.f = p.kind && p.corner % 2 ? F2 : F; // where this thread is heading
      const dx = f.x - p.ox, dy = f.y - p.oy;
      p.d0 = Math.hypot(dx, dy) + 1;
      p.reach = p.kind ? .5 + Math.random() * .5 : .55 + Math.random() * .5; // threads fray: not every one gets to the middle
      // Some threads never arrive: part of the way in they break out of the weave, scatter and thin out to nothing.
      p.out = 0; p.breakAt = Math.random() < (p.kind ? .12 : .2) ? .08 + Math.random() * .55 : 9;
      p.jx = (Math.random() - .5) * 76; p.jy = (Math.random() - .5) * 48;   // each aims a little off the exact middle
      p.sw = SWIRL * (.2 + Math.random() * 1.9) * (Math.random() < .1 ? -1 : 1); // some wind tighter, a few the other way
      p.wav = (p.kind ? .5 : .62) * (.6 + Math.random() * .8);               // some run straight, some wander
      const u = anywhere ? Math.random() * Math.min(p.reach, p.breakAt) : 0;
      p.x = p.ox + dx * u + (anywhere ? (Math.random() - .5) * 36 : 0);
      p.y = p.oy + dy * u + (anywhere ? (Math.random() - .5) * 36 : 0);
      p.age = anywhere ? 30 + Math.random() * 200 : 0;
      p.speed = (p.kind ? .7 : 1) * (1.2 + Math.random() * 1.1);
      p.spark = !p.kind && Math.random() < .1; // a few main threads carry a bright head
      p.wait = 0;
      return p;
    }
    // A thread leaves the weave: it takes a heading of its own and a curl that keeps changing.
    function fray(p, heading, env) {
      p.out = 1; p.ha = heading + (Math.random() - .5) * 2.2; p.turn = (Math.random() - .5) * .07;
      p.ol = 45 + Math.random() * 100; p.oa = 0; p.oe = Math.max(.5, env);
    }
    const CORNERS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 3, 3, 3]; // top left, bottom left, top right, bottom right: unequal on purpose
    function seed(anywhere) {
      parts = [];
      for (let i = 0; i < nMain; i++) parts.push(spawn({ kind: 0, side: Math.random() < .55 ? 0 : 1 }, anywhere));
      for (let i = 0; i < nCorner; i++) { const c = CORNERS[i % CORNERS.length]; parts.push(spawn({ kind: 1, corner: c, side: c >> 1 }, anywhere)); }
      if (!anywhere) for (const p of parts) p.wait = Math.random() * 24; // first load: they pour in from the edges
      comets = []; ripples = []; kicks = [];
    }
    // The canvas is transparent: trails fade by erasing (destination-out), so the page background shows through and
    // no grey ghost of old trails is left behind. The erase is light, so each thread keeps a long silk tail; a deeper
    // erase every 12 frames clears the last 8-bit residue.
    function paintBg() { ctx.globalCompositeOperation = "source-over"; ctx.clearRect(0, 0, W, H); }
    // A browser may free a canvas it is not showing and hand it back blank, with its scale gone. The engine works in
    // the section's own pixels, so it puts the canvas's size and scale back before every frame instead of trusting
    // that what it set once is still there. Without this the threads shrink into the top left quarter and stay there.
    let dpr = 1, cw = 0, ch = 0;
    function fit() {
      if (cvs.width !== cw || cvs.height !== ch) { cvs.width = cw; cvs.height = ch; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function size(first) {
      readColors(); measure();
      dpr = Math.min(window.devicePixelRatio || 1, 2); cw = Math.round(W * dpr); ch = Math.round(H * dpr);
      fit();
      const a = W * H, m = Math.round(Math.min(1700, Math.max(520, a / 640)) * dens), c = Math.round(Math.min(640, Math.max(200, a / 1750)) * dens);
      const changed = m !== nMain || c !== nCorner; nMain = m; nCorner = c;
      if (first && !reduce) { seed(false); intro = 1; }
      else if (changed || reduce) seed(true);
    }
    const noise = (x, y, t) => Math.sin(x * .0042 + t * .00035) * Math.cos(y * .0051 - t * .00028) + .5 * Math.sin((x + y) * .0093 + t * .0006);

    function step(t) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = `rgba(0,0,0,${(++frame % 12 === 0) ? .12 : col.fade})`; ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = col.blend;
      energy[0] *= .97; energy[1] *= .97; intro *= .975;
      const rush = 1 + intro * (narrow ? 2.4 : 7), half = Math.max(1, W / 2); // first load: the threads race in, then settle
      // each side aims at the middle; a point that has just landed tugs its side toward its own row for a moment
      const aimOf = s => { const h = tg[s][hot[s]], k = Math.min(1, energy[s]) * .4; return h ? { x: F.x + (h.x - F.x) * k, y: F.y + (h.y - F.y) * k } : F; };
      const aim = [aimOf(0), aimOf(1)];
      const front = [(t - shimmerAt[0]) / 700, (t - shimmerAt[1]) / 700];
      for (const p of parts) {
        if (p.wait > 0) { p.wait--; continue; }
        const main = !p.kind, s = p.side, e = main ? energy[s] : 0, f = p.f, A = main ? aim[s] : f;
        let vx, vy, env, done;
        if (p.out) { // a stray: it has left the weave; it speeds up, curls away and thins out to nothing
          const q = p.oa++ / p.ol, v = p.speed * (1.5 + q * 1.7);
          p.turn = p.turn * .95 + (Math.random() - .5) * .022; p.ha += p.turn;
          vx = Math.cos(p.ha) * v; vy = Math.sin(p.ha) * v;
          env = p.oe * Math.pow(1 - q, 1.4); done = q >= 1;
        } else {
          const dx = A.x + p.jx - p.x, dy = A.y + p.jy - p.y, dT = Math.hypot(dx, dy);
          const dF = Math.hypot(f.x - p.x, f.y - p.y), prog = 1 - dF / p.d0, near = Math.max(0, 1 - dF / 170);
          const a = Math.atan2(dy, dx) + noise(p.x, p.y, t) * p.wav * (1 - near * .7) + p.sw * (.4 + near * near * 4.6);
          const v = p.speed * (1.15 + near * .7) * (1 + e * 1.3) * rush;
          vx = Math.cos(a) * v; vy = Math.sin(a) * v;
          env = Math.min(1, p.age / 26) * Math.min(1, Math.max(0, (p.reach - prog) / .12)) * Math.min(1, dT / 70);
          done = prog >= p.reach || dT < 10;
          if (!done && prog >= p.breakAt) fray(p, a, env);
        }
        const mx = p.x - mouse.x, my = p.y - mouse.y, md = Math.hypot(mx, my) + .001;
        if (md < 140) { const k = (1 - md / 140) * 3.2; vx += mx / md * k; vy += my / md * k; }
        for (const kk of kicks) { // a press sends a ring outward that shoves the threads it passes
          const kx = p.x - kk.x, ky = p.y - kk.y, kd = Math.hypot(kx, ky) + .001, off = Math.abs(kd - (24 + kk.age * 9));
          if (off < 54) { const k = (1 - off / 54) * (1 - kk.age / 28) * 5.5; vx += kx / kd * k; vy += ky / kd * k; }
        }
        const ox = p.x, oy = p.y; p.x += vx; p.y += vy; p.age++;
        let k = main ? 1 + e * 1.1 : col.corner;
        if (main && front[s] >= 0 && front[s] <= 1.2) { // shimmer: a band of light running from the edge to the middle
          const b = 1 - Math.abs(1 - Math.abs(p.x - F.x) / half - front[s]) / .1; if (b > 0) k += b * b * 2;
        }
        const al = Math.min(1, col.alpha * env * k * calm(p.x, p.y));
        if (al > .015) {
          buckets[(p.kind * 2 + s) * NB + Math.min(NB - 1, al * NB | 0)].push(ox, oy, p.x, p.y);
          if (p.spark) { ctx.fillStyle = `rgba(${col.rgb[s]},${Math.min(1, al * 1.6).toFixed(3)})`; ctx.fillRect(p.x - 1.2, p.y - 1.2, 2.4, 2.4); }
        }
        if (done || p.age > 2600 || p.x < -40 || p.x > W + 40 || p.y < -40 || p.y > H + 40) spawn(p, false);
      }
      // Now and then a whole tuft tears loose at once, somewhere along a stream, and blows apart.
      if (--gustIn <= 0 && intro < .1) {
        const c = parts[Math.random() * nMain | 0];
        if (c.out || c.wait > 0 || c.age < 40 || (c.x > mapR.l && c.x < mapR.r && c.y > mapR.t && c.y < mapR.b)) gustIn = 1;
        else {
          gustIn = 140 + Math.random() * 260;
          const R = 50 + Math.random() * 80, lean = (Math.random() - .5) * 2.6;
          for (const p of parts) {
            if (p.out || p.wait > 0 || Math.random() > .8 || Math.hypot(p.x - c.x, p.y - c.y) > R) continue;
            fray(p, Math.atan2(p.f.y - p.y, p.f.x - p.x) + lean, .8);
          }
        }
      }
      for (let g = 0; g < 4; g++) {
        ctx.lineWidth = col.width[g];
        for (let i = 0; i < NB; i++) {
          const b = buckets[g * NB + i]; if (!b.length) continue;
          ctx.strokeStyle = `rgba(${col.rgb[g]},${((i + .6) / NB).toFixed(3)})`;
          ctx.beginPath();
          for (let j = 0; j < b.length; j += 4) { ctx.moveTo(b[j], b[j + 1]); ctx.lineTo(b[j + 2], b[j + 3]); }
          ctx.stroke(); b.length = 0;
        }
      }
      for (let i = kicks.length - 1; i >= 0; i--) if (++kicks[i].age > 28) kicks.splice(i, 1);
      // comets: a burst of bright, glowing streaks that shoot into the point that just landed
      if (comets.length) {
        ctx.lineCap = "round";
        for (let i = comets.length - 1; i >= 0; i--) {
          const k = comets[i], f = k.f, dx = f.x - k.x, dy = f.y - k.y, d = Math.hypot(dx, dy) + .001;
          const sp = Math.max(9, Math.hypot(k.vx, k.vy)), turn = Math.min(.3, .05 + k.age * .006); // steer harder the longer it flies, so it lands instead of orbiting
          k.vx += (dx / d * sp - k.vx) * turn; k.vy += (dy / d * sp - k.vy) * turn;
          const ox = k.x, oy = k.y; k.x += k.vx; k.y += k.vy; k.age++;
          const c = col.rgb[k.side], al = Math.min(1, .95 * (1 - k.age / k.life) + .2);
          ctx.shadowColor = `rgba(${c},.8)`; ctx.shadowBlur = col.glow * .6;
          ctx.lineWidth = 1.9; ctx.strokeStyle = `rgba(${c},${(al * .7).toFixed(3)})`;
          ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(k.x, k.y); ctx.stroke();
          ctx.shadowBlur = 0;
          if (d < 16 || k.age > k.life) { if (d < 16 && !k.f.rippled) { k.f.rippled = 1; ripples.push({ x: f.x, y: f.y, side: k.side, t0: t }); } comets.splice(i, 1); }
        }
        ctx.lineCap = "butt";
      }
      // Watermelon ripple: a 20px mark grows to 10x while it fades from .5 to 0 over 0.6s, ease-out
      for (let i = ripples.length - 1; i >= 0; i--) {
        const g = ripples[i], q = (t - g.t0) / 600;
        if (q >= 1) { ripples.splice(i, 1); continue; }
        if (q < 0) continue;
        const o = 1 - (1 - q) * (1 - q) * (1 - q);
        ctx.lineWidth = 2.2 * (1 - o) + .6; ctx.strokeStyle = `rgba(${col.rgb[g.side]},${(.5 * (1 - o)).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(g.x, g.y, 10 + o * 90, 0, Math.PI * 2); ctx.stroke();
      }
    }
    // The threads advance 60 times a second whatever the screen's refresh rate, so they move at one pace everywhere.
    let lastT = 0, owed = 0, seen = true;
    const loop = t => {
      if (!alive || !seen) { raf = 0; lastT = 0; return; } // out of view: the threads rest until they are seen again
      owed = Math.min(34, owed + (lastT ? t - lastT : 16.7)); lastT = t;
      fit();
      while (owed >= 16.6) { step(t); owed -= 16.6; }
      raf = requestAnimationFrame(loop);
    };
    function prerender() { for (let i = 0; i < 260; i++) step(i * 16); }
    function start() {
      cancelAnimationFrame(raf); lastT = 0;
      const first = !started; started = true;
      size(first);
      if (reduce) { paintBg(); prerender(); } else raf = requestAnimationFrame(loop);
    }
    function recolor() { readColors(); paintBg(); if (reduce) { seed(true); prerender(); } }
    // A path being argued brightens that side, tugs its threads toward the path's row, sends a shimmer down them from
    // the edge to the middle, and fires a burst of comets at the path's own edge. The corner threads take no notice.
    function pulse(side, i) {
      energy[side] = 1; hot[side] = i;
      if (reduce) return;
      shimmerAt[side] = performance.now();
      const f = tg[side][i]; if (!f) return;
      f.rippled = 0;
      for (let n = 0; n < 9; n++) {
        comets.push({ side, f, x: side ? W + 10 + Math.random() * 60 : -10 - Math.random() * 60, y: Math.min(H, Math.max(0, f.y + (Math.random() - .5) * H * .7)),
          vx: (side ? -1 : 1) * (7 + Math.random() * 6), vy: (Math.random() - .5) * 4, age: 0, life: 170 });
      }
    }
    const setMouse = e => { const r = hero.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; };
    on(hero, "pointermove", setMouse);
    on(hero, "pointerdown", e => {
      setMouse(e);
      if (reduce || e.target.closest("a, button")) return;
      kicks.push({ x: mouse.x, y: mouse.y, age: 0 });
      ripples.push({ x: mouse.x, y: mouse.y, side: mouse.x < F.x ? 0 : 1, t0: performance.now() });
    });
    const clearMouse = () => { mouse.x = mouse.y = -1e4; };
    on(hero, "pointerleave", clearMouse);
    on(hero, "pointercancel", clearMouse);
    // Where threads do not move (reduced motion) the picture is drawn once, so a canvas handed back blank is drawn again.
    on(cvs, "contextrestored", () => { if (started) start(); });
    let rt = 0, lastKey = "";
    const ro = new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => {
        const r = hero.getBoundingClientRect(), m = map.getBoundingClientRect();
        const key = [r.width, r.height, m.top - r.top, m.width, m.height].map(Math.round).join("x");
        if (key !== lastKey) { lastKey = key; start(); }
      }, 150);
    });
    ro.observe(hero); ro.observe(map); obs.push(ro);
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver(es => {
        seen = es[es.length - 1].isIntersecting;
        if (seen && started && !reduce && !raf) raf = requestAnimationFrame(loop);
      });
      io.observe(hero); obs.push(io);
    }
    // Both sides brighten and a band of light runs down them: the closing section's button does this when you point at it.
    function stir() {
      energy[0] = energy[1] = 1; hot[0] = hot[1] = -1;
      if (!reduce) shimmerAt[0] = shimmerAt[1] = performance.now();
    }
    const api = { start, recolor, pulse, stir };
    flows.push(api);
    return api;
  }

  const flow = makeFlow({ quiet: [], lands: [], ...cfg });
  flow.start();
  // the theme can change under the threads: they take the new colours
  const mo = new MutationObserver(() => flow.recolor());
  mo.observe(html, { attributes: true, attributeFilter: ["data-mode"] });
  const mq = matchMedia("(prefers-color-scheme: dark)");
  const onScheme = () => flow.recolor();
  mq.addEventListener("change", onScheme);
  return {
    recolor: flow.recolor, pulse: flow.pulse, stir: flow.stir,
    destroy() { alive = false; mo.disconnect(); mq.removeEventListener("change", onScheme); offs.forEach(f => f()); obs.forEach(o => o.disconnect()); }
  };
}
