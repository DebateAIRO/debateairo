/*
 * The grey outline of a public debate's page, in the page's own shape (flicker check, 1 Jan 2027: the outline was still the earlier page's,
 * a short title, a white box and three rows, so every block jumped when the debate arrived). The same blocks in the same order, at the
 * heights they most often have at each width: the question, the byline and the AI notice; the answer's dark slab in its tray; the totals
 * line with the report's button, and the two buttons at the end side; the map with its panel. The blocks wear the page's own classes, so
 * their widths, gaps and colours follow the page's at every width and in both themes; only the heights are the outline's own
 * (18-public-help.css, .pd-sk…). No words, no spinner, no movement.
 *
 * Drawn by the route's loading file while the server reads the debate, and by the page itself over a page it reads again before showing
 * it (PublicDebatePageClient.tsx, .pd-first). A plain component with no state, so both a server file and a browser one can draw it.
 */

/** A grey bar standing in for words not there yet (the design's `.sk`). */
function Bar({ h, w, cls }: Readonly<{ h?: number; w?: string; cls?: string }>) {
  return <div className={cls === undefined ? "sk pd-sk" : `sk pd-sk ${cls}`} style={{ ...(h === undefined ? {} : { height: h }), ...(w === undefined ? {} : { width: w }) }} />;
}

/** An empty card of the map, as the owner's own map outline draws it (V4LoadingOutline.tsx). */
function Card({ w }: Readonly<{ w: string }>) {
  return <div className="mp-ghost pd-skCard"><Bar h={14} w="40%" /><Bar h={18} w={w} /><Bar h={8} w="100%" /></div>;
}

/** `room`: how tall the page it stands for is known to be, where a reader comes back to it scrolled down. */
export function PublicDebateOutline({ room }: Readonly<{ room?: number }>) {
  return (
    <div className="main wide" aria-busy="true" data-public-loading {...(room === undefined ? {} : { style: { minHeight: room } })}>
      <div className="pd-wrap pd-skPage" aria-hidden="true">
        <div className="stack g16 pd-skHead">
          <div className="stack g12">
            <div className="pd-skLines pd-skTitle"><Bar /><Bar w="62%" /></div>
            <div className="pd-skBy"><Bar cls="pd-skTile" /><Bar h={14} cls="pd-skByText" /><Bar cls="pd-skTag" /></div>
          </div>
          <div className="pd-skLines pd-skNote"><Bar h={14} w="100%" /><Bar h={14} w="100%" /><Bar h={14} w="58%" /></div>
        </div>
        <div className="pd-wrap">
          <div className="tray mp-answer pd-skAnswer">
            <div className="slab mp-ans pd-skSlab">
              <div className="mp-ansL"><Bar h={20} w="150px" /><Bar h={34} w="94%" /><Bar h={34} w="80%" /><Bar h={34} w="56%" /><Bar h={14} w="88%" /><Bar h={14} w="64%" /></div>
              <div className="mp-ansR"><Bar h={14} w="72%" /><Bar h={10} w="100%" /><Bar h={14} w="48%" /><Bar h={14} w="84%" /><Bar h={14} w="66%" /></div>
            </div>
          </div>
          <div className="pd-head">
            <div className="stack g12">
              <div className="pd-skLines pd-skTotals"><Bar h={14} w="100%" /><Bar h={14} w="100%" /><Bar h={14} w="46%" /></div>
              <Bar cls="pd-skBtn" w="168px" />
            </div>
            <div className="pd-acts"><Bar cls="pd-skBtn" w="113px" /><Bar cls="pd-skBtn" w="165px" /></div>
          </div>
          <div className="stack g16">
            <Bar h={25} w="70px" />
            <div className="mp-cols">
              <div className="pd-skMap">
                <div className="stack g12"><Card w="86%" /></div>
                <div className="stack g12"><Card w="72%" /><Card w="90%" /><Card w="64%" /><Card w="80%" /><Card w="68%" /></div>
                <div className="stack g12"><Card w="78%" /><Card w="60%" /><Card w="88%" /><Card w="70%" /><Card w="82%" /></div>
              </div>
              <div className="stack g12 pd-skPanel">
                <Bar h={14} w="96px" /><Bar h={24} w="92%" /><Bar h={24} w="60%" />
                <Bar h={20} w="180px" cls="pd-skPanelH" />
                <div className="mp-ghost pd-skCard"><Bar h={14} w="34%" /><Bar h={16} w="90%" /></div>
                <div className="mp-ghost pd-skCard"><Bar h={14} w="46%" /><Bar h={16} w="78%" /></div>
                <div className="mp-ghost pd-skCard"><Bar h={14} w="40%" /><Bar h={16} w="84%" /></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
