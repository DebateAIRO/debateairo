"use client";

import { useEffect, useRef, useState, type JSX } from "react";
import { I } from "@/components/ui/kit";
import type { MapCopy } from "./mapCopy";
import { RushHour } from "./RushHour";

const tourDelay = 6000;
type Tour = "idle" | "running" | "paused";

function RouteIcon({ route }: { route: MapCopy["branches"][number]["id"] }): JSX.Element {
  if (route === "case") return <I.map />;
  if (route === "failed") return <I.clock />;
  return <svg className="ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <rect x="4" y="2" width="12" height="13" rx="3"/>
    <path d="M4 10h12M7 12.5h1m4 0h1"/>
    {route === "sure" ? <path d="M4 5h12M6 15v3m8-3v3M2 6v3m16-3v3"/> : <path d="M10 2v8M7 15l-3 3m9-3 3 3M5 17h10"/>}
  </svg>;
}

export function ArgumentMap({ copy, locale }: { copy: MapCopy; locale: string }): JSX.Element {
  const { branches, controls } = copy;
  const [selected, setSelected] = useState(0);
  const [tour, setTour] = useState<Tour>("idle");
  const [scenario, setScenario] = useState<"unopened" | "active" | "closed">("unopened");
  const simulating = scenario === "active";
  const detail = useRef<HTMLDivElement>(null);
  const map = useRef<HTMLElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const end = selected === branches.length - 1;

  // A tour is always requested explicitly. Manual navigation cancels it. Leaving
  // the map pauses it until the reader chooses to continue.
  useEffect(() => {
    if (tour !== "running") return;
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const pause = () => setTour("paused");
    const onVisibility = () => { if (document.hidden) pause(); };
    const observer = typeof IntersectionObserver === "undefined" ? null :
      new IntersectionObserver(entries => { if (!entries.at(-1)?.isIntersecting) pause(); });
    if (map.current) observer?.observe(map.current);
    motion?.addEventListener("change", pause);
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setTimeout(() => {
      if (document.hidden || motion?.matches) return pause();
      setSelected(selected + 1);
      if (selected + 1 === branches.length - 1) setTour("idle");
    }, tourDelay);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      motion?.removeEventListener("change", pause);
      observer?.disconnect();
    };
  }, [tour, selected, branches.length]);

  function choose(index: number) {
    setTour("idle");
    setSelected(index);
  }
  function toggleTour() {
    if (tour === "running") return setTour("paused");
    if (tour === "idle") setSelected(0);
    setTour("running");
  }
  function showScenario(open: boolean) {
    setTour("idle");
    setScenario(open ? "active" : "closed");
    requestAnimationFrame(() => {
      const target = open ? map.current?.querySelector<HTMLElement>(".rushTitle") : openButton.current;
      target?.focus({ preventScroll: true });
      if (open) target?.scrollIntoView({ block: "start" });
      else target?.scrollIntoView({ block: "center" });
    });
  }

  return <section id="map" data-landing-example className="argumentMap" ref={map} aria-labelledby="map-question">
    <div className="mapHeader">
      <span className="mapKicker"><I.map />{copy.heading}</span>
      <span className="ex mapExample">{copy.example}</span>
    </div>
    <h2 id="map-question">{copy.title}</h2>
    <div className="mapAnswer">
      <span className="mapKicker">{copy.answerLabel}</span>
      <p id="ansText">{copy.answer}</p>
    </div>
    <div hidden={simulating}>
      <div className="mapLayout">
        <div className="mapRoutes" role="group" aria-label={copy.options}>
          <svg className="mapTracks" aria-hidden="true" viewBox="0 0 44 400" preserveAspectRatio="none">
            {branches.map(({ id }, index) => {
              const y = 50 + index * 100;
              return <path key={id} data-trust={id} className={index === selected ? "chosen" : ""}
                pathLength="1" vectorEffect="non-scaling-stroke" d={`M9 200 C30 200 16 ${y} 44 ${y}`}/>;
            })}
          </svg>
          {branches.map(({ id, label, trust }, index) =>
            <button type="button" className="mapRoute" data-trust={id} key={id}
              aria-pressed={selected === index} aria-controls="map-focus" onClick={() => {
                choose(index);
                // Reveal the explanation above the thumb dock without moving keyboard focus.
                if (window.matchMedia?.("(max-width:759px)").matches) {
                  detail.current?.scrollIntoView({ block: "nearest" });
                }
              }}>
              <RouteIcon route={id}/><span>{label}<small>{trust}</small></span>
            </button>)}
        </div>
        <div ref={detail} className="mapFocus" id="map-focus" aria-live="polite" aria-atomic="true">
          {branches.map(({ id, label, title, body, prompt, question }, index) =>
            <div className="mapDetail" key={id} data-trust={id} aria-hidden={selected !== index}>
              {label !== title && <span className="mapKicker"><RouteIcon route={id}/>{label}</span>}
              <h3>{title}</h3>
              <p>{body}</p>
              <div className="mapOpen"><b>{prompt}</b>{question}</div>
              {id === "case" && controls && <button className="replayGo" type="button" ref={openButton}
                onClick={() => showScenario(true)} onFocus={() => setTour("idle")}>
                {controls.rush.open} <I.right />
              </button>}
            </div>)}
        </div>
      </div>
      {controls && <div className="mapFooter">
        <span className="mapPosition">
          {branches.map(({ id }, index) => <i key={id} aria-hidden="true" className={index <= selected ? "lit" : ""}/>)}
          {selected + 1} / {branches.length}
        </span>
        <button type="button" className="mapTour" onClick={toggleTour}>
          {tour === "running" ? <span aria-hidden="true">Ⅱ</span> : end ? <I.refresh /> : <span aria-hidden="true">▷</span>}
          {tour === "running" ? controls.pause : tour === "paused" ? controls.resume : end ? controls.replay : controls.tour}
        </button>
        <button className="replayGo" type="button" onClick={() => choose(end ? 0 : selected + 1)}>
          {end ? controls.restart : controls.next}{end ? <I.refresh /> : <I.right />}
        </button>
      </div>}
    </div>
    {scenario !== "unopened" && controls && <div hidden={!simulating}>
      <RushHour copy={controls.rush} locale={locale} onBack={() => showScenario(false)}/>
    </div>}
  </section>;
}
