// Copies the shared packer block from worker/src/packer.js into habit-tetris.html.
// `node worker/sync-packer.mjs --check` only reports whether they match.
import fs from "fs";
const root = new URL("../", import.meta.url);
const grab = s => s.slice(s.indexOf("  // <packer>"), s.indexOf("  // </packer>\n") + "  // </packer>\n".length);
const mod = fs.readFileSync(new URL("worker/src/packer.js", root), "utf8");
const pagePath = new URL("habit-tetris.html", root), page = fs.readFileSync(pagePath, "utf8");
const want = grab(mod), have = grab(page);
if (process.argv.includes("--check")) { console.log(want === have ? "packer matches" : "packer differs: run node worker/sync-packer.mjs"); process.exit(want === have ? 0 : 1); }
fs.writeFileSync(pagePath, page.replace(have, want));
console.log(want === have ? "already in sync" : "copied the packer into habit-tetris.html");
