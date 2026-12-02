/**
 * Records the browser lifecycle signals that explain "fullscreen dropped" and "sound stopped" reports:
 * visibility, focus, fullscreen, page show/hide, network, WebGL context loss and uncaught errors.
 * It only listens and records; it never changes behaviour.
 */

export function attachLifecycleProbe(log, env) {
  const doc = env.document;
  const win = env.window;
  const glCanvas = env.glCanvas;

  const inFullscreen = () => Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);

  doc.addEventListener('visibilitychange', () => log.record('visibility', doc.hidden ? 'hidden' : 'visible'));
  win.addEventListener('blur', () => log.record('window', 'blur'));
  win.addEventListener('focus', () => log.record('window', 'focus'));
  win.addEventListener('pageshow', (e) => log.record('page', e.persisted ? 'show (from cache)' : 'show'));
  win.addEventListener('pagehide', () => log.record('page', 'hide'));
  win.addEventListener('online', () => log.record('network', 'online'));
  win.addEventListener('offline', () => log.record('network', 'offline'));

  const onFullscreen = () => log.record('fullscreen', inFullscreen() ? 'entered' : 'left');
  doc.addEventListener('fullscreenchange', onFullscreen);
  doc.addEventListener('webkitfullscreenchange', onFullscreen);
  doc.addEventListener('fullscreenerror', () => log.record('fullscreen', 'request refused'));

  if (glCanvas) {
    glCanvas.addEventListener('webglcontextlost', () => log.record('webgl', 'context lost'));
    glCanvas.addEventListener('webglcontextrestored', () => log.record('webgl', 'context restored'));
  }

  win.addEventListener('error', (e) => {
    log.record('error', `${e.message || 'unknown'} @${(e.filename || '').split('/').pop()}:${e.lineno || 0}`);
  });
  win.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    log.record('rejection', (r && r.message) || String(r));
  });
}
