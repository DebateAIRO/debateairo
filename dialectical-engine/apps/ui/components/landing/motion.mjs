/*
 * The landing page's motion, ported from the design (build/landing/hero.js and page.js): the headline's reveal and its
 * shine, the threads behind the hero, the closing section's threads, the two "Ask a question" buttons, the plan sizes,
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
const SP_ARRIVE = spring(200, 14);   // a section entering the viewport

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
/* Ignore stale button label animations after a second interaction. */
const tokens = new WeakMap();
const bump = (el) => { const t = (tokens.get(el) || 0) + 1; tokens.set(el, t); return t; };
export function setSprings(root) {
  root.style.setProperty("--roll", SP_ROLL.easing);
  root.style.setProperty("--roll-d", SP_ROLL.duration + "ms");
  return () => {};
}

/**
 * The page's own links scroll smoothly (landing.css, html:has(.de.scrolls)), but only once the page has loaded. A page opened at
 * one of its parts, as the place form's "/?country=…#pricing" is, stands at that part from its first paint. With smooth scrolling
 * on from the start the browser painted the top of the page and then ran down all of it to the plans.
 */
export function startSmooth(root) {
  const k = keeper();
  let timer = 0;
  const on = () => root.classList.add("scrolls");
  // A moment after the load: the browser goes to the address's part once more as the load ends.
  if (document.readyState === "complete") on();
  else k.on(window, "load", () => { timer = setTimeout(on, 50); }, { once: true });
  k.add(() => { clearTimeout(timer); root.classList.remove("scrolls"); });
  return k.stop;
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
  // The radios follow the size the page shows (data-plan). Coming back to the page, the browser sets them as the person left
  // them, after this has run and without a change: the radio then said Max under a page showing Pro. So they follow once more
  // when the page is shown.
  const sizes = [...plans.querySelectorAll(".tileIn")];
  const follow = () => sizes.forEach((inp) => { inp.checked = inp.value === plans.dataset.plan; });
  follow();
  k.on(window, "pageshow", follow);
  sizes.forEach((inp) => {
    const pick = () => {
      if (!inp.checked || plans.dataset.plan === inp.value) return;
      // A keyboard pick measures here, before the new size changes any style.
      const at = inp.value === "max" && !pressed ? measure(null) : null;
      plans.dataset.plan = inp.value;
      if (inp.value !== "max") { stopPlaying(); pressed = null; return; }
      if (reduced()) return;
      if (at) pressed = at;
      celebrate();
    };
    k.on(inp, "change", pick);
    // A radio that is already checked fires no change. Should it ever disagree with the page, the press still picks its size.
    k.on(inp, "click", pick);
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

/** The threads and headline stay independent of the reader-controlled argument map. */
export function startHero(root) {
  const k = keeper();
  const reduce = reduced();
  let alive = true;
  k.add(() => { alive = false; });
  const $ = (id) => root.querySelector("#" + id);
  const hero = root.querySelector(".hero"), map = $("map"), navBar = root.querySelector(".navBar");
  if (!hero || !map) { root.classList.remove("boot"); return k.stop; }
  /* ---------- the threads ---------- */
  const cvs = $("flow");
  if (cvs && typeof cvs.getContext === "function" && cvs.getContext("2d")) {
    try {
      const flow = startThreads({ host: hero, cvs, focus: map, tall: true,
        quiet: [["#headline", 30, 0.64], [".lede", 24, 0.66], [".actions", 22, 0.6],
          [".brand", 14, 0.5, navBar], [".links", 14, 0.5, navBar]] });
      k.add(() => flow.destroy());
    } catch { /* The headline and map work without a canvas. */ }
  }

  /* ---------- headline: reveal-copy, then one shine ---------- */
  const h1 = $("headline"), hv = h1 && h1.querySelector(".hv");
  const chars = hv ? [...hv.querySelectorAll(".c")] : [];
  // The page shows the headline by itself 2.5s after its first paint, for a browser this script never reaches (landing.css, .de.boot).
  // On a slow phone the script starts later than that and finds the headline on the screen: then it stays there, whole. Hiding it to
  // reveal it letter by letter made it show, vanish and come back.
  const shown = !reduce && chars.length > 0 && getComputedStyle(chars[0]).opacity !== "0";
  if (hv && !reduce && !shown) hv.classList.add("pre");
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
    // Already on the screen: only the shine is left to play, once the letters have their font.
    if (shown) { later(shine, 350); return; }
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

  root.classList.remove("boot");
  const fontsReady = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  Promise.race([fontsReady, wait(900)]).then(() => { if (alive) revealHeadline(); });
  return k.stop;
}
