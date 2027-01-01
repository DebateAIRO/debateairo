import { useCallback, useEffect, useState, type RefObject } from "react";

/**
 * Takes the keyboard off a button once what it had opened is gone, for a dialog that closes without a word in front of somebody who did not
 * press it: a dialog gives the keyboard back to its button as it closes. The answer is called together with the change that closes it. The
 * keyboard is let go, not put elsewhere, so that a screen reader says nothing; where it already is elsewhere it stays.
 */
export function useOffTheButton(button: RefObject<HTMLElement | null>): () => void {
  const [times, setTimes] = useState(0);
  useEffect(() => {
    if (times > 0 && button.current !== null && document.activeElement === button.current) button.current.blur();
  }, [times, button]);
  return useCallback(() => { setTimes((before) => before + 1); }, []);
}
