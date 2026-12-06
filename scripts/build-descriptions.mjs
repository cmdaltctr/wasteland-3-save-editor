// Builds js/descriptions.js: effect descriptions and icon URLs for Backgrounds
// (BCK_*), Quirks (QRK_*) and Perks (PRK_*), parsed from the Wasteland wiki.
//
//   npm run descriptions

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(root, "js/descriptions.js");
const HEADERS = { "User-Agent": "wasteland-3-save-editor descriptions builder" };
const API = "https://wasteland.fandom.com/api.php";

const ctx = {};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, "js/metaData.js"), "utf8") + ";this.metaData = metaData;", ctx);
vm.runInContext(fs.readFileSync(path.join(root, "js/names.js"), "utf8") + ";this.GameNames = GameNames;", ctx);
vm.runInContext(fs.readFileSync(path.join(root, "js/portraits.js"), "utf8") + ";this.WikiPortraits = WikiPortraits;", ctx);

const allCodes = ctx.metaData["Quirks Perks and Backgrounds"];
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const compact = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function prettyCode(code) {
  const parts = code.split("_").filter(p => !/^(ITM|PRK|QRK|BCK|ABL|EFF)$/.test(p));
  const last = parts[parts.length - 1] || code;
  return last.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").trim();
}

function clean(html) {
  return html
    .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, "")
    .replace(/<br\s*\/?>/gi, " · ")
    .replace(/<\/li>/gi, " · ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&ndash;|&mdash;/g, "-")
    .replace(/\s*·\s*(?:·\s*)+/g, " · ")
    .replace(/\s+([.,:;!?)])/g, "$1")
    .replace(/\(\s+/g, "(")
    .replace(/\s+/g, " ")
    .replace(/^·\s*|\s*·$/g, "")
    .trim();
}

async function queryApi(params) {
  const res = await fetch(API + "?" + new URLSearchParams({ action: "query", format: "json", ...params }), { headers: HEADERS });
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

async function parseTables(page) {
  const res = await fetch(API + "?" + new URLSearchParams({
    action: "parse", format: "json", page, prop: "text", disableeditsection: "1",
  }), { headers: HEADERS });
  const j = await res.json();
  const html = j.parse.text["*"];
  return [...html.matchAll(/<table[^>]*class="[^"]*wikitable[^"]*"[^>]*>([\s\S]*?)<\/table>/g)].map(tm => {
    const rows = [...tm[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)];
    return rows.map(r => [...r[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map(c => clean(c[1])));
  });
}

async function listImages(prefix) {
  const out = [];
  let cont = "";
  do {
    const params = { list: "allimages", aiprefix: prefix, ailimit: "100" };
    if (cont) params.aicontinue = cont;
    const j = await queryApi(params);
    out.push(...(j.query?.allimages || []).map(i => i.name));
    cont = j.continue?.aicontinue || "";
  } while (cont);
  return out;
}

async function fetchFileThumbs(fileNames) {
  const out = {};
  const unique = [...new Set(fileNames)];
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const j = await queryApi({
      titles: batch.map(f => "File:" + f).join("|"),
      prop: "imageinfo", iiprop: "url", iiurlwidth: "160",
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

// 1. Parse wiki tables for descriptions
const byBackground = new Map();
const byQuirk = new Map();
const byPerk = new Map();

for (const rows of await parseTables("Wasteland 3 backgrounds")) {
  const head = (rows[0] || []).map(h => h.toLowerCase());
  const isPair = head[0] === "start pair";
  const isNamed = head[0] === "companion" || head[0] === "recruit";
  for (const r of rows.slice(1)) {
    let name, effect;
    if (isPair) {
      if (r.length === 4) { name = r[1]; effect = r[2]; }
      else if (r.length === 3) { name = r[0]; effect = r[1]; }
    } else if (isNamed) {
      if (r.length >= 3) { name = r[1]; effect = r[2]; }
    } else if (r.length >= 2) {
      name = r[0]; effect = r[1];
    }
    if (!name || !effect) continue;
    effect = effect.replace(/\s*Hidden effect:.*$/i, "").trim();
    if (/^none$/i.test(effect)) effect = "No stat bonus (premade recruit background).";
    if (effect && !byBackground.has(norm(name))) byBackground.set(norm(name), effect);
  }
}

for (const rows of await parseTables("Wasteland 3 quirks")) {
  for (const r of rows.slice(1)) {
    if (r.length < 4) continue;
    const name = r[0], bonus = r[2], drawback = r[3];
    const parts = [];
    if (bonus && !/^none$/i.test(bonus)) parts.push(bonus);
    if (drawback && !/^none$/i.test(drawback)) parts.push("Drawback: " + drawback);
    if (name && parts.length) byQuirk.set(norm(name), parts.join(" · "));
  }
}

for (const rows of await parseTables("Wasteland 3 perks")) {
  const head = (rows[0] || []).map(h => h.toLowerCase());
  const hasSkill = head[0] === "skill";
  let currentSkill = "";
  for (const r of rows.slice(1)) {
    let skill = "", level = "", name = "", effect = "";
    if (hasSkill) {
      if (r.length >= 4) { currentSkill = r[0]; skill = r[0]; level = r[1]; name = r[2]; effect = r[3]; }
      else if (r.length === 3) { skill = currentSkill; level = r[0]; name = r[1]; effect = r[2]; }
    } else if (r.length >= 2) {
      name = r[0]; effect = r[1];
    }
    if (!name || !effect) continue;
    const req = skill && level ? `${skill} ${level}: ` : "";
    if (!byPerk.has(norm(name))) byPerk.set(norm(name), req + effect);
  }
}

// 2. Fetch Fandom icon files (PnP_Quirk_*, PnP_Perk_*, PnP_Skill_*, PnP_Attribute_*, Icon_Perk_*)
const iconFiles = [
  ...(await listImages("PnP_Quirk_")),
  ...(await listImages("PnP_Perk_")),
  ...(await listImages("PnP_Skill_")),
  ...(await listImages("PnP_Attribute_")),
  ...(await listImages("Icon_Perk_")),
].filter(f => /\.png$/i.test(f) && !/-\d+\.png$/.test(f));
const thumbs = await fetchFileThumbs(iconFiles);

const quirkIcons = new Map();
const perkIcons = new Map();
const skillIcons = new Map();
for (const f of iconFiles) {
  const url = thumbs[f];
  if (!url) continue;
  if (f.startsWith("PnP_Quirk_")) quirkIcons.set(compact(f.slice(10, -4)), url);
  else if (f.startsWith("PnP_Perk_")) perkIcons.set(compact(f.slice(9, -4)), url);
  else if (f.startsWith("Icon_Perk_")) perkIcons.set(compact(f.slice(10, -4)), url);
  else if (f.startsWith("PnP_Skill_")) {
    const stem = compact(f.slice(10, -4).replace(/_?0?\d+$/, ""));
    if (!perkIcons.has(stem)) perkIcons.set(stem, url);
    if (!skillIcons.has(stem)) skillIcons.set(stem, url);
  } else if (f.startsWith("PnP_Attribute_")) {
    skillIcons.set(compact(f.slice(14, -4)), url);
  }
}

// Also fetch Fandom pageimages for perks that didn't match a PnP_ file directly
const pageImageCache = new Map();
async function fetchPageImages(titles) {
  const unique = [...new Set(titles)];
  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const j = await queryApi({
      titles: batch.join("|"), redirects: "1",
      prop: "pageimages", piprop: "thumbnail", pithumbsize: "160",
    });
    const asked = {};
    for (const n of j.query.normalized || []) asked[n.to] = n.from;
    for (const r of j.query.redirects || []) asked[r.to] = asked[r.from] || r.from;
    for (const p of Object.values(j.query.pages || {})) {
      if ("missing" in p || !p.thumbnail) continue;
      const orig = asked[p.title] || p.title;
      pageImageCache.set(compact(orig), p.thumbnail.source);
      pageImageCache.set(compact(p.title), p.thumbnail.source);
    }
  }
}

// Map companion / duo backgrounds to their portraits, and generic backgrounds to a matching Wasteland 3 icon.
const COMP_BCK_PORTRAIT = {
  BCK_MarshalKwon: "6", BCK_LuciaWesson: "7", BCK_JodieBell: "12", BCK_Scotchmo: "10",
  BCK_IroncladCordite: "5", BCK_Fishlips: "14", BCK_Psychopath: "4", BCK_PizepiJoren: "9",
};
const BCK_ICON = {
  BCK_Academic: "intelligence", BCK_Bookworm: "intelligence", BCK_Bouncer: "hardass",
  BCK_ConArtist: "kissass", BCK_DesertCat: "awareness", BCK_DiscipleOfTheMetal: "toasty",
  BCK_Doctor: "firstaid", BCK_Drifter: "survival", BCK_Evangelical: "charisma",
  BCK_Explodomaniac: "explosives", BCK_Farmer: "strength", BCK_Gearhead: "mechanics",
  BCK_GoatKiller: "sniperrifles", BCK_GreaseMonkey: "mechanics", BCK_Hacker: "nerdstuff",
  BCK_LethalWeapon: "meleecombat", BCK_Mannerite: "kissass", BCK_Mercenary: "automaticweapons",
  BCK_Miner: "bigguns", BCK_Moneybags: "barter", BCK_MopeyPoet: "awareness",
  BCK_Negotiator: "kissass", BCK_Nomad: "survival", BCK_Paladin: "armormodding",
  BCK_RaiderHater: "smallarms", BCK_Scout: "sneakyshit", BCK_SexMachine: "speed",
  BCK_Stoner: "luck", BCK_Technician: "mechanics", BCK_TheBoss: "leadership",
  BCK_Thief: "lockpicking", BCK_Trader: "barter", BCK_ViciousAvenger: "coordination",
};

const MANUAL_DESC = {
  QRK_None: "No quirk (no bonus or drawback).",
  BCK_Chris: "+10% Experience bonus (premade starter background).",
  BCK_Doctor: "No stat bonus (premade recruit background).",
  BCK_Negotiator: "No stat bonus (premade recruit background).",
  BCK_Nomad: "No stat bonus (premade recruit background).",
  BCK_Technician: "No stat bonus (premade recruit background).",
  BCK_Trader: "No stat bonus (premade recruit background).",
  PRK_ArmorModding_EfficientArmorer: "Armor Modding: Reduces scrap cost when modding armor.",
  PRK_RangerHQ_BiotechSerum: "+15 CON, +10% Status Effect Resistance (Ranger HQ reward).",
  PRK_RangerHQ_TunedUp: "+0.2 Combat Speed (Ranger HQ reward).",
  PRK_Toaster_DunesOfThought_Lightning: "Grants the Lightning Blast ability (toaster reward).",
  PRK_CyborgTech: "Allows equipping Cyborg Tech utility items.",
  PRK_CombatShooting: "Grants access to the hidden Combat Shooting skill.",
  PRK_EyeOfTarjan: "+2 Perception · +10% Cold Resistance.",
  PRK_TarjanBlessing: "Grants a permanent blessing from the Tarjan machine.",
  PRK_RangerHQ_Weaponsmithing_1: "Ranger HQ Armory bonus.",
  PRK_RangerHQ_Weaponsmithing_2: "Upgraded Ranger HQ Armory bonus.",
  PRK_RangerHQ_WeirdScience_1: "Ranger HQ Science Lab bonus.",
};

const displayOf = code => ctx.GameNames[code] || prettyCode(code);

// Fetch page images for any perks missing a PnP_* file
const perkTitles = allCodes
  .filter(c => c.startsWith("PRK_") && !/(^|_)(Test|TEST)(\d|_|$)|DEPRECATED|Deprecated|_Npc(_|$)/.test(c))
  .map(displayOf);
await fetchPageImages(perkTitles);

const out = {};
const missingDesc = [];
const missingImg = [];

for (const code of allCodes) {
  if (/(^|_)(Test|TEST)(\d|_|$)|DEPRECATED|Deprecated|_Npc(_|$)/.test(code)) continue;
  const name = displayOf(code);
  const key = norm(name);
  const ckey = compact(name);
  const stem = compact(code.split("_").slice(1).join(""));
  const last = compact(code.split("_").pop());

  let desc = MANUAL_DESC[code];
  if (!desc && code.startsWith("BCK_")) desc = byBackground.get(key);
  else if (!desc && code.startsWith("QRK_")) desc = byQuirk.get(key);
  else if (!desc && code.startsWith("PRK_")) desc = byPerk.get(key) || byPerk.get(norm(prettyCode(code)));

  let img = null;
  if (code.startsWith("QRK_")) {
    img = quirkIcons.get(ckey) || quirkIcons.get(stem) || quirkIcons.get(last) || null;
  } else if (code.startsWith("PRK_")) {
    const skillPart = compact(code.split("_")[1] || "");
    img = perkIcons.get(ckey) || perkIcons.get(last) || perkIcons.get(stem) ||
          pageImageCache.get(ckey) || pageImageCache.get(last) ||
          skillIcons.get(skillPart) || perkIcons.get(skillPart) ||
          (code.includes("Toaster") ? skillIcons.get("toasterrepair") || perkIcons.get("conductivebeams") : null) || null;
  } else if (code.startsWith("BCK_")) {
    const cid = COMP_BCK_PORTRAIT[code];
    const duoKey = code.slice(4);
    if (cid && ctx.WikiPortraits.companions[cid]) img = ctx.WikiPortraits.companions[cid].img;
    else if (ctx.WikiPortraits.byName[duoKey]) img = ctx.WikiPortraits.byName[duoKey];
    else {
      const ik = BCK_ICON[code];
      img = (ik && (skillIcons.get(ik) || perkIcons.get(ik))) || thumbs["PnP_Perk_Healthy.png"] || null;
    }
  }

  if (!desc) missingDesc.push(`${code} (${name})`);
  if (!img) missingImg.push(`${code} (${name})`);
  if (desc || img) out[code] = { ...(desc ? { desc } : {}), ...(img ? { img } : {}) };
}

const ATTR_DEFS = {
  ATTR_coordination: ["PnP_Attribute_Coordination.png", "Action Points (AP) and status effect resistance"],
  ATTR_luck: ["PnP_Attribute_Luck.png", "Penetration, lucky actions, evade, crit and mega-crit chance"],
  ATTR_awareness: ["PnP_Attribute_Awareness.png", "Hit chance, perception and ranged damage"],
  ATTR_strength: ["PnP_Attribute_Strength.png", "Max Constitution, CON per level, melee damage and throwing range"],
  ATTR_speed: ["PnP_Attribute_Speed.png", "Combat speed, initiative and evasion"],
  ATTR_intelligence: ["PnP_Attribute_Intelligence.png", "Critical chance, critical damage, healing bonus and extra skill points"],
  ATTR_charisma: ["PnP_Attribute_Charisma.png", "Strike rate, leadership range, mission rewards and XP bonus"],
};

const SKILL_DEFS = {
  SKL_10:  ["PnP_Skill_AutomaticWeapons_01.png", "Assault rifles and SMGs: hit chance and high-tier weapon access"],
  SKL_20:  ["PnP_Skill_MeleeCombat.png", "Bladed and blunt weapons: hit chance and melee weapon access"],
  SKL_30:  ["PnP_Skill_BigGuns.png", "Heavy machine guns and flamethrowers: hit chance and weapon access"],
  SKL_40:  ["PnP_Skill_Brawling01.png", "Fist weapons: hit chance, combat speed and brawling combos"],
  SKL_60:  ["PnP_Skill_SmallArms.png", "Pistols, revolvers and shotguns: hit chance and weapon access"],
  SKL_80:  ["PnP_Skill_SniperRifles.png", "Sniper rifles: hit chance and high-tier rifle access"],
  SKL_210: ["PnP_Skill_AnimalWhisperer_01.png", "Tame animal companions, boost pet damage and calm hostile beasts"],
  SKL_220: ["WL3_Skill_Icon_Barter.png", "Better buy/sell prices, junk value and merchant dialogue checks"],
  SKL_230: ["PnP_Skill_NerdStuff.png", "Hack computers and robots, unlock tech doors and dialogue checks"],
  SKL_240: ["PnP_Skill_Explosives_01.png", "Explosive damage, rocket launchers, grenades and disarming traps"],
  SKL_250: ["PnP_Skill_FirstAid_01.png", "Healing effectiveness, reviving downed allies and medical checks"],
  SKL_260: ["PnP_Skill_Leadership.png", "Aura bonuses to nearby allies' hit chance, crit chance and boss kills"],
  SKL_270: ["PnP_Skill_Lockpicking.png", "Pick locked doors, safes and loot containers"],
  SKL_280: ["PnP_Skill_Mechanics.png", "Damage vs robots and vehicles, repair machines and use deployables"],
  SKL_290: ["PnP_Skill_Survival.png", "Damage vs animals and mutants, avoid world-map ambushes and outdoors checks"],
  SKL_310: ["PnP_Skill_ToasterRepair.png", "Fire damage and salvaging unique items from broken toasters"],
  SKL_320: ["WL3_Skill_Icon_WeaponSmithing.png", "Install weapon mods and field-strip weapons for parts and scrap"],
  SKL_330: ["WL3_Skill_Icon_WeirdScience.png", "Energy, fire and cold damage plus experimental weapons and armour"],
  SKL_400: ["PnP_Skill_HardAss.png", "Intimidate NPCs and pass tough dialogue checks"],
  SKL_410: ["PnP_Skill_KissAss.png", "Charm and flatter NPCs to pass persuasive dialogue checks"],
  SKL_550: ["WL3_Skill_Icon_SneakyShit.png", "Sneak attack damage, detection time, initiative and disarming alarms"],
  SKL_560: ["PnP_Skill_ArmorModding.png", "Install armour mods and equip high-tier heavy armour"],
  SKL_570: ["PnP_Skill_CombatShooting.png", "Hidden skill (+5% Critical Chance per level; normally from a skill book)"],
};

const statFiles = [...Object.values(ATTR_DEFS), ...Object.values(SKILL_DEFS)].map(([f]) => f);
const statThumbs = await fetchFileThumbs(statFiles);
for (const [key, [file, desc]] of [...Object.entries(ATTR_DEFS), ...Object.entries(SKILL_DEFS)]) {
  const img = statThumbs[file] || thumbs[file] || null;
  if (!img) missingImg.push(`${key} (${file})`);
  out[key] = { desc, ...(img ? { img } : {}) };
}

const sorted = Object.fromEntries(Object.keys(out).sort().map(k => [k, out[k]]));
fs.writeFileSync(OUT,
  "// Effect descriptions and icons for Backgrounds, Quirks and Perks.\n" +
  "// Made by scripts/build-descriptions.mjs; don't edit.\n" +
  "const GameDescriptions = " + JSON.stringify(sorted, null, 0).replace(/\},"/g, '},\n"') + ";\n");

console.log(`Built js/descriptions.js: ${Object.keys(sorted).length} entries (${missingDesc.length} missing desc, ${missingImg.length} missing img).`);
if (missingDesc.length) console.log("Missing desc:", missingDesc);
if (missingImg.length) console.log("Missing img:", missingImg);
