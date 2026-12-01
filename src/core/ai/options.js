/* Which model answers, and the name the interface gives it. */
import { MODELS, S } from "../state.js";

export function claudeOpts(kind) {
  const id = kind === "read" ? S.settings.claudeRead : S.settings.claudeDraft;
  const m = MODELS.find((x) => x.id === id) || MODELS[2];
  const o = {};
  if (m.tier === "inherit") o.modelTier = S.modelTiers.includes("inherit") ? "inherit" : "default";
  else {
    o.modelTier = m.tier;
    o.model = m.id;
  }
  if (S.settings.claudeEffort) o.effort = S.settings.claudeEffort;
  if (S.host) o.purpose = kind; // the Mac app's OpenAI-compatible provider has a model per job
  return o;
}
/* The name the UI gives whoever answers: Claude in the artifact and with the Claude providers of
   the Mac app, "AI" when the Mac app talks to an OpenAI-compatible server. */
export function assistantName() {
  return S.host && S.aiCfg && S.aiCfg.provider === "openai" ? "AI" : "Claude";
}

export function usageNote() {
  const p = S.host ? (S.aiCfg && S.aiCfg.provider) || "anthropic" : "";
  if (p === "anthropic") return "It's billed to your Anthropic API key.";
  if (p === "claude-code") return "It counts toward the Claude plan that Claude Code is signed in with.";
  if (p === "openai") return "It goes to the server set under AI provider in Settings.";
  return "It uses your Claude plan's usage limits, the way chat messages do.";
}
export const quickOpts = () => (S.host ? { modelTier: "quick", purpose: "quick" } : { modelTier: "quick" });

export function claudeError(e) {
  const code = e && e.code;
  if (code === "not_granted")
    return `${assistantName()} isn't allowed for Sorta. Allow it from the app's Permissions menu and try again.`;
  if (code === "rate_limited")
    return `${assistantName()} is busy or you've reached a usage limit. Try again in a minute.`;
  if (code === "invalid_json")
    return `${assistantName()}'s answer couldn't be read as a rule. Try saying it a little differently.`;
  if (code === "cancelled") return "";
  return (e && e.message) || `${assistantName()} couldn't answer.`;
}
