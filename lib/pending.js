// Actions that wait for a human decision. Kept in memory, which is enough for a local app.
// Each approval request can be used exactly once and expires after 15 minutes.

const store = (globalThis.__pendingActions ||= new Map());
const TTL_MS = 15 * 60 * 1000;

export function addPending(action) {
  const id = globalThis.crypto.randomUUID();
  store.set(id, { ...action, expires: Date.now() + TTL_MS });
  return id;
}

// Returns the action and removes it, so the same request can never be used twice.
export function takePending(id) {
  const item = store.get(id);
  store.delete(id);
  if (!item || item.expires < Date.now()) return null;
  return item;
}
