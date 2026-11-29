/**
 * public-f6 (owner screen review, 3 Nov): while the server reads the whole debate, a plain grey outline of the page shows at once: the title, the
 * answer and three path cards. No spinner, no words and no movement; the real page replaces it as soon as the debate arrives. The redesign: the
 * design's grey bars (.sk) in the page's own column, the answer's well and the paths' cards (the site's top bar is the layout's).
 */
export default function LoadingPublicDebate() {
  return (
    <div className="main wide" aria-busy="true" data-public-loading data-no-quota="">
      <div className="pd-wrap" aria-hidden="true">
        <div className="stack g12 pd-skHead">
          <span className="sk pd-sk" style={{ height: 36, width: "54%" }} />
          <span className="sk pd-sk" style={{ height: 14, width: "30%" }} />
        </div>
        <div className="tray pd-skAnswer">
          <div className="panel lg stack g12">
            <span className="sk pd-sk" style={{ height: 28, width: "70%" }} />
            <span className="sk pd-sk" style={{ height: 28, width: "48%" }} />
            <span className="sk pd-sk" style={{ height: 14, width: "62%" }} />
          </div>
        </div>
        <div className="pd-paths">
          {[64, 48, 56].map((width) => (
            <div key={width} className="panel pd-skRow">
              <span className="sk pd-sk" style={{ height: 18, width: `${width}%` }} />
              <span className="sk pd-sk" style={{ height: 14, width: "18%" }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
