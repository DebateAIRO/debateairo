/*
 * The landing page's motion, ported from the design (build/landing/hero.js and page.js): the headline's reveal and its
 * shine, the map that builds itself while the sorting field sorts its points into the trust bar (with the threads behind
 * the hero flying comets at each path), the closing section's threads, the two "Ask a question" buttons, the plan sizes,
 * the nav bar that takes the page's ground once the page scrolls, and the parts below the first screen rising in.
 * Nothing here builds markup: every part is in the server's markup (components/landing/*), and a part that is not
 * showing carries the class "gone". Each start*() takes the page's root and returns a function that stops it again:
 * its listeners, observers, timers and animation loops. The threads are components/ui/threads.mjs.
 */
import { startThreads } from "../ui/threads.mjs";
import { followPointer } from "../ui/pointer.mjs";

const EASE = "cubic-bezier(.23,1,.32,1)";
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* Spring sampled into a CSS linear() easing so the Web Animations API can play it. */
function spring(k = 200, c = 14, m = 1) {
  let x = 0, v = 0, t = 0; const dt = 1 / 240, s = [0];
  while (t < 3) {
    for (let i = 0; i < 4; i++) { const a = (-k * (x - 1) - c * v) / m; v += a * dt; x += v * dt; t += dt; }
    s.push(+x.toFixed(4)); if (Math.abs(1 - x) < 5e-4 && Math.abs(v) < 5e-3) break;
  }
  s.push(1); return { easing: `linear(${s.join(",")})`, duration: Math.round(t * 1000) };
}
const SP_REVEAL = spring(200, 14);   // Watermelon reveal-copy
const SP_ROLL = spring(600, 49);     // Watermelon changeable-pricing: no bounce, about 0.4s
const SP_WIDTH = spring(784, 56);    // Kokonut Particle width: no bounce, about 0.35s
const SP_ARRIVE = spring(200, 14);   // a point landing in the map

/** The design's seeded random numbers (mulberry32; components/landing/cards.ts rng). */
function seeded(seed) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Listeners, observers and timers one part started, to stop them all at once. */
function keeper() {
  const offs = [];
  return {
    on(target, type, fn, o) { target.addEventListener(type, fn, o); offs.push(() => target.removeEventListener(type, fn, o)); },
    add(stop) { offs.push(stop); },
    stop() { offs.splice(0).forEach((f) => { try { f(); } catch { /* already gone */ } }); }
  };
}

/* Transform rides the spring; opacity and blur get their own short ease-out so they never overshoot. */
function enter(el, { y = 0, scale = 1, blur = 4, sp = SP_ROLL, delay = 0, fade = 260 } = {}) {
  el.animate([{ transform: `translateY(${y}px) scale(${scale})` }, { transform: "none" }],
    { duration: sp.duration, easing: sp.easing, delay, fill: "backwards" });
  el.animate([{ opacity: 0, filter: `blur(${blur}px)` }, { opacity: 1, filter: "blur(0px)" }],
    { duration: fade, easing: "ease-out", delay, fill: "backwards" });
}
/* leave() plays a part out and then marks it gone; show() brings one back in. */
const tokens = new WeakMap();
const bump = (el) => { const t = (tokens.get(el) || 0) + 1; tokens.set(el, t); return t; };
function leave(el, { y = -20, blur = 4, sp = SP_ROLL, fade = 220 } = {}) {
  if (el.classList.contains("gone")) return;
  const tok = bump(el);
  if (reduced()) { el.classList.add("gone"); return; }
  const a1 = el.animate([{ transform: "none" }, { transform: `translateY(${y}px)` }],
    { duration: sp.duration, easing: sp.easing, fill: "forwards" });
  const a2 = el.animate([{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: `blur(${blur}px)` }],
    { duration: fade, easing: "ease-out", fill: "forwards" });
  const done = () => { if (tokens.get(el) === tok) el.classList.add("gone"); a1.cancel(); a2.cancel(); };
  a2.finished.then(done, () => {});
}
function show(el, o) {
  bump(el);
  el.getAnimations().forEach((a) => a.cancel());
  el.classList.remove("gone");
  if (!reduced() && o !== false) enter(el, o || { y: 20, blur: 4 });
}
function clearSlots(box) {
  [...box.children].forEach((k) => { bump(k); k.getAnimations().forEach((a) => a.cancel()); k.classList.add("gone"); });
}
/* Watermelon changeable-pricing roll: the value showing leaves upward and the next one rises in. A box has two slots. */
function roll(box, text, cls) {
  const kids = [...box.children], free = kids.find((k) => k.classList.contains("gone"));
  kids.forEach((k) => leave(k, { y: -20, blur: 4 }));
  if (!text) return null;
  const nu = free || kids[0];
  if (cls) nu.className = cls;
  nu.textContent = text;
  show(nu);
  return nu;
}

/** The springs the styles use: the plans' prices and sizes roll on SP_ROLL, the map's dots pop on SP_REVEAL. */
export function setSprings(root) {
  root.style.setProperty("--roll", SP_ROLL.easing);
  root.style.setProperty("--roll-d", SP_ROLL.duration + "ms");
  root.style.setProperty("--pop", SP_REVEAL.easing);
  root.style.setProperty("--pop-d", SP_REVEAL.duration + "ms");
  return () => {};
}

/** The nav bar is clear over the hero and takes the page's ground once the page has scrolled. */
export function startNav(root) {
  const k = keeper(), bar = root.querySelector(".navBar");
  if (!bar) return k.stop;
  const dock = root.querySelector(".landingDock");
  const links = Array.from(dock?.querySelectorAll('a[href^="#"]') ?? []);
  const method = root.querySelector("#method"), pricing = root.querySelector("#pricing");
  const onScroll = () => {
    bar.classList.toggle("stuck", (window.scrollY || document.documentElement.scrollTop || 0) > 8);
    if (!dock?.offsetHeight) return;
    const mark = Math.max(100, window.innerHeight * .35);
    const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    const current = atEnd || pricing?.getBoundingClientRect().top <= mark ? 2
      : method?.getBoundingClientRect().top <= mark ? 1 : 0;
    links.forEach((link, index) => {
      if (index === current) {
        if (!link.hasAttribute("aria-current")) link.setAttribute("aria-current", "location");
      } else link.removeAttribute("aria-current");
    });
  };
  k.on(window, "scroll", onScroll, { passive: true });
  k.on(window, "resize", onScroll);
  // The reader can visit another section and pick up the open example at its current step.
  const game = root.querySelector("#example"), walk = root.querySelector("#replay-walk");
  const progress = dock?.querySelector("small");
  if (game && walk && progress && links[0]) {
    const sync = () => {
      const steps = Array.from(walk.querySelectorAll(".replaySteps button"));
      const step = steps.findIndex(button => button.getAttribute("aria-current") === "step");
      links[0].setAttribute("href", walk.hidden ? "#example" : "#replay-walk");
      progress.textContent = step >= 0 ? `${step + 1}/${steps.length}` :
        game.dataset.phase === "1" ? "" : `${game.dataset.phase}/3`;
    };
    const observer = new MutationObserver(sync);
    observer.observe(game, { attributes: true, attributeFilter: ["data-phase"] });
    observer.observe(walk, { attributes: true, attributeFilter: ["hidden", "aria-current"], subtree: true });
    k.add(() => observer.disconnect());
    sync();
  }
  onScroll();
  return k.stop;
}

/** Parts below the first screen rise in as they come into view. */
export function startReveals(root) {
  const k = keeper();
  if (reduced() || !("IntersectionObserver" in window)) return k.stop;
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    e.target.classList.remove("wait");
    enter(e.target, { y: 18, blur: 4, sp: SP_ARRIVE, fade: 420, delay: +e.target.dataset.d || 0 });
  }), { threshold: 0.12 });
  const vh = window.innerHeight;
  root.querySelectorAll("[data-rv]").forEach((el) => {
    if (el.getBoundingClientRect().top > vh * 0.94) { el.classList.add("wait"); io.observe(el); }
  });
  k.add(() => { io.disconnect(); root.querySelectorAll("[data-rv].wait").forEach((el) => el.classList.remove("wait")); });
  return k.stop;
}

/**
 * The paid plan's three sizes are three radio buttons, so the arrow keys move between them with no key handling here.
 * The styles do the rest from the section's data-plan: the thumb slides, the quota ring fills, the words roll.
 *
 * Picking Max is answered in gold (owner, 2 Dec 2026): a ripple spreads through its tile from the point pressed, its
 * tick lands with a little bounce (Watermelon's animated check, spring 400/20), and as the ring closes a light runs
 * once round it and it throws twelve sparks (Kokonut's Particle Button: a short burst, about a second). Pressing Max
 * when it is already picked gives the ripple alone. Picked with the keys, the ripple starts from the tile's middle.
 *
 * Every one of these is a Web Animation of transform and opacity only, so the compositor plays it without laying out
 * or painting the page. Sizes are read on the press, before the pick changes any style, so no read forces a layout;
 * nothing is added to the page; a new pick cancels what the last one still plays. With less motion asked for, none plays.
 */
const SP_CHECK = spring(400, 20);   // Watermelon animated check: lands with a little bounce
const RIPPLE_MS = 800, SHINE_MS = 950, SPARK_MS = 620;
export function startPlanSizes(root) {
  const k = keeper(), plans = root.querySelector(".plans");
  if (!plans) return k.stop;
  const max = plans.querySelector(".tile-max"), rip = max?.querySelector(".tileRip");
  const ring = plans.querySelector(".qRing"), shine = ring?.querySelector(".qrShine");
  const sparks = ring ? [...ring.querySelectorAll(".qrSparks i")] : [];
  const dot = max?.querySelector(".tDot");
  let pressed = null, playing = [];
  const stopPlaying = () => { playing.forEach((a) => a.cancel()); playing = []; };
  k.add(stopPlaying);
  // The ripple keeps one size (twice the tile's diagonal, enough from any point) and is scaled to what a press needs, so
  // a second press neither lays the tile out nor draws the ripple again.
  // (the ripple's own handle: asking the element for its running animations would make the browser work out the page's
  // styles on the spot, in the middle of the pick)
  let ripSize = 0, ripAnim = null;
  const ripple = (at) => {
    if (!rip || !at) return;
    ripAnim?.cancel();
    const size = Math.ceil(2 * Math.hypot(at.w, at.h));
    if (size !== ripSize) { ripSize = size; rip.style.width = rip.style.height = `${size}px`; }
    const reach = (2 * Math.hypot(Math.max(at.x, at.w - at.x), Math.max(at.y, at.h - at.y))) / size;
    const to = `translate(${at.x - size / 2}px,${at.y - size / 2}px)`;
    ripAnim = rip.animate([
      { transform: `${to} scale(0)`, opacity: 1 }, { opacity: 0.85, offset: 0.55 }, { transform: `${to} scale(${reach.toFixed(4)})`, opacity: 0 }
    ], { duration: RIPPLE_MS, easing: EASE });
    playing.push(ripAnim);
  };
  // Where a press on Max lands, and how large the ring is, read while nothing is changing.
  const measure = (event) => {
    if (!max) return null;
    const r = max.getBoundingClientRect();
    const x = event ? event.clientX - r.left : r.width / 2, y = event ? event.clientY - r.top : r.height / 2;
    return { x, y, w: r.width, h: r.height, ring: ring ? ring.offsetWidth : 0, t: performance.now() };
  };
  if (max) {
    k.on(max, "pointerdown", (event) => { pressed = measure(event); });
    // Max pressed again while picked: the change does not fire, so the click plays the ripple alone.
    k.on(max, "click", (event) => {
      if (event.target instanceof HTMLInputElement || plans.dataset.plan !== "max" || reduced()) return;
      ripple(pressed); pressed = null;
    });
  }
  const celebrate = () => {
    stopPlaying();
    const fresh = pressed && performance.now() - pressed.t < 1200 ? pressed : measure(null);
    pressed = null;
    if (!fresh) return;
    ripple(fresh);
    if (dot) playing.push(dot.animate([{ transform: "scale(.4)" }, { transform: "none" }],
      { duration: SP_CHECK.duration, easing: SP_CHECK.easing, delay: 90, fill: "backwards" }));
    // The ring fills on the page's roll spring; the light and the sparks come as the gold closes it.
    const closes = SP_ROLL.duration;
    if (shine) playing.push(shine.animate([
      { transform: "rotate(0deg)", opacity: 0 }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: 0.8 }, { transform: "rotate(360deg)", opacity: 0 }
    ], { duration: SHINE_MS, easing: "cubic-bezier(.45,0,.2,1)", delay: Math.round(closes * 0.55) }));
    const half = fresh.ring / 2, fly = fresh.ring < 170 ? 15 : 24;
    sparks.forEach((spark, i) => {
      const turn = `rotate(${i * 30}deg)`;
      playing.push(spark.animate([
        { transform: `${turn} translateY(${-half - 2}px) scaleY(.4)`, opacity: 0 }, { opacity: 1, offset: 0.22 },
        { transform: `${turn} translateY(${-half - fly}px) scaleY(1)`, opacity: 0 }
      ], { duration: SPARK_MS, easing: EASE, delay: Math.round(closes * 0.7) + (i % 2) * 60 }));
    });
  };
  plans.querySelectorAll(".tileIn").forEach((inp) => {
    inp.checked = inp.value === plans.dataset.plan;
    k.on(inp, "change", () => {
      if (!inp.checked) return;
      // A keyboard pick measures here, before the new size changes any style.
      const at = inp.value === "max" && !pressed ? measure(null) : null;
      plans.dataset.plan = inp.value;
      if (inp.value !== "max") { stopPlaying(); pressed = null; return; }
      if (reduced()) return;
      if (at) pressed = at;
      celebrate();
    });
  });
  return k.stop;
}

/**
 * The plans' two buttons (owner, 10 Dec 2026, draft C "Key"; landing.css draws them). A press pushes the button down onto
 * its edge, held at least KEY_MIN_DOWN so a quick tap still shows it, and it springs back up when let go. One press at
 * a time (owner): a press that opens the button's page in this tab keeps it down, faded, with a spinner, and every
 * further press is refused until the page has opened. Coming back to this page (the browser keeps pages) gives the button
 * back, and so does KEY_GIVE_BACK_MS, for a load the browser stopped. A press that opens a new tab leaves it as it is.
 */
export function startPlanButtons(root) {
  const KEY_MIN_DOWN = 110, KEY_GIVE_BACK_MS = 15000;
  const SP_KEY = spring(520, 17);   // the way back up: one small bounce, about 0.45s
  const SVG_NS = "http://www.w3.org/2000/svg";
  const keySpinner = () => {
    const box = document.createElement("span"), svg = document.createElementNS(SVG_NS, "svg"), path = document.createElementNS(SVG_NS, "path");
    box.className = "goSpin";
    box.setAttribute("aria-hidden", "true");
    for (const [name, value] of [["viewBox", "0 0 16 16"], ["fill", "none"], ["stroke", "currentColor"], ["stroke-width", "2"], ["stroke-linecap", "round"]]) svg.setAttribute(name, value);
    path.setAttribute("d", "M8 1.75a6.25 6.25 0 1 0 6.25 6.25");
    svg.append(path); box.append(svg);
    return box;
  };
  const plainPress = (e) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
  const k = keeper();
  root.querySelectorAll(".pGo .go, .pFree .btn2").forEach((btn) => {
    const depth = btn.classList.contains("go") ? 4 : 3;
    let downAt = 0, timer = 0, giveBack = 0, spin = null, back = null;
    const busy = () => btn.hasAttribute("aria-busy");
    const springUp = () => {
      if (!reduced()) back = btn.animate([{ translate: `0 ${depth}px` }, {}], { duration: SP_KEY.duration, easing: SP_KEY.easing });
    };
    const down = () => {
      if (busy()) return;
      clearTimeout(timer); back?.cancel(); downAt = performance.now();
      btn.classList.add("is-down");
    };
    const up = () => {
      if (!btn.classList.contains("is-down")) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        btn.classList.remove("is-down");
        if (!busy()) springUp();
      }, Math.max(0, KEY_MIN_DOWN - (performance.now() - downAt)));
    };
    const unlock = () => {
      if (!busy()) return;
      clearTimeout(giveBack);
      btn.removeAttribute("aria-busy"); btn.removeAttribute("aria-disabled");
      spin?.remove(); spin = null;
      springUp();
    };
    const lock = () => {
      btn.setAttribute("aria-busy", "true"); btn.setAttribute("aria-disabled", "true");
      spin = keySpinner();
      btn.prepend(spin);
      spin.animate([{ width: "0px", marginInlineEnd: "0px", opacity: 0 }, { width: "16px", marginInlineEnd: "8px", opacity: 1 }],
        { duration: reduced() ? 0 : SP_WIDTH.duration, easing: SP_WIDTH.easing, fill: "forwards" });
      giveBack = setTimeout(unlock, KEY_GIVE_BACK_MS);
    };
    k.on(btn, "pointerdown", (e) => { if (plainPress(e)) down(); });
    k.on(btn, "pointerup", up);
    k.on(btn, "pointerleave", up);
    k.on(btn, "pointercancel", up);
    // a link opens on Enter: down on the key, back up when it is let go
    k.on(btn, "keydown", (e) => { if (e.key === "Enter" && !e.repeat) down(); });
    k.on(btn, "keyup", (e) => { if (e.key === "Enter") up(); });
    k.on(btn, "blur", up);
    k.on(btn, "click", (e) => {
      if (busy()) { e.preventDefault(); return; }
      if (e.defaultPrevented || !plainPress(e)) return;
      lock();
    });
    k.on(window, "pageshow", (e) => { if (e.persisted) unlock(); });
    k.add(() => { clearTimeout(timer); clearTimeout(giveBack); });
  });
  return k.stop;
}

/**
 * Kokonut Particle button: the three labels (idle, opening, ready) are in the markup and the button's width springs to
 * the one showing. The button is a real link to sign-up: a press (one that stays in this tab) shows "Opening sign-up"
 * while the browser opens it; coming back to this page (the browser's back button keeps pages) shows the button again.
 */
export function startCtas(root) {
  const k = keeper();
  root.querySelectorAll("a.cta").forEach((cta) => {
    const clip = cta.querySelector(".clip"), liveEl = cta.parentNode.querySelector(".ctaLive");
    if (!clip) return;
    const labels = [...clip.children];
    const setCta = (next) => {
      const reduce = reduced();
      const w0 = cta.getBoundingClientRect().width;
      const nu = labels.find((l) => l.dataset.s === next);
      if (!nu) return;
      labels.forEach((o) => {
        if (o === nu || o.classList.contains("gone")) return;
        const tok = bump(o);
        if (reduce) { o.classList.add("gone"); return; }
        o.animate([{ transform: "none", opacity: 1, filter: "blur(0px)" }, { transform: "translateY(-8px)", opacity: 0, filter: "blur(2px)" }],
          { duration: 200, easing: EASE, fill: "forwards" })
          .finished.then((a) => { if (tokens.get(o) === tok) o.classList.add("gone"); a.cancel(); }, () => {});
      });
      bump(nu); nu.getAnimations().forEach((a) => a.cancel()); nu.classList.remove("gone");
      if (!reduce) nu.animate([{ transform: "translateY(8px)", opacity: 0, filter: "blur(2px)" }, { transform: "none", opacity: 1, filter: "blur(0px)" }],
        { duration: 200, easing: EASE });
      const path = nu.querySelector("path[pathLength]");
      if (path) {
        if (reduce) path.setAttribute("stroke-dashoffset", "0");
        else path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 300, delay: 80, easing: EASE, fill: "both" });
      }
      const cs = getComputedStyle(cta);
      const w1 = Math.ceil(nu.getBoundingClientRect().width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight));
      if (next === "idle") cta.style.width = ""; else cta.style.width = w1 + "px";
      if (!reduce && Math.abs(w1 - w0) > 0.5)
        cta.animate([{ width: w0 + "px" }, { width: w1 + "px" }], { duration: SP_WIDTH.duration, easing: SP_WIDTH.easing });
      cta.dataset.status = next;
      if (next === "pending") cta.setAttribute("aria-busy", "true"); else cta.removeAttribute("aria-busy");
      if (liveEl) liveEl.textContent = next === "idle" ? "" : (nu.textContent || "").trim();
    };
    k.on(cta, "click", (e) => {
      // a press that opens a new tab or window leaves this page as it is
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (cta.dataset.status === "pending") return;
      setCta("pending");
    });
    k.on(window, "pageshow", (e) => { if (e.persisted && cta.dataset.status === "pending") setCta("idle"); });
  });
  return k.stop;
}

/** The closing section: the same threads, meeting at its button; a top-five card leans toward the pointer. */
export function startClosing(root) {
  const k = keeper(), host = root.querySelector(".closing"), cvs = host && host.querySelector("#flow2");
  const cta2 = host && host.querySelector("a.cta");
  if (!host) return k.stop;
  let flow2 = null;
  if (cvs && cta2 && typeof cvs.getContext === "function" && cvs.getContext("2d")) {
    try {
      // the list between them is solid: the threads pass behind it
      flow2 = startThreads({ host, cvs, focus: cta2, lands: [], tall: false, dens: 0.55,
        quiet: [[".cTitle", 30, 0.68], [".cLede", 24, 0.68], [".cFree", 16, 0.6]] });
    } catch { flow2 = null; }
  }
  if (flow2 && cta2) {
    k.on(cta2, "pointerenter", () => flow2.stir());
    k.on(cta2, "focus", () => flow2.stir());
    k.add(() => flow2.destroy());
  }
  // a top-five card is told where the pointer is once a frame (../ui/pointer.mjs), as the app's cards are
  k.add(followPointer(host, ".topItem"));
  return k.stop;
}

/**
 * The hero: the threads behind it meet at the map; the headline's letters rise in and one shine crosses them; the map
 * builds itself (the AIs choose four paths, argue each one's points for and against, a second AI checks them, every
 * path settles on one trust word, what is still open sprouts on open ground, and the answer is written), and the
 * sorting field under it sorts every point into the trust bar on the same clock. It loops about every 14 seconds until
 * the visitor does something on the page. While the hero is out of sight nobody is watching it, and the work it costs
 * would be taken from what the visitor is doing further down the page: the run then skips its pauses and goes straight
 * to its end (the finished map, as a visitor who scrolls back, prints the page or searches it expects), and the next
 * run waits until the hero is seen again.
 */
export function startHero(root) {
  const k = keeper();
  const reduce = reduced();
  let alive = true;
  k.add(() => { alive = false; });
  const $ = (id) => root.querySelector("#" + id);
  const hero = root.querySelector(".hero"), map = $("map"), navBar = root.querySelector(".navBar");
  if (!hero || !map) { root.classList.remove("boot"); return k.stop; }
  const pcEls = [...map.querySelectorAll(".pc")];

  /* ---------- in sight or not ---------- */
  let seen = true;
  const wakers = new Set();
  const wake = () => { wakers.forEach((f) => f()); wakers.clear(); };
  k.add(wake);
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; if (seen) wake(); });
    io.observe(hero); k.add(() => io.disconnect());
  }
  // a step's pause; out of sight there is none, so the run goes straight to its end
  const rest = (ms) => (seen ? wait(ms) : Promise.resolve());
  // the pause before the next run; out of sight it lasts until the hero is seen again
  const hold = async (ms) => { await wait(ms); while (alive && !seen) await new Promise((r) => wakers.add(r)); };

  /* ---------- the threads ---------- */
  let flow = null;
  const cvs = $("flow");
  if (cvs && typeof cvs.getContext === "function" && cvs.getContext("2d")) {
    try {
      flow = startThreads({ host: hero, cvs, focus: map, lands: pcEls, tall: true,
        quiet: [["#headline", 30, 0.64], [".lede", 24, 0.66], [".actions", 22, 0.6], [".brand", 14, 0.5, navBar], [".links", 14, 0.5, navBar],
          [".sTop", 10, 0.5], [".colLbl", 8, 0.5], [".sfField", 22, 0.4], [".sfBar", 16, 0.58]] });
      k.add(() => flow.destroy());
    } catch { flow = null; }
  }
  const pulse = (side, i) => { if (flow) flow.pulse(side, i); };

  /* ---------- headline: reveal-copy, then one shine ---------- */
  const h1 = $("headline"), hv = h1 && h1.querySelector(".hv");
  const chars = hv ? [...hv.querySelectorAll(".c")] : [];
  if (hv && !reduce) hv.classList.add("pre");
  const timers = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); };
  k.add(() => timers.forEach(clearTimeout));
  const shineEl = h1 && h1.querySelector(".shine"), sb = shineEl && shineEl.querySelector(".sb"), copy = shineEl && shineEl.querySelector(".sCopy");
  // A 60% band skewed -20deg moves from left -60% to 160% over 1s. Inside it, a copy of the headline in the shine colour
  // is counter-moved so it stays registered on the real letters: only the glyphs light up.
  function shine() {
    if (!alive || !shineEl || !sb || !copy || !hv) return;
    const W = hv.offsetWidth, H = hv.offsetHeight;
    copy.style.width = W + "px"; copy.style.height = H + "px";
    shineEl.classList.remove("gone");
    const end = () => shineEl.classList.add("gone");
    const o = { duration: 1000, easing: "linear" };
    const dir = getComputedStyle(h1).direction === "rtl" ? -1 : 1;
    sb.animate([{ transform: `translateX(${-0.6 * W * dir}px) skewX(-20deg)` }, { transform: `translateX(${1.6 * W * dir}px) skewX(-20deg)` }], o);
    const a = copy.animate([{ transform: `skewX(20deg) translateX(${0.6 * W * dir}px)` }, { transform: `skewX(20deg) translateX(${-1.6 * W * dir}px)` }], o);
    a.finished.then(end, end);
  }
  function revealHeadline() {
    if (!hv) return;
    hv.classList.remove("pre");
    if (reduce) return;
    const STAGGER = 30;
    chars.forEach((c, i) => {
      const delay = i * STAGGER;
      c.animate([{ transform: "translateY(12px) scale(.5)" }, { transform: "none" }],
        { duration: SP_REVEAL.duration, easing: SP_REVEAL.easing, delay, fill: "backwards" });
      c.animate([{ opacity: 0, filter: "blur(4px)" }, { opacity: 1, filter: "blur(0px)" }],
        { duration: 360, easing: "ease-out", delay, fill: "backwards" });
    });
    // The shine starts 0.35s after the last letter has settled.
    later(shine, (chars.length - 1) * STAGGER + 620 + 350);
  }

  /* ---------- the sorting field ---------- */
  const sort = startSort(root, reduce, () => alive, () => seen);
  k.add(sort.stop);

  /* ---------- the map fills in ---------- */
  const stepBox = $("step"), ansTyped = $("ansTyped"), ansText = $("ansText"), sureEl = $("sure");
  const caret = ansTyped && ansTyped.querySelector(".caret");
  const leafEls = [...map.querySelectorAll(".leaf")], starEl = map.querySelector(".star");
  const ANSWER = ansText ? ansText.textContent : "";
  const STEPS = (() => { try { return JSON.parse(map.dataset.steps || "[]"); } catch { return []; } })();
  let runId = 0, engaged = false;
  k.add(() => { runId++; });
  const live = (id) => alive && id === runId;

  /* Connectors: the question to each path, and a path to each open item it left behind. They draw by dash offset. */
  const wiresSvg = $("wires"), mapBody = $("mapBody"), qCard = $("qCard");
  const wirePaths = wiresSvg ? [...wiresSvg.querySelectorAll("path")] : [];
  const wires = [...pcEls.map((to) => ({ from: qCard, to, drawn: true })),
    ...leafEls.map((to) => ({ from: pcEls[+to.dataset.path], to, drawn: true }))];
  function layoutWires() {
    if (!wiresSvg || !mapBody) return;
    const b = mapBody.getBoundingClientRect();
    wiresSvg.setAttribute("viewBox", `0 0 ${b.width} ${b.height}`);
    let n = 0;
    const rtl = getComputedStyle(mapBody).direction === "rtl";
    for (const w of wires) {
      const path = wirePaths[n++]; if (!path || !w.from || !w.to) continue;
      const f = w.from.getBoundingClientRect(), t = w.to.getBoundingClientRect();
      const x1 = (rtl ? f.left : f.right) - b.left, y1 = f.top + f.height / 2 - b.top;
      const x2 = (rtl ? t.right : t.left) - b.left, y2 = t.top + Math.min(t.height / 2, 24) - b.top;
      const dx = (rtl ? -1 : 1) * Math.max(12, Math.abs(x2 - x1) / 2);
      path.setAttribute("d", `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`);
      const len = path.getTotalLength();
      path.style.transition = "none";
      path.style.strokeDasharray = len;
      path.style.strokeDashoffset = w.drawn ? 0 : len;
      w.el = path; w.len = len;
    }
    wiresSvg.getBoundingClientRect();
    for (const w of wires) if (w.el) w.el.style.transition = "";
  }
  const draw = (w, on) => { if (!w) return; w.drawn = on; if (w.el) w.el.style.strokeDashoffset = on ? 0 : w.len; };
  if (mapBody && "ResizeObserver" in window) {
    const wro = new ResizeObserver(layoutWires);
    wro.observe(mapBody); k.add(() => wro.disconnect());
  }

  // How solid the map's ground is over the threads: thin while the map is empty, thicker as the paths are argued.
  const setVeil = (v) => map.style.setProperty("--veil", v);
  const setRing = (li, part) => { const r = li.querySelector(".ring"); if (r) r.style.setProperty("--ro", (37.7 * (1 - part)).toFixed(2)); };
  function hideMap() {
    pcEls.forEach((li) => {
      li.classList.remove("looking", "arguing", "checking", "settled"); li.classList.add("off");
      const box = li.querySelector(".trustBox"); // its first slot is the "Looking into it" tag, its second the trust word
      if (box) { clearSlots(box); box.firstElementChild.classList.remove("gone"); }
      setRing(li, 0);
    });
    leafEls.forEach((l) => l.classList.add("off"));
    if (starEl) starEl.classList.add("off");
    wires.forEach((w) => draw(w, false));
    if (ansText) ansText.textContent = "";
    if (caret) caret.classList.add("gone");
    if (sureEl) sureEl.classList.add("off");
    if (stepBox) clearSlots(stepBox);
    setVeil(0.46);
    sort.reset();
  }
  async function fadeOutMap() {
    const els = [map.querySelector(".paths"), wiresSvg, ...leafEls, map.querySelector(".aTxt"), sureEl, sort.layer].filter(Boolean);
    const anims = els.map((e) => e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: "ease-out", fill: "forwards" }));
    await Promise.all(anims.map((a) => a.finished.catch(() => {})));
    hideMap();
    anims.forEach((a) => a.cancel());
  }
  function arrive(i) {
    const li = pcEls[i];
    li.classList.remove("off"); li.classList.add("looking");
    enter(li, { y: 14, blur: 4, sp: SP_ARRIVE, fade: 320 });
    setRing(li, 1 / 3);
    draw(wires[i], true);
  }
  function argue(i) {
    pcEls[i].classList.add("arguing"); setRing(pcEls[i], 2 / 3);
    pulse(0, i);
    later(() => pulse(1, i), 170);
  }
  function settle(i) {
    const li = pcEls[i], box = li.querySelector(".trustBox");
    li.classList.remove("looking"); li.classList.add("settled");
    if (box) roll(box, li.dataset.word || "", "tw " + (li.dataset.cls || ""));
  }
  function sprout(j) {
    const l = leafEls[j];
    l.classList.remove("off");
    enter(l, { y: 10, blur: 3, sp: SP_ARRIVE, fade: 300 });
    draw(wires[pcEls.length + j], true);
  }
  function popStar() {
    if (!starEl) return;
    starEl.classList.remove("off");
    starEl.animate([{ transform: "translateY(-14px) scale(.5)" }, { transform: "none" }], { duration: SP_ARRIVE.duration, easing: SP_ARRIVE.easing });
    starEl.animate([{ opacity: 0, filter: "blur(3px)" }, { opacity: 1, filter: "blur(0px)" }], { duration: 240, easing: "ease-out" });
  }
  async function typeAnswer(id) {
    if (!ansText) return true;
    ansText.textContent = "";
    if (caret) caret.classList.remove("gone");
    const letters = [...ANSWER];
    let n = 0;
    for (const ch of letters) {
      if (!live(id)) return false;
      ansText.textContent += ch;
      sort.to(0.8 + 0.2 * (++n / letters.length), 90); // the last marks land as the last words are written
      await rest(ch === "," ? 120 : 12 + Math.random() * 10);
    }
    if (caret) caret.classList.add("gone");
    return true;
  }
  const stepRoll = (n) => { if (stepBox) roll(stepBox, STEPS[n] || "", "st"); };
  // The sorting field runs on the same clock: sort.to(progress, time) is called at each step with that step's length.
  async function runCycle(first) {
    const id = ++runId, n = pcEls.length;
    const t0 = performance.now();
    if (!first) { await fadeOutMap(); if (!live(id)) return; }
    sort.appear();
    await rest(first ? 1250 : 700); if (!live(id)) return;
    stepRoll(0);
    sort.to(0.06, 1200);
    for (let i = 0; i < n; i++) { arrive(i); await rest(170); if (!live(id)) return; }
    setVeil(0.54);
    await rest(520); if (!live(id)) return;
    stepRoll(1);
    sort.to(0.3, 2020);
    for (let i = 0; i < n; i++) { argue(i); await rest(430); if (!live(id)) return; }
    setVeil(0.6);
    await rest(300); if (!live(id)) return;
    stepRoll(2);
    sort.to(0.42, 800);
    pcEls.forEach((li) => { li.classList.add("checking"); setRing(li, 1); });
    await rest(800); if (!live(id)) return;
    sort.to(0.62, 1200);
    for (let i = 0; i < n; i++) { settle(i); await rest(300); if (!live(id)) return; }
    setVeil(0.66);
    sort.to(0.78, 1160);
    for (let j = 0; j < leafEls.length; j++) { sprout(j); await rest(260); if (!live(id)) return; }
    popStar();
    await rest(380); if (!live(id)) return;
    stepRoll(3);
    sort.to(0.8, 250);
    await rest(250);
    if (!(await typeAnswer(id))) return;
    sort.to(1, 160);
    if (sureEl) { sureEl.classList.remove("off"); enter(sureEl, { y: 6, blur: 2, fade: 300 }); }
    setVeil(0.7);
    await rest(500); if (!live(id)) return;
    if (stepBox) roll(stepBox, "", "st");
    // Loop about every 14s, but only until the visitor has done something on the page.
    await hold(Math.max(3500, 14000 - (performance.now() - t0)));
    if (live(id) && !engaged) runCycle(false);
  }
  ["pointerdown", "wheel", "touchstart"].forEach((ev) => k.on(window, ev, () => { engaged = true; }, { passive: true, capture: true }));

  /* ---------- boot ---------- */
  if (!reduce) hideMap();
  // the markup drew the finished map and headline until here (the root's "boot" holds them out of sight)
  root.classList.remove("boot");
  const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  Promise.race([fontsReady, wait(900)]).then(() => {
    if (!alive) return;
    layoutWires(); sort.relayout();
    revealHeadline();
    if (!reduce) runCycle(true);
  });
  return k.stop;
}

/*
 * The sorting field (the Sorting field draft, without its slider): every point the AIs argued, sorted while the map
 * fills in. Each mark starts where it was argued, loses its neutral cover as it is checked, and flies to its place in
 * the four-part trust bar, whose counts roll up digit by digit as marks land (Watermelon number-flow). The four ringed
 * marks are example points: point at one, or focus it, to read it.
 */
function startSort(root, reduce, isAlive, isSeen = () => true) {
  const k = keeper();
  const $ = (id) => root.querySelector("#" + id);
  const sorter = $("sorter"), field = $("sfField"), layer = $("sfMarks"), bar = $("sfBar");
  const none = { to() {}, reset() {}, appear() {}, relayout() {}, layer: null, stop: k.stop };
  if (!sorter || !field || !layer || !bar) return none;
  const cap = sorter.querySelector(".sfCap");
  const tip = $("sfTip"), tipText = $("sfTipText"), tipStance = $("sfTipStance"), tipRoll = $("sfTipRoll");
  const ORDER = ["sure", "case", "argued", "failed"];
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const cubicInOut = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const SP_IN = spring(300, 22);
  const pointsSay = bar.dataset.points || "{count}";

  /* ---------- the marks: in the markup the four example points first (data-at: where each starts), then the rest in
     the order the design's seeded shuffle left them (components/landing/cards.ts markPool); each mark's jitter is drawn
     from the same generator, which the shuffle has moved on by one draw for every mark but the first ---------- */
  const markEls = [...layer.children], marks = [];
  const examples = markEls.filter((el) => el.dataset.at).length;
  const R0 = seeded(20261127);
  for (let i = markEls.length - examples - 1; i > 0; i--) R0();
  markEls.forEach((el, i) => {
    const c = el.firstElementChild, n = c && c.firstElementChild;
    const trust = el.dataset.trust || "sure", ex = el.dataset.at ? i : -1;
    const at = ex >= 0 ? el.dataset.at.split(",").map(Number) : null;
    marks.push({ el, c, n, trust, ex, at, half: ex >= 0 ? 14 : 4, j1: R0(), j2: R0(), sx: 0, sy: 0, tx: 0, ty: 0, cx: 0, cy: 0, d: 0, nx: 0, ny: 0, arc: 0, nOp: -1, l: -1 });
  });
  const counts = { sure: 0, case: 0, argued: 0, failed: 0 };
  marks.forEach((m) => { counts[m.trust]++; });

  /* ---------- Watermelon number-flow: each digit rolls on its own ---------- */
  const segs = {}, shown = {};
  bar.querySelectorAll(".sfSeg").forEach((li) => { segs[li.dataset.b] = { grid: li.querySelector(".sfGrid"), count: li.querySelector(".sfCount") }; });
  function setCount(b, n) {
    if (!segs[b] || shown[b] === n) return; shown[b] = n;
    const el = segs[b].count, strips = el.querySelectorAll(".sfStrip");
    const tens = n < 10 ? 0 : Math.floor(n / 10) + 1, ones = n % 10;
    if (strips[0]) strips[0].style.transform = `translateY(${-tens * 1.2}em)`;
    if (strips[1]) strips[1].style.transform = `translateY(${-ones * 1.2}em)`;
    const sr = el.querySelector(".sr"); if (sr) sr.textContent = pointsSay.replace("{count}", String(n));
  }

  /* ---------- layout: scattered spots in the field, slots above the bar ---------- */
  const CELL = 11, SIZE = 8, DMAX = 0.35;
  let fieldX = 0, fieldW = 1;
  function layout() {
    const sr = sorter.getBoundingClientRect(), fr = field.getBoundingClientRect(), cr = cap ? cap.getBoundingClientRect() : fr;
    const fx = fr.left - sr.left, fy = fr.top - sr.top, fw = fr.width, fh = fr.height, pad = 14;
    fieldX = fx; fieldW = Math.max(1, fw);
    // keep marks off the caption where it sits in the field's corner
    const keep = cap && cr.bottom > fr.top + 1 ? { r: cr.right - sr.left + 12, b: cr.bottom - sr.top + 8 } : null;
    const R = seeded(4242), pts = [];
    const minD = Math.max(9, Math.sqrt((fw * fh) / Math.max(1, marks.length)) * 0.62);
    marks.forEach((m) => {
      let x, y;
      if (m.at) { x = fx + pad + m.at[0] * (fw - 2 * pad); y = fy + pad + m.at[1] * (fh - 2 * pad); }
      else {
        let best = null, bestD = -1;
        for (let a = 0; a < 40; a++) {
          const cx = fx + pad + R() * (fw - 2 * pad), cy = fy + pad + R() * (fh - 2 * pad);
          if (keep && cx < keep.r && cy < keep.b) continue;
          let dmin = 1e9;
          for (const p of pts) { const d = Math.hypot(p[0] - cx, p[1] - cy) - (p[2] ? 18 : 0); if (d < dmin) dmin = d; }
          if (dmin >= minD) { best = [cx, cy]; break; }
          if (dmin > bestD) { bestD = dmin; best = [cx, cy]; }
        }
        [x, y] = best || [fx + fw / 2, fy + fh / 2];
      }
      pts.push([x, y, m.ex >= 0]);
      m.sx = x; m.sy = y;
    });
    // one shared grid height so the four buckets line up
    let rows = 1;
    ORDER.forEach((b) => { if (!segs[b]) return; const w = segs[b].grid.getBoundingClientRect().width; const cols = Math.max(1, Math.floor((w + CELL - SIZE) / CELL)); rows = Math.max(rows, Math.ceil(counts[b] / cols)); });
    bar.style.setProperty("--gh", (rows * CELL - (CELL - SIZE)) + "px");
    const rtl = getComputedStyle(bar).direction === "rtl";
    ORDER.forEach((b) => {
      if (!segs[b]) return;
      const g = segs[b].grid.getBoundingClientRect(), gx = (rtl ? g.right : g.left) - sr.left, gy = g.top - sr.top;
      marks.filter((m) => m.trust === b).sort((p, q) => rtl ? q.sx - p.sx : p.sx - q.sx)
        .forEach((m, i) => { m.tx = gx + (rtl ? -1 : 1) * (Math.floor(i / rows) * CELL + SIZE / 2); m.ty = gy + (i % rows) * CELL + SIZE / 2; });
    });
    marks.forEach((m) => {
      const dx = m.tx - m.sx, dy = m.ty - m.sy, len = Math.hypot(dx, dy) || 1;
      m.nx = -dy / len; m.ny = dx / len;
      m.arc = (m.j2 - 0.5) * 2 * Math.min(44, len * 0.16);
      m.d = clamp(((m.sx - fx) / Math.max(1, fw)) * 0.22 + m.j1 * 0.13, 0, DMAX); // left to right, a little ragged
    });
  }

  /* ---------- the sort at progress p: 0 is scattered, 1 is every mark in the bar ---------- */
  function place(p) {
    const got = { sure: 0, case: 0, argued: 0, failed: 0 };
    for (const m of marks) {
      const l = clamp((p - m.d) / (1 - DMAX));
      if (l >= 0.999) got[m.trust]++;
      // most marks stand still on most frames (not yet off: 0, or already in the bar: 1): only one that moved is placed
      if (l === m.l) continue;
      m.l = l;
      const e = cubicInOut(l), bow = Math.sin(Math.PI * e) * m.arc;
      const x = m.sx + (m.tx - m.sx) * e + m.nx * bow, y = m.sy + (m.ty - m.sy) * e + m.ny * bow;
      m.cx = x; m.cy = y;
      m.el.style.transform = `translate(${(x - m.half).toFixed(1)}px,${(y - m.half).toFixed(1)}px)`;
      const nOp = +(1 - clamp((l - 0.2) / 0.5)).toFixed(3);
      if (nOp !== m.nOp && m.n) { m.n.style.opacity = nOp; m.nOp = nOp; }
    }
    ORDER.forEach((b) => setCount(b, got[b]));
    placeTip();
  }
  // The marks are placed 60 times a second or so whatever the screen: a faster screen shows a place twice rather than
  // doubling the work (STEP_MS: a frame sooner than this after the last placing is left as it is; 9 keeps clear of
  // the 8.3ms of a 120Hz screen and the 10ms of a 100Hz one). Out of sight the
  // marks go straight to where the step ends and wait there.
  const STEP_MS = 9;
  let P = reduce ? 1 : 0, from = 0, goal = 0, t0 = 0, dur = 0, raf = 0, placedAt = 0;
  function tick(now) {
    if (!isAlive()) { raf = 0; return; }
    if (!isSeen()) { raf = 0; P = goal; place(P); return; }
    const q = dur > 0 ? clamp((now - t0) / dur) : 1;
    if (q >= 1 || now - placedAt >= STEP_MS) { placedAt = now; P = from + (goal - from) * q; place(P); }
    raf = q < 1 ? requestAnimationFrame(tick) : 0;
  }
  function to(p, ms) {
    if (reduce || !ms || !isSeen()) { cancelAnimationFrame(raf); raf = 0; P = p; place(P); return; }
    from = P; goal = p; t0 = performance.now(); dur = ms;
    if (!raf) raf = requestAnimationFrame(tick);
  }
  k.add(() => cancelAnimationFrame(raf));
  function reset() { cancelAnimationFrame(raf); raf = 0; P = 0; place(0); layer.classList.add("off"); closeTip(); }
  function appear() {
    layer.classList.remove("off");
    if (reduce) return;
    marks.forEach((m) => {
      const delay = Math.round(((m.sx - fieldX) / fieldW) * 420 + m.j1 * 160);
      m.c.animate([{ transform: "scale(.5)" }, { transform: "none" }], { duration: SP_IN.duration, easing: SP_IN.easing, delay, fill: "backwards" });
      m.c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: EASE, delay, fill: "backwards" });
    });
  }

  /* ---------- the four example points: the trust word rolls in after a beat of "Checking" ---------- */
  const resolved = new Set();
  let tipFor = null, rollTimer = 0;
  k.add(() => clearTimeout(rollTimer));
  function openTip(m) {
    if (!tip || !tipText || !tipStance || !tipRoll || tipFor === m) return;
    tipFor = m; clearTimeout(rollTimer);
    const d = m.el.dataset;
    tipText.textContent = d.text || "";
    tipStance.textContent = d.stanceWord || "";
    tipStance.className = "sfStance " + (d.stance === "con" ? "con" : "pro");
    const [chk, wordEl] = tipRoll.children; // "Checking", then the trust word
    const rollWord = () => { leave(chk); wordEl.className = "tw " + (d.cls || ""); wordEl.textContent = d.word || ""; show(wordEl); };
    clearSlots(tipRoll);
    if (resolved.has(m.ex) || reduce) { resolved.add(m.ex); rollWord(); }
    else {
      chk.classList.remove("gone");
      rollTimer = setTimeout(() => { resolved.add(m.ex); if (tipFor === m) rollWord(); }, 650);
    }
    tip.classList.remove("gone");
    placeTip();
    if (!reduce) tip.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: EASE });
  }
  function closeTip(m) { if (!tip || (m && tipFor !== m)) return; tipFor = null; tip.classList.add("gone"); }
  function placeTip() {
    if (!tip || !tipFor || tip.classList.contains("gone")) return;
    const W = sorter.clientWidth, H = sorter.clientHeight, tw = tip.offsetWidth, th = tip.offsetHeight;
    const cx = tipFor.cx, cy = tipFor.cy, gap = 20;
    let left, top;
    if (cx + gap + tw <= W) { left = cx + gap; top = cy - th / 2; }
    else if (cx - gap - tw >= 0) { left = cx - gap - tw; top = cy - th / 2; }
    else { left = clamp(cx - tw / 2, 0, Math.max(0, W - tw)); top = cy - gap - th; }
    tip.style.transform = `translate(${left.toFixed(1)}px,${Math.min(top, H - th).toFixed(1)}px)`;
  }
  marks.filter((m) => m.ex >= 0).forEach((m) => {
    k.on(m.el, "pointerenter", () => openTip(m));
    k.on(m.el, "pointerleave", () => { if (document.activeElement !== m.el) closeTip(m); });
    k.on(m.el, "focus", () => openTip(m));
    k.on(m.el, "blur", () => closeTip(m));
    k.on(m.el, "keydown", (e) => { if (e.key === "Escape") closeTip(m); });
  });

  let rq = 0;
  // the spots and the slots have moved: every mark is placed again, standing still or not
  const relayout = () => { layout(); for (const m of marks) m.l = -1; place(P); };
  if ("ResizeObserver" in window) {
    const sro = new ResizeObserver(() => { cancelAnimationFrame(rq); rq = requestAnimationFrame(relayout); });
    sro.observe(sorter); k.add(() => { sro.disconnect(); cancelAnimationFrame(rq); });
  }
  relayout();
  if (reduce) layer.classList.remove("off");
  return { to, reset, appear, relayout, layer, stop: k.stop };
}
