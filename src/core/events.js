/* The core tells the interface what happened; the interface decides how to show it.
   The core never touches the DOM, so it runs (and is tested) without one.

   Events:
   - "change"  {areas: Set<Area>}           state the interface shows has changed
   - "notice"  {text, error?, ms?, action?, system?}
                                            something to tell the person; action is {label, view} (a view to
                                            open), system: also as a macOS notification when they're on
   - "status"  {text}                       the status line under the folders
   - "sorted"  {rule, file, delay}          a file went to a rule's folder (the interface animates it)
   - "ask"     {run}                        a run of questions to the AI started, moved on, or ended (run.done)
   - "settled" {key}                        a waiting file got its answer and left the Waiting list
*/

/** @typedef {"rules" | "folders" | "waiting" | "activity" | "counts" | "pause" | "tray" | "settings"} Area */

const bus = new EventTarget();

export function emit(type, detail) {
  bus.dispatchEvent(new CustomEvent(type, { detail }));
}

/** Subscribes to one event; returns the function that unsubscribes. */
export function on(type, fn) {
  const listener = (e) => fn(e.detail);
  bus.addEventListener(type, listener);
  return () => bus.removeEventListener(type, listener);
}

/** @param {...Area} areas */
export function changed(...areas) {
  emit("change", { areas: new Set(areas) });
}

export function notice(text, o = {}) {
  if (text || o.system) emit("notice", { text, ...o });
}

export function status(text) {
  emit("status", { text });
}
