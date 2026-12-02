/**
 * Reading `window.localStorage` itself can throw (sandboxed frame, storage disabled by policy).
 * Returns { storage, error }: storage is null when unavailable, and error says why.
 */
export function openStorage(win, name) {
  try {
    const storage = win[name];
    if (!storage) return { storage: null, error: `${name} missing` };
    return { storage, error: '' };
  } catch (err) {
    return { storage: null, error: `${name} blocked: ${(err && err.message) || err}` };
  }
}
