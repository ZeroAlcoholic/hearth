/**
 * Decides how to keep the audio engine alive. It holds no Web Audio objects: the engine feeds it one
 * observation per tick and carries out the action it returns. That keeps the policy testable in Node.
 *
 * Health is judged from three independent signals, because each one misses a real failure mode:
 * - context state (suspended by the browser or the audio sink),
 * - the audio clock (state says "running" but the hardware stream has stopped pulling),
 * - the measured output level (clock advances but a filter or the compressor went silent or NaN).
 *
 * Watching the clock alone cannot see the third case; watching only while unmuted leaves a dead context
 * undetected until the user unmutes, which is why supervision continues while muted.
 *
 * Rebuilds back off, so a sink that stays dead costs a rebuild a minute, not one every few seconds.
 */

export const SUPERVISOR_DEFAULTS = {
  stallMs: 2500,          // frozen clock for this long -> soft kick, then again -> rebuild
  fastStallMs: 400,       // after an unmute / explicit request: skip the kick, decide quickly
  unhealthyMs: 450,       // frozen clock for this long -> stop scheduling one-shots
  silentMs: 6000,         // unmuted, clock fine, but no output for this long -> rebuild
  silentPeak: 1e-5,
  resumeEveryMs: 2000,
  stuckSuspendedMs: 5000, // not running this long despite resume attempts -> a touch rebuilds instead
  maxObserveGapMs: 3000,  // longer gap between observations = the page itself was frozen
  forcedRebuildMinMs: 1000,
  rebuildBackoffMs: [0, 3000, 8000, 20000, 60000],
  healthyResetMs: 30000
};

const NONE = { action: 'none', reason: '' };

export class AudioSupervisor {
  constructor(cfg) {
    this.cfg = Object.assign({}, SUPERVISOR_DEFAULTS, cfg || {});
    this.clockHealthy = true;
    this.rebuildCount = 0;
    this._backoffIdx = 0;
    this._lastRebuildMs = -Infinity;
    this._lastResumeMs = -Infinity;
    this._lastAudioTime = -1;
    this._lastAdvanceMs = -1;
    this._lastSoundMs = -1;
    this._kicked = false;
    this._kickAtMs = 0;
    this._fast = false;
    this._healthySinceMs = -1;
    this._lastObserveMs = -1;
    this._notRunningSinceMs = -1;
  }

  /** The next stalled-clock decision uses the short window and goes straight to a rebuild. */
  requestFastCheck() {
    this._fast = true;
  }

  /** The engine calls this after every rebuild attempt, successful or not, so failures back off too. */
  noteRebuild(nowMs) {
    this.rebuildCount++;
    this._lastRebuildMs = nowMs;
    this._backoffIdx = Math.min(this._backoffIdx + 1, this.cfg.rebuildBackoffMs.length - 1);
    this._lastAudioTime = -1;
    this._lastAdvanceMs = nowMs;
    this._lastSoundMs = nowMs;
    this._kicked = false;
    this._fast = false;
    this._healthySinceMs = -1;
    this._notRunningSinceMs = -1;
    this.clockHealthy = true;
  }

  _rebuild(nowMs, reason, force) {
    const gap = force ? this.cfg.forcedRebuildMinMs : this.cfg.rebuildBackoffMs[this._backoffIdx];
    if (nowMs - this._lastRebuildMs < gap) return NONE;
    return { action: 'rebuild', reason };
  }

  /**
   * @param o { nowMs, hidden, hasContext, state, audioTime, peak, muted }
   *   peak: largest absolute output sample, NaN if the output contains NaN, null if not measurable.
   * @param force true when called from a user gesture: resume now, and retry a failed build now.
   * @returns {{action: 'none'|'resume'|'kick'|'rebuild', reason: string}}
   */
  observe(o, force) {
    const cfg = this.cfg;
    const now = o.nowMs;
    if (this._lastAdvanceMs < 0) this._lastAdvanceMs = now;
    if (this._lastSoundMs < 0) this._lastSoundMs = now;

    // The browser froze this page's timers (device standby, process suspended). Wall time passed but
    // nothing was observed, so the gap says nothing about the audio clock. Start measuring again.
    const frozenGap = this._lastObserveMs >= 0 && now - this._lastObserveMs > cfg.maxObserveGapMs;
    this._lastObserveMs = now;
    if (frozenGap) {
      this._lastAdvanceMs = now;
      this._lastSoundMs = now;
      this._kicked = false;
      this._healthySinceMs = -1;
      if (this._notRunningSinceMs >= 0) this._notRunningSinceMs = now;
    }

    if (o.hidden) {
      // The page suspends audio itself while hidden; a frozen clock is expected, not a fault.
      this._lastAdvanceMs = now;
      this._lastSoundMs = now;
      this._healthySinceMs = -1;
      this._notRunningSinceMs = -1;
      return NONE;
    }

    if (!o.hasContext || o.state === 'closed') {
      this._healthySinceMs = -1;
      return this._rebuild(now, 'no-context', force);
    }

    if (o.state !== 'running') {
      this._lastAdvanceMs = now;
      this._lastSoundMs = now;
      this._healthySinceMs = -1;
      if (this._notRunningSinceMs < 0) this._notRunningSinceMs = now;
      // resume() that never takes effect: replace the context, but only from a user gesture. A new
      // context made without one starts suspended as well, so an unattended rebuild would gain nothing.
      if (force && now - this._notRunningSinceMs >= cfg.stuckSuspendedMs) {
        const d = this._rebuild(now, 'stuck-' + o.state, true);
        if (d !== NONE) return d;
      }
      if (force || now - this._lastResumeMs >= cfg.resumeEveryMs) {
        this._lastResumeMs = now;
        return { action: 'resume', reason: o.state };
      }
      return NONE;
    }

    this._notRunningSinceMs = -1;
    if (o.audioTime > this._lastAudioTime + 0.0005) {
      this._lastAudioTime = o.audioTime;
      this._lastAdvanceMs = now;
      this._kicked = false;
      this._fast = false;
    }
    const stalledFor = now - this._lastAdvanceMs;
    this.clockHealthy = stalledFor < cfg.unhealthyMs;

    if (stalledFor >= (this._fast ? cfg.fastStallMs : cfg.stallMs)) {
      this._healthySinceMs = -1;
      if (this._fast) return this._rebuild(now, 'clock-stalled', false);
      if (!this._kicked) {
        this._kicked = true;
        this._kickAtMs = now;
        return { action: 'kick', reason: 'clock-stalled' };
      }
      // The kick gets one full window to work before a rebuild.
      if (now - this._kickAtMs >= cfg.stallMs) return this._rebuild(now, 'clock-stalled', false);
      return NONE;
    }

    if (o.peak !== null && o.peak !== o.peak) {
      this._healthySinceMs = -1;
      return this._rebuild(now, 'output-nan', false);
    }
    if (o.muted || o.peak === null || o.peak > cfg.silentPeak) {
      this._lastSoundMs = now;
    } else if (now - this._lastSoundMs >= cfg.silentMs) {
      this._healthySinceMs = -1;
      return this._rebuild(now, 'output-silent', false);
    }

    if (this.clockHealthy) {
      if (this._healthySinceMs < 0) this._healthySinceMs = now;
      if (now - this._healthySinceMs >= cfg.healthyResetMs) this._backoffIdx = 0;
    }
    return NONE;
  }
}
