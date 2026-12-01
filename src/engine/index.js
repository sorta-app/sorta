/* Sorta's rule engine: rule schema, validation, matching, destinations.
   Pure logic: no DOM, no platform calls. File contents arrive through a facts object whose
   loaders (head, archive…) the I/O layer provides. */
export * from "./kinds.js";
export * from "./util.js";
export * from "./paths.js";
export * from "./templates.js";
export * from "./rules.js";
export * from "./parse.js";
export * from "./facts.js";
export * from "./evaluate.js";
export * from "./describe.js";
export * from "./presets.js";
