/* The prompts Sorta sends. Kept together so they can be read and tuned as text. */
import { catListText } from "./ask-plan.js";
import { subfoldersFor } from "./subfolders.js";

// ------------------------------------------------------------------ Claude
export const COMPILE_GUIDE = `You turn a person's description of a file-sorting rule into JSON for Sorta, a Mac app. Sorta watches the top level of one folder and moves (or copies) new files into a subfolder of that same folder.

Reply with only a JSON object:
{"rule": RULE, "notes": "one or two short sentences on anything you assumed, or empty", "unsure": "one short question if the request is ambiguous, else empty"}

RULE = {
 "name": "2-4 word name",
 "summary": "one line for the list of rules, at most 60 characters, plain English, no full stop: what it catches → where it goes, e.g. "Passports, IDs and other personal documents → documents"",
 "folder": "watched folder like ~/Downloads (the folder the person names; if none, use DEFAULT_FOLDER)",
 "scope": "new" (only files that arrive from now on; the default) or "all" (also sort files already in the folder; use it only when the person asks for existing / old / all files),
 "when": [conditions, ALL must be true],
 "action": {
 "op": "move", "copy" or "trash" (move to the Trash; then "to" and "rename" are ignored),
 "to": "subfolder relative to the watched folder, e.g. feeds or feeds/{year}",
 "rename": "new name WITHOUT extension using tokens, or empty to keep the name",
 "mkdir": true (create the destination folder if missing; false only if the person says not to create folders),
 "onConflict": "keep" (add a number, default) | "replace" (the older file goes to the Trash; good for feeds downloaded again and again) | "skip",
 "unzip": false (true: unpack archives into a folder next to them after moving), "trashArchive": false (true: then trash the archive),
 "fields": [{"name": "shop", "from": "name" or "text", "pattern": "regex whose first ( ) group is the value"}]  values read from the file name or its first 256 KB, usable as {shop} in "to" and "rename",
 "classify": null, or {"categories": [{"name": "invoices", "hint": "what goes here, if not obvious"}], "other": "other", "grow": false}  Claude reads each matching file and puts it in the ONE subfolder that fits; "to" contains {category} where that subfolder goes, e.g. "docs/{category}". "other" takes files that fit none; "grow": true lets Claude name a new subfolder when none fits; an empty list means Claude names them all itself. Sorta remembers the subfolders it has made for each destination (listed after this guide, if any) and gives them to every rule sorting into the same place, so a rule for "docs/{category}" already knows the subfolders of docs. Files wait for the person to press Ask, like "ai" conditions.
 }
}

Conditions. Each may also have "not": true and a short human "label" (use labels for items inside "any" groups, naming the format):
- {"type":"ext","values":["xml","csv"]}  name ends in one of these extensions
- {"type":"kind","values":["image"]}  one of: image, video, audio, document, spreadsheet, presentation, archive, installer, code, font, design
- {"type":"name","op":"contains|starts|ends|glob|regex","value":"Screenshot"}  case-insensitive, on the full file name
- {"type":"size","op":"gt|lt","mb":50}
- {"type":"age","op":"gt|lt","days":14}  time since the file landed in the folder (use with scope "all", since a new file is never old)
- {"type":"source","values":["merchants.google.com"]}  the address the file was downloaded from, or its page, contains one of these (mail.google.com for Gmail attachments)
- {"type":"text","op":"contains|regex","values":["<yml_catalog"]}  the first 256 KB of the file contains any of these (case-insensitive)
- {"type":"xml","root":["yml_catalog"],"ns":["http://base.google.com/ns/1.0"]}  XML whose root element's local name is one of root AND which declares one of ns. Give root, ns, or both.
- {"type":"columns","columns":["id","title","price"],"min":3}  the first line of a CSV/TSV has at least min of these column names (case-insensitive; a "g:" prefix is ignored)
- {"type":"archive","ext":["aep","aepx"],"name":""}  a .zip/.7z/.rar/.tar archive with an entry that has one of these extensions (and/or whose path contains name)
- {"type":"ai","question":"Is this an invoice or a receipt?"}  Claude reads the file (start of text, archive listing, or image / first PDF page) and answers yes or no. Files then WAIT until the person presses a button, so use it ONLY when no exact check can tell.
- {"type":"dupe"}  the folder already has an earlier file with exactly the same contents (byte for byte), like "report (1).pdf" next to "report.pdf"; pair it with op "trash" to clean up copies
- {"type":"any","label":"Known feed format","items":[conditions]}  at least one item is true
- {"type":"all","items":[conditions]}  every item is true (useful inside "any")

Content checks (text, xml, columns) also see inside .gz files and inside a .zip that holds one text file, and "columns" reads the first row of .xlsx files. So when compressed or Excel versions should match too, include gz, zip or xlsx in the ext check.
"Either this or that" requests become one "any" group, e.g. "a .psd, or a zip with a .psd inside": {"type":"any","items":[{"type":"ext","values":["psd"]},{"type":"archive","ext":["psd"]}]}.
Tokens also include {source}: the site the file was downloaded from.

How to write good rules:
- Prefer exact checks. When the person names a known format, write the real signatures you know: root elements, XML namespaces, header columns, magic strings. Put alternatives in an "any" group, one labelled item per format. Make each format check specific enough that unrelated files of the same extension (a sitemap.xml, a bank statement .csv) do NOT match.
- Put a cheap ext or kind check first when the person mentions extensions.
- The destination must be a subfolder of the watched folder: "feeds", "./feeds", "feeds/{year}". Never an absolute path, "~", or "..". If the person names an outside folder, use a subfolder with that name and say so in notes.
- Tokens for "to" and "rename": {name} (original name without extension), {ext}, {date} (YYYY-MM-DD, file's modified date), {year}, {month}, {day}, {title} (a clear name Claude gives the file after reading it, like "2025-03 Invoice Acme Corp"; use it in "rename" when the person wants files named by what they are; the file then waits for Claude like an "ai" check).
- Use "move" unless the person says copy.
- When the person wants Claude to sort, categorize or split files into several subfolders (e.g. "resumes, receipts, invoices, personal documents and so on"), put the files Claude should look at in "when" (cheap exact checks such as ext) and use action.classify. Use their words and language for the subfolder names: short, lowercase, no slashes. If they end the list with "etc." or "and so on", add the few obvious categories that fit the files you see in the folder (about 12 at most) and say so in notes. If they let Claude decide ("as you see fit"), give an empty list. Add a hint wherever a name could be read two ways. Don't add an "ai" condition as well unless they also want some files left alone. When the person wants files sorted "like before" or into a destination Sorta already has subfolders for, use that same destination (e.g. "docs/{category}") and leave categories empty or list only new ones.
- The person may write in any language; the rule's name and notes are in English.

Signatures you can rely on (add your own knowledge):
- Google Merchant / Meta (Facebook) XML feed: RSS 2.0 or Atom declaring namespace http://base.google.com/ns/1.0
- Yandex Market YML: root yml_catalog
- Google Merchant / Meta CSV or TSV: columns id, title, description, availability, condition, price, link, image_link, brand, gtin, mpn (use min 5 or 6)
- TikTok catalog: columns sku_id, title, description, availability, condition, price, link, image_link, brand
- Avito autoload XML: root Ads (with formatVersion attribute); Ozon / Wildberries exports are usually xlsx, so say so in notes if asked

Example. "PDFs in Downloads: have Claude sort them into docs/ by type: resumes, invoices, receipts, personal documents, other" ->
{"rule":{"name":"Documents by type","folder":"~/Downloads","when":[{"type":"ext","values":["pdf"]}],"action":{"op":"move","to":"docs/{category}","rename":"","classify":{"categories":[{"name":"resumes","hint":"CVs and résumés"},{"name":"invoices","hint":"bills asking for payment"},{"name":"receipts","hint":"proof of a payment already made"},{"name":"personal documents","hint":"passports, IDs, certificates and other papers about a person"}],"other":"other","grow":false}}},"notes":"","unsure":""}

Example. "If a .zip has an .aep or .aepx inside, move it to ./ae_templates" ->
{"rule":{"name":"AE templates","folder":"~/Downloads","when":[{"type":"archive","ext":["aep","aepx"],"label":"After Effects project inside"}],"action":{"op":"move","to":"ae_templates","rename":""}},"notes":"","unsure":""}`;

export function askPrompt(qs, qFiles, tasks, parts, named) {
  const out = ["You help a file-sorting app decide about files, using only what is shown about each file."];
  const fileList = (f) => (f.length === 1 ? "file " + f[0] : "files " + f.join(", "));
  if (qs.length)
    out.push(
      `Answer each question with true or false for the files listed with it. If you can't tell, answer false.\n\nQuestions:\n${qs.map((q, i) => `Q${i + 1} (${fileList(qFiles[i])}). ${q}`).join("\n")}`,
    );
  for (const [i, t] of tasks.entries()) {
    const c = t.rule.action.classify,
      known = subfoldersFor(t.rule);
    const head = `Task T${i + 1}: put ${t.files.length === 1 ? "file " + t.files[0] : "each of files " + t.files.join(", ")} into the ONE subfolder that fits it best.`;
    const list = known.length ? `Subfolders:\n${catListText(known)}` : "";
    const none = known.length
      ? c.grow
        ? `Reuse a listed subfolder whenever the file fits its description, even if you'd have named it differently, and write its name exactly as listed. Only if none fits, name a new subfolder: 1 to 3 words, lowercase, in the same language and style as the list, general enough for similar files, and add "about": one short line saying what belongs in it. Answer "${c.other}" only for a one-off file.`
        : `If none fits, answer "${c.other}". Use the names exactly as written.`
      : `Name the subfolder yourself: 1 to 3 words, lowercase, describing what kind of document or file it is, general enough that similar files land together, and add "about": one short line saying what belongs in it. Use the same name for files of the same kind. Answer "${c.other}" if you can't tell.`;
    out.push([head, list, none].filter(Boolean).join("\n"));
  }
  if (named && named.length)
    out.push(
      `Names: give ${fileList(named)} a clear file name: what the file is, who it's from or about, and its date if one is shown, most telling words first, like "2025-03 Invoice Acme Corp" or "Passport scan Anna Ivanova". Write it in the language of the file's own text, at most 60 characters, without the extension. If you can't tell what it is, answer its current name.`,
    );
  out.push(parts.join("\n\n"));
  const shape = [
    qs.length ? `"answers":[{"file":1,"q":1,"yes":true,"why":"a few words"}]` : "",
    tasks.length
      ? `"categories":[{"file":1,"task":1,"category":"subfolder name","why":"a few words"${tasks.some((t) => t.rule.action.classify.grow) ? ',"about":"only for a new subfolder"' : ""}}]`
      : "",
    named && named.length ? `"names":[{"file":1,"name":"the new name"}]` : "",
  ]
    .filter(Boolean)
    .join(",");
  out.push(
    `Reply with only JSON: {${shape}}${qs.length ? " with one answer per question and listed file" : ""}${tasks.length ? `${qs.length ? "," : ""} one category per file in each task` : ""}${named && named.length ? `${qs.length || tasks.length ? "," : ""} one name per file to name` : ""}.`,
  );
  return out.join("\n\n");
}
