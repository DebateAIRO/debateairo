/*
 * The debate page's shape as grey bars, with no words: nothing in it can be false for the debate that arrives, whatever
 * its state (finished, running, failed, or not there at all). Drawn while the page is read (DebateLoadingView).
 */

/**
 * The answer's tray before its text is known: grey bars on the tray itself. The dark slab is not drawn here: the page's
 * own slab fades in from nothing, so a dark one before it would go dark, light and dark again, and before a failed debate
 * or an id that is not there it would be a dark block that comes and goes. It keeps the room a story takes, so what
 * follows the answer starts below the screen's foot, where it is once the story is drawn.
 */
function AnswerOutline() {
  return (
    <div className="tray" aria-hidden="true" data-answer-outline="true">
      <div className="trayTop"><span className="sk cl-sk" style={{ height: 16, width: 168 }} /></div>
      <div className="cl-ans cl-skAns">
        <div className="stack g12">
          <span className="sk cl-sk" style={{ height: 22, width: "82%" }} />
          <span className="sk cl-sk" style={{ height: 22, width: "58%" }} />
          <span className="sk cl-sk" style={{ height: 12, width: "90%" }} />
          <span className="sk cl-sk" style={{ height: 12, width: "74%" }} />
        </div>
        <div className="stack g12">
          <span className="sk cl-sk" style={{ height: 12, width: "90%" }} />
          <span className="sk cl-sk" style={{ height: 12, width: "74%" }} />
          <span className="sk cl-sk" style={{ height: 12, width: "46%" }} />
        </div>
      </div>
    </div>
  );
}

/** The whole page while it is read: the head row (the question, its state) and the answer's tray. */
export function DebateOutline() {
  return (
    <div className="main wide cl-page" aria-busy="true" data-debate-loading="true">
      <div className="cl-head" aria-hidden="true">
        <div className="stack g12">
          <span className="sk cl-sk" style={{ height: 36, width: "54%" }} />
          <span className="sk cl-sk" style={{ height: 14, width: "30%" }} />
        </div>
      </div>
      <AnswerOutline />
    </div>
  );
}
