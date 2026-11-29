// Builds js/images.js: a picture and wiki page for each item name.
// The app checks this list first, so most thumbnails show at once.
// Names missing from the list still use the live Fandom lookup.
//
//   npm run images
//
// The lookup tries the Fandom wiki first, then the Fextralife wiki.
// The browser can't look up Fextralife pages itself (no CORS), so that part
// only works here. The pictures stay on the wikis' servers.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(root, "js/images.js");
const HEADERS = { "User-Agent": "wasteland-3-save-editor image list builder" };

// Same name the app looks up: in-game name without the tier, e.g. "(T6)".
const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "js/names.js"), "utf8") + ";this.GameNames = GameNames;", ctx);
const wikiQuery = name => String(name).replace(/\s*\(T\d+\)$/, "");
const names = [...new Set(Object.entries(ctx.GameNames)
  .filter(([code]) => /^ITM_/.test(code) && !/Recipe/.test(code))
  .map(([, name]) => wikiQuery(name)))].sort();

const found = {};
const titleCase = s => s.replace(/\b([a-z])/g, c => c.toUpperCase());

// Fandom: exact title or redirect, 50 titles per request.
async function fandom(candidates) {
  const keys = Object.keys(candidates);
  for (let i = 0; i < keys.length; i += 50) {
    const batch = keys.slice(i, i + 50);
    const url = "https://wasteland.fandom.com/api.php?" + new URLSearchParams({
      action: "query", format: "json", titles: batch.map(k => candidates[k]).join("|"), redirects: "1",
      prop: "pageimages|info", piprop: "thumbnail", pithumbsize: "240", inprop: "url",
    });
    const j = await (await fetch(url, { headers: HEADERS })).json();
    // Map each page title back to the title we asked for.
    const asked = {};
    for (const n of j.query.normalized || []) asked[n.to] = n.from;
    for (const r of j.query.redirects || []) asked[r.to] = asked[r.from] || r.from;
    for (const page of Object.values(j.query.pages || {})) {
      if ("missing" in page || !page.thumbnail) continue;
      const title = asked[page.title] || page.title;
      for (const k of batch) {
        if (candidates[k] === title && !found[k]) found[k] = { title: page.title, url: page.fullurl, img: page.thumbnail.source };
      }
    }
  }
}

// Fextralife: page named after the item, picture from its infobox.
const FEXTRA = "https://wasteland3.wiki.fextralife.com/";
async function fextralife(name) {
  const res = await fetch(FEXTRA + encodeURIComponent(name.replace(/ /g, "+")).replace(/%2B/g, "+"), { headers: HEADERS });
  if (!res.ok) return null;
  const html = await res.text();
  const title = ((/<title>([^<|]+)/.exec(html) || [])[1] || "").trim();
  if (title.toLowerCase() !== name.toLowerCase()) return null;
  let img = (/<div id="infobox"[\s\S]*?<img[^>]+src="([^"]+)"/.exec(html) || [])[1];
  if (!img || /logo/i.test(img)) return null;
  if (img.startsWith("/")) img = new URL(img, FEXTRA).href;
  return { title, url: res.url, img };
}

async function inPool(list, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < list.length) {
      const item = list[next++];
      try { await fn(item); } catch (e) { console.warn(`  ${item}: ${e.message}`); }
    }
  }));
}

const exact = Object.fromEntries(names.map(n => [n, n]));
await fandom(exact);
const recased = Object.fromEntries(names.filter(n => !found[n] && titleCase(n) !== n).map(n => [n, titleCase(n)]));
await fandom(recased);
const fromFandom = Object.keys(found).length;

const rest = names.filter(n => !found[n]);
let done = 0;
await inPool(rest, 4, async n => {
  const hit = await fextralife(n);
  if (hit) found[n] = hit;
  if (++done % 100 === 0) console.log(`  Fextralife: ${done} of ${rest.length} checked`);
});
const fromFextralife = Object.keys(found).length - fromFandom;

const sorted = Object.fromEntries(Object.keys(found).sort().map(k => [k, found[k]]));
fs.writeFileSync(OUT,
  "// Pictures and wiki pages for item names. Made by scripts/build-wiki-images.mjs; don't edit.\n" +
  "// Checked before the live Fandom lookup in js/ui.js.\n" +
  "const WikiImages = " + JSON.stringify(sorted, null, 0).replace(/\},"/g, '},\n"') + ";\n");

const total = Object.keys(found).length;
console.log(`${total} of ${names.length} names have a picture (${Math.round(100 * total / names.length)}%):` +
  ` ${fromFandom} from Fandom, ${fromFextralife} from Fextralife.`);
