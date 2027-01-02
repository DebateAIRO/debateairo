import { SupportWidget } from "@/components/support/SupportWidget";

/*
 * While the server reads a public debate's report: a plain grey outline of the report page. Without this file the route showed the debate
 * page's outline (../loading.tsx), which is not this page's shape, and being shorter than a window it kept the reader at the place they
 * had scrolled to on the debate page: the router moves to the top of a new page only when that top is out of sight, and on the short
 * outline it was in sight, so the report then opened in its middle (flicker check, 1 Jan 2027).
 * The report's own blocks in its own classes (22-report.css): the side column with the way back and the list of parts, the cover's dark
 * slab in its tray, then the rows of the parts; only the heights are the outline's own (18-public-help.css, .pd-sk…). No words, no
 * spinner, no movement. The Help button is drawn as the report page draws it, so it stays in its place.
 */

/** A grey bar standing in for words not there yet (the design's `.sk`). */
function Bar({ h, w, cls }: Readonly<{ h?: number; w?: string; cls?: string }>) {
  return <div className={cls === undefined ? "sk pd-sk" : `sk pd-sk ${cls}`} style={{ ...(h === undefined ? {} : { height: h }), ...(w === undefined ? {} : { width: w }) }} />;
}

/** One part of the report: its heading at the start side, its text beside it (under it on a phone). */
function Row({ lines }: Readonly<{ lines: readonly string[] }>) {
  return (
    <div className="rp-row rp-ch">
      <Bar h={26} w="min(240px,70%)" />
      <div className="stack g12 pd-skText">{lines.map((w, at) => <Bar key={at} h={14} w={w} />)}</div>
    </div>
  );
}

export default function LoadingPublicReport() {
  return (
    <>
      <div className="main wide" aria-busy="true" data-public-report-loading>
        <div className="side rp-wrap pd-skPage" aria-hidden="true">
          <div className="rp-aside">
            <Bar h={40} w="180px" />
            <div className="rp-toc stack g12"><Bar h={14} w="70%" /><Bar h={14} w="84%" /><Bar h={14} w="62%" /><Bar h={14} w="76%" /><Bar h={14} w="54%" /></div>
          </div>
          <div className="rp-doc">
            <div className="rp-open">
              <div className="tray">
                <div className="slab rp-cov pd-skCover">
                  <Bar h={14} w="180px" /><Bar h={34} w="92%" /><Bar h={34} w="58%" /><Bar h={14} w="84%" /><Bar h={14} w="66%" /><Bar h={10} w="100%" />
                </div>
              </div>
              <Row lines={["100%", "72%"]} />
            </div>
            <div className="tray rp-hinge">
              <div className="trayTop"><Bar h={25} w="200px" /></div>
              <div className="panel lg rp-hingeIn pd-skHinge"><Bar h={28} w="94%" /><Bar h={28} w="70%" /></div>
            </div>
            <Row lines={["100%", "64%"]} />
            <Row lines={["88%"]} />
            <Row lines={["100%", "80%", "52%"]} />
          </div>
        </div>
      </div>
      <SupportWidget />
    </>
  );
}
