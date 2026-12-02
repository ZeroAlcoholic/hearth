/**
 * Decides what a fullscreen exit means when the page did not ask for it.
 *
 * Browsers only allow re-entering fullscreen from a user gesture, so the best the page can do after an
 * involuntary exit is to restore on the next touch. The question is whether the exit was involuntary.
 *
 * On a touch display the page's own fullscreen button is the deliberate way out, so every other exit is
 * treated as involuntary. Guessing from "the user touched the screen recently" is wrong there: people
 * touch the screen all the time, and an exit caused by the system right after a touch would switch the
 * restore off for good.
 *
 * With a mouse and keyboard, Esc is a deliberate exit and the page never sees that key, so recent input
 * is the only available hint.
 */

export const DELIBERATE_EXIT_WINDOW_MS = 3000;

export function shouldRestoreFullscreen(input) {
  if (input.isTouchSession) return true;
  return input.msSinceInput > DELIBERATE_EXIT_WINDOW_MS;
}
