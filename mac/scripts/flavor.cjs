// Writes mac/build-config.json. "personal" adds the Claude Code provider (your own claude CLI);
// "public" leaves it out, since Anthropic's terms don't let a third-party app offer people
// their Claude subscription without Anthropic's approval.
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const flavor = process.argv[2];
if (!["personal", "public"].includes(flavor)) {
  console.error("usage: node scripts/flavor.cjs personal|public");
  process.exit(1);
}
writeFileSync(join(__dirname, "..", "build-config.json"), JSON.stringify({ personal: flavor === "personal" }) + "\n");
console.log("build-config.json:", flavor);
