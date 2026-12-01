/* The Waiting list: files that passed a rule's exact checks and wait for the AI. */
import { changed } from "./events.js";
import { S } from "./state.js";
import { save } from "./store.js";

/** "Leave": the file stays where it is, and no rule looks at it again while it's there. */
export function leaveWaiting(w) {
  S.waiting = S.waiting.filter((x) => x.key !== w.key);
  (S.skip[w.folder] ||= {})[w.name] = 1;
  save();
  changed("waiting", "counts", "tray");
}
