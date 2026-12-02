/**
 * Detects a frame loop that stopped while the page is visible (for example a missed "visible" event
 * after the panel woke up, which leaves the loop unscheduled).
 *
 * The caller only restarts the loop. It must not reload on this signal: a panel that is switched off
 * can stay "visible" with no frames, and a reload there would cost the sound for no gain.
 */
export function createFrameHeartbeat(stallMs) {
  let lastBeatMs = -1;
  let reported = false;
  return {
    beat(nowMs) {
      lastBeatMs = nowMs;
      reported = false;
    },
    /** Returns 'ok', 'stalled' (once per stall) or 'still-stalled'. Hidden time never counts. */
    check(nowMs, hidden) {
      if (hidden || lastBeatMs < 0) {
        lastBeatMs = nowMs;
        return 'ok';
      }
      if (nowMs - lastBeatMs < stallMs) return 'ok';
      if (reported) return 'still-stalled';
      reported = true;
      return 'stalled';
    }
  };
}
