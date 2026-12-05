// Builds js/portraits.js: portrait thumbnails and wiki links for Wasteland 3
// companions, starting duo Rangers, and all built-in custom Ranger portraits.
// Pictures stay on the Fandom wiki's servers.
//
//   npm run portraits

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(root, "js/portraits.js");
const HEADERS = { "User-Agent": "wasteland-3-save-editor portrait list builder" };
const API = "https://wasteland.fandom.com/api.php";

const COMPANIONS = [
  ["6", "Darius Kwon"],
  ["7", "Lucia Wesson"],
  ["12", "Jodie Bell"],
  ["10", "Scotchmo"],
  ["5", "Ironclad Cordite"],
  ["14", "Fishlips"],
  ["4", "Victory Buchanan"],
  ["9", "Pizepi Joren"],
];

const DUOS = [
  ["Bronco", "Bronco.png"],
  ["Kickboy", "Kickboy.png"],
  ["Yuri", "Yuri.png"],
  ["Spence", "Spence.png"],
  ["William", "William.png"],
  ["Li-Tsing", "Li_Tsing.png"],
  ["Li_Tsing", "Li_Tsing.png"],
  ["Chris", "Chris.png"],
  ["Kris", "Kris.png"],
  ["Dusty", "Dusty.png"],
  ["Marie", "Marie.png"],
];

async function queryApi(params) {
  const res = await fetch(API + "?" + new URLSearchParams({ action: "query", format: "json", ...params }), { headers: HEADERS });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

const companions = {};
{
  const titles = COMPANIONS.map(([, title]) => title);
  const j = await queryApi({
    titles: titles.join("|"), redirects: "1",
    prop: "pageimages|info", piprop: "thumbnail", pithumbsize: "240", inprop: "url",
  });
  const byTitle = {};
  for (const page of Object.values(j.query.pages || {})) {
    if ("missing" in page || !page.thumbnail) continue;
    byTitle[page.title] = { title: page.title, url: page.fullurl, img: page.thumbnail.source };
  }
  for (const [id, title] of COMPANIONS) {
    if (byTitle[title]) companions[id] = byTitle[title];
    else console.warn(`Missing companion portrait: ${title}`);
  }
}

// Fetch file thumbnail URLs in batches of 50.
async function fetchFileThumbs(fileNames) {
  const out = {};
  const unique = [...new Set(fileNames)];
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const j = await queryApi({
      titles: batch.map(f => "File:" + f).join("|"),
      prop: "imageinfo", iiprop: "url", iiurlwidth: "240",
    });
    for (const page of Object.values(j.query.pages || {})) {
      if ("missing" in page || !page.imageinfo || !page.imageinfo[0]) continue;
      const info = page.imageinfo[0];
      const name = page.title.replace(/^File:/, "").replace(/ /g, "_");
      out[name] = info.thumburl || info.url;
    }
  }
  return out;
}

const rangerFiles = [];
for (const prefix of ["F_", "M_"]) {
  for (let i = 1; i <= 31; i++) rangerFiles.push(`${prefix}${String(i).padStart(2, "0")}.png`);
}
const allFiles = [...rangerFiles, ...DUOS.map(([, f]) => f)];
const thumbs = await fetchFileThumbs(allFiles);

const byName = {};
for (const f of rangerFiles) {
  const key = f.replace(/\.png$/i, "");
  if (thumbs[f]) byName[key] = thumbs[f];
}
for (const [key, file] of DUOS) {
  if (thumbs[file]) byName[key] = thumbs[file];
}

const sortedByName = Object.fromEntries(Object.keys(byName).sort().map(k => [k, byName[k]]));
const sortedCompanions = Object.fromEntries(Object.keys(companions).sort((a, b) => +a - +b).map(k => [k, companions[k]]));

fs.writeFileSync(OUT,
  "// Character portraits from the Wasteland wiki. Made by scripts/build-portraits.mjs; don't edit.\n" +
  "const WikiPortraits = {\n" +
  "  companions: " + JSON.stringify(sortedCompanions, null, 0).replace(/\},"/g, '},\n    "') + ",\n" +
  "  byName: " + JSON.stringify(sortedByName, null, 0).replace(/,"/g, ',\n    "') + "\n" +
  "};\n");

console.log(`Built js/portraits.js: ${Object.keys(sortedCompanions).length} companions, ${Object.keys(sortedByName).length} Ranger portraits.`);
