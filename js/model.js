// Reading and changing the save's XML: squad, inventory, collectibles, diffs.
"use strict";

const Model = (() => {
  const rootOf = doc => doc.documentElement;
  const ensure = (node, tag) => child(node, tag) || node.appendChild(newEl(node.ownerDocument, tag));

  // Story flags ("globals": <global><k>name</k><v>value</v></global>)
  function globalsEl(doc) { return ensure(rootOf(doc), "globals"); }
  function findGlobal(doc, k) {
    for (const g of children(child(rootOf(doc), "globals"), "global")) if (text(g, "k") === k) return g;
    return null;
  }
  function getGlobal(doc, k) { const g = findGlobal(doc, k); return g ? text(g, "v") : undefined; }
  function setGlobal(doc, k, v) {
    let g = findGlobal(doc, k);
    if (!g) {
      g = newEl(doc, "global");
      g.append(newEl(doc, "k", k), newEl(doc, "v", v));
      globalsEl(doc).append(g);
      return true;
    }
    return setText(g, "v", v);
  }
  function deleteGlobal(doc, k) { const g = findGlobal(doc, k); if (g) g.remove(); return !!g; }
  function listGlobals(doc) {
    return children(child(rootOf(doc), "globals"), "global").map(node => ({ k: text(node, "k"), v: text(node, "v"), node }));
  }

  const PARTY_STATS = [
    { key: "G_Fame", label: "Fame" },
    { key: "G_RangerAllegiance", label: "Ranger allegiance" },
  ];
  function reputations(doc) {
    return listGlobals(doc)
      .filter(g => /^G_Reputation_/.test(g.k) && !/^G_Reputation_Changed_/.test(g.k))
      .map(g => ({ ...g, label: displayName(g.k.replace(/^G_Reputation_/, "")) }));
  }

  // Items
  const ITEM_CODE = /^[A-Za-z0-9_\-]+$/;
  // The game stores numbers as 32-bit integers.
  const INT_MAX = 2147483647, INT_MIN = -2147483648;
  function clampInt(n, min = INT_MIN, max = INT_MAX) {
    n = Math.trunc(Number(n));
    if (Number.isNaN(n)) n = min > 0 ? min : 0;
    return String(Math.min(max, Math.max(min, n)));
  }

  function makeItem(doc, code, qty = 1) {
    qty = clampInt(qty, 1);
    const it = newEl(doc, "item");
    it.append(
      newEl(doc, "templateName", code), newEl(doc, "slot", 0), newEl(doc, "ammoLoaded", 0),
      newEl(doc, "quantity", qty), newEl(doc, "uid", uuid()),
      newEl(doc, "isLockedForMerchant", "False"), newEl(doc, "merchantBarterLevelRequirement", 0));
    return it;
  }
  function inventory(doc) { return ensure(rootOf(doc), "hostInventory"); }
  // Only these come in stacks. Gear, mods, keys and quest items are one per
  // item in real saves, even with several of the same thing.
  const STACKABLE = /^(ITM_)?(DLC\d_)?(Crafting_)?(Consumable|CraftingComponent|Ammo|Junk|Scrap$)/;
  const isStackable = code => STACKABLE.test(code);
  const MAX_COPIES = 100;

  // Adds a stack, or for things that don't stack, one item per copy (up to
  // MAX_COPIES). Returns the first item added.
  function addInventoryItem(doc, code, qty = 1) {
    if (!ITEM_CODE.test(code)) throw new Error("Not a valid item code: " + code);
    if (isOutfitItem(code)) throw new Error(`${displayName(code)} is an outfit, which the game doesn't keep in the inventory. Unlock it under Collectibles instead.`);
    const inv = inventory(doc);
    const copies = isStackable(code) ? 1 : Math.min(MAX_COPIES, +clampInt(qty, 1));
    let first = null;
    for (let i = 0; i < copies; i++) {
      const item = makeItem(doc, code, isStackable(code) ? qty : 1);
      inv.insertBefore(item, inv.firstElementChild);
      first = item;
    }
    return first;
  }
  // Turns a stack of something that doesn't stack into separate items.
  // Up to MAX_COPIES at a time; anything beyond that stays on the original.
  function splitStack(item) {
    const qty = parseInt(text(item, "quantity"), 10) || 1;
    const copies = Math.min(MAX_COPIES, qty);
    setText(item, "quantity", 1);
    for (let i = 1; i < copies; i++) duplicateItem(item);
    setText(item, "quantity", qty - copies + 1);
    return copies;
  }
  function duplicateItem(it) {
    const copy = it.cloneNode(true);
    setText(copy, "uid", uuid());
    it.after(copy);
    return copy;
  }

  // Scrap is just an ITM_Scrap stack in the shared inventory.
  function scrapStacks(doc) { return children(child(rootOf(doc), "hostInventory"), "item").filter(i => text(i, "templateName") === "ITM_Scrap"); }
  function getScrap(doc) { return scrapStacks(doc).reduce((n, i) => n + (parseInt(text(i, "quantity"), 10) || 0), 0); }
  function setScrap(doc, n) {
    n = +clampInt(n, 0);
    const stacks = scrapStacks(doc);
    if (!stacks.length) { if (n > 0) addInventoryItem(doc, "ITM_Scrap", n); return; }
    setText(stacks[0], "quantity", n);
    for (const s of stacks.slice(1)) s.remove();
  }

  // Outfits (ITM_Appearance_*) aren't inventory items. Owning one means its
  // pieces are in <appearances>. Elf, Santa and Gorilla Suit checked in a real save.
  const OUTFIT_PIECE_PREFIX = {
    ITM_Appearance_BearSuit: "BearSuit_",
    ITM_Appearance_CommonerOutfit: "Commoner_",
    ITM_Appearance_ElfOutfit: "Elf_",
    ITM_Appearance_GorillaSuit: "GorillaSuit_",
    ITM_Appearance_SantaOufit: "Santa_",
    ITM_Appearance_ScientistOutfit: "Scientist_",
  };
  const isOutfitItem = code => /^ITM_Appearance_/.test(code);
  // Test, deprecated and NPC-only codes the game files contain but players
  // shouldn't be given.
  const DEV_CODE = /(^|_)(Test|TEST)(\d|_|$)|DEPRECATED|Deprecated|_Npc(_|$)/;
  const isDevCode = code => DEV_CODE.test(code);
  function outfitPieces(code) {
    const prefix = OUTFIT_PIECE_PREFIX[code];
    return prefix ? metaData.Outfits.filter(c => c.startsWith(prefix)) : [];
  }
  // Returns how many pieces were new, or null if the pieces aren't known.
  function unlockOutfit(doc, code) {
    const pieces = outfitPieces(code);
    if (!pieces.length) return null;
    return addToCollection(doc, collection("appearances"), pieces);
  }

  // The inventory compartments, in the order the game shows its tabs.
  const ITEM_CATEGORIES = [
    ["Weapons", /(^|_)Equip_Weapon_|_Weapon_/],
    ["Armor", /Equip_(Armor|Trinket|WeirdScience|CyborgTech|TutorialColdWeatherGear)/],
    ["Ammo", /^(ITM_)?Ammo/],
    ["Consumables", /Consumable_|SkillBook/],
    ["Mods", /(Weapon|Armor)Mod_/],
    ["Junk", /(^|_)Junk(_|$)/],
  ];
  // Recipes and crafting parts name the thing they make ("Recipe_Equip_Weapon_…"), so they go first.
  const MISC_ITEM = /Recipe_|Crafting/;
  function itemCategory(code) {
    if (MISC_ITEM.test(code)) return "Misc";
    for (const [name, re] of ITEM_CATEGORIES) if (re.test(code)) return name;
    return "Misc";
  }

  // Squad & companions
  const ATTRIBUTES = ["coordination", "luck", "awareness", "strength", "speed", "intelligence", "charisma"];
  const SKILLS = {}; // id -> name
  for (const [name, id] of Object.entries(metaData.Skills)) SKILLS[id] = name;
  const COMBAT_SHOOTING = "570";
  const GAME_PARTY_CAP = 6;

  // All 8 unique story companions in Wasteland 3.
  // Status globals: 1 = active squad (<pcs>), 2 = at Ranger HQ (<nonPartyCnpcs>),
  // 3 = left the party (still kept in <nonPartyCnpcs>).
  const COMPANIONS = [
    { id: "6",  name: "Marshal Kwon",     followerPcName: "Marshal Kwon",     wiki: "Darius Kwon",      bck: "BCK_MarshalKwon",     statusKey: "G_CompanionStatus_Kwon",     where: "Ranger HQ",
      leaveKeys: ["G_Kwon_LeavePartySequenceTriggered"], warningPrefixes: ["G_Kwon_AttackWarnings_"],
      metPatterns: [/^a1001_MarshalKwon_/i, /^G_Kwon_/i] },
    { id: "7",  name: "Lucia Wesson",     followerPcName: "Lucia Wesson",     wiki: "Lucia Wesson",     bck: "BCK_LuciaWesson",     statusKey: "G_CompanionStatus_Lucia",    where: "Downtown Colorado Springs",
      leaveKeys: ["G_Lucia_LeavePartySequenceTriggered"], warningPrefixes: ["G_Lucia_AttackWarnings_"],
      metPatterns: [/^a2001_luciawessongunslinger_/i, /^a2001_Gunslinger_/i, /^a3001_Lucia/i, /^a5001_Lucia_/i, /^G_Lucia_/i] },
    { id: "12", name: "Jodie Bell",       followerPcName: "Pvt. Jodie Bell",  wiki: "Jodie Bell",       bck: "BCK_JodieBell",       statusKey: "G_CompanionStatus_FirstDriver", altStatusKeys: ["G_CompanionStatus_Jodie"], where: "Ambush Site / Ranger HQ",
      deadKeys: ["m2001_FirstDriver_Dead"],
      metPatterns: [/^m2001_FirstDriver/i, /^a1001_Jodie/i, /^G_Jodie_/i] },
    { id: "10", name: "Scotchmo",         followerPcName: "Scotchmo",         wiki: "Scotchmo",         bck: "BCK_Scotchmo",        statusKey: "G_CompanionStatus_Scotchmo", where: "Ranger HQ Mess Hall",
      metPatterns: [/^a1001_Scotchmo_/i, /^G_Scotchmo_/i] },
    { id: "5",  name: "Ironclad Cordite", followerPcName: "Ironclad Cordite", wiki: "Ironclad Cordite", bck: "BCK_IroncladCordite", statusKey: "G_CompanionStatus_Cordite",  where: "Old Survivalist Bunker",
      deadKeys: ["a5201_Cordite_Dead"],
      metPatterns: [/^a5201_Cordite/i, /^a5201_FreedCordite$/i, /^a5201_EnteredCorditeRoom$/i, /^G_Cordite_/i] },
    { id: "14", name: "Fishlips",         followerPcName: "Fishlips",         wiki: "Fishlips",         bck: "BCK_Fishlips",        statusKey: "G_CompanionStatus_Fishlips", where: "Union Station",
      deadKeys: ["b1001_Fishlips_Dead"],
      metPatterns: [/^b1001_HardheadsMetFishlips$/i, /^b1201_Fishlips_/i, /^G_Fishlips_/i] },
    { id: "4",  name: "Victory Buchanan", followerPcName: "Vic Buchanan",     wiki: "Victory Buchanan", bck: "BCK_Psychopath",      statusKey: "G_CompanionStatus_Victory",  where: "Aspen (Little Hell)",
      deadKeys: ["c2101_Psychopath_Dead"], arrestedKeys: ["c2101_Psychopath_Arrested"],
      metPatterns: [/^c2101_Psychopath_/i, /^a1001_ThePsychopath_State$/i, /^G_Victory_/i] },
    { id: "9",  name: "Pizepi Joren",     followerPcName: "Pizepi",           wiki: "Pizepi Joren",     bck: "BCK_PizepiJoren",     statusKey: "G_CompanionStatus_Pizepi",   where: "Aspen (Little Hell)",
      warningPrefixes: ["G_Pizepi_AttackWarnings_"],
      metPatterns: [/^c2101_TheGift_Pizepi/i, /^G_Pizepi_/i] },
  ];
  const COMPANION_BY_ID = new Map(COMPANIONS.map(c => [c.id, c]));

  function pcs(doc) { return children(child(rootOf(doc), "pcs"), "pc"); }
  function rosterPcs(doc) { return children(child(rootOf(doc), "rosterpcs"), "pc"); }
  function nonPartyCnpcs(doc) { return children(child(rootOf(doc), "nonPartyCnpcs"), "pc"); }
  function allReservePcs(doc) {
    return [
      ...rosterPcs(doc).map(pc => ({ pc, source: "roster" })),
      ...hqCnpcs(doc).map(pc => ({ pc, source: "cnpc" })),
    ];
  }
  function isCompanion(pc) {
    const cid = text(pc, "companionId");
    return cid !== "" && cid !== "-1";
  }
  // The game doesn't remove a companion's <nonPartyCnpcs> entry when they
  // rejoin the squad, so a save can hold an old HQ copy of someone who is
  // actually in <pcs>. That copy is stale and isn't really at Ranger HQ.
  function isStaleCnpc(pc) {
    if (pcLocation(pc) !== "cnpc" || !isCompanion(pc)) return false;
    const cid = text(pc, "companionId");
    return pcs(pc.ownerDocument).some(p => text(p, "companionId") === cid);
  }
  // Companions and Rangers actually waiting at Ranger HQ (stale copies left out).
  function hqCnpcs(doc) { return nonPartyCnpcs(doc).filter(pc => !isStaleCnpc(pc)); }
  function companionStatusKeys(comp) { return [comp.statusKey, ...(comp.altStatusKeys || [])]; }
  function setCompanionStatus(doc, comp, v) {
    const keys = companionStatusKeys(comp);
    for (const k of keys) if (k === comp.statusKey || getGlobal(doc, k) !== undefined) setGlobal(doc, k, v);
  }
  function companionInfo(pc) {
    const cid = text(pc, "companionId");
    return COMPANION_BY_ID.get(cid) || null;
  }
  function pcLocation(pc) {
    const p = pc && pc.parentNode ? pc.parentNode.nodeName : "";
    if (p === "pcs") return "active";
    if (p === "rosterpcs") return "roster";
    if (p === "nonPartyCnpcs") return "cnpc";
    return "";
  }
  function pcName(pc, i) {
    const custom = text(pc, "displayName");
    if (custom) return custom;
    const comp = companionInfo(pc);
    if (comp) return comp.name;
    const bck = children(child(pc, "perks"), "perk").map(p => text(p, "perkname")).find(n => n.startsWith("BCK_"));
    // Companions are named after their background code (BCK_LuciaWesson).
    if (bck && isCompanion(pc)) return prettyCode(bck);
    const list = pc && pc.parentNode ? children(pc.parentNode, "pc") : pcs(pc.ownerDocument);
    return "Ranger " + ((i === undefined ? list.indexOf(pc) : i) + 1);
  }
  function companionPortrait(comp) {
    if (!comp || typeof WikiPortraits === "undefined") return null;
    return WikiPortraits.companions[comp.id] || null;
  }
  function pcPortrait(pc) {
    if (typeof WikiPortraits === "undefined") return null;
    const comp = companionInfo(pc);
    if (comp) return companionPortrait(comp);
    const name = text(pc, "portraitName");
    if (name) {
      const hit = WikiPortraits.byName[name] || WikiPortraits.byName[name.replace(/-/g, "_")];
      if (hit) return { title: pcName(pc), img: hit, url: null };
    }
    const bck = children(child(pc, "perks"), "perk").map(p => text(p, "perkname")).find(n => n.startsWith("BCK_"));
    if (bck) {
      const key = bck.slice(4);
      const hit = WikiPortraits.byName[key] || WikiPortraits.byName[key.replace(/-/g, "_")];
      if (hit) return { title: pcName(pc), img: hit, url: null };
    }
    return null;
  }

  // Summarises all 8 story companions from <pcs>, <nonPartyCnpcs>, and <globals>.
  // Only companions with an actual <pc> in the save can be moved in or out of
  // the active squad; unmet or unrecruited ones stay locked so the save stays safe.
  function companionRoster(doc) {
    const activeById = new Map();
    for (const pc of pcs(doc)) if (isCompanion(pc)) activeById.set(text(pc, "companionId"), pc);
    const reserveById = new Map();
    for (const pc of hqCnpcs(doc)) if (isCompanion(pc)) reserveById.set(text(pc, "companionId"), pc);
    const globals = listGlobals(doc);
    const globalMap = new Map(globals.map(g => [g.k, g.v]));
    const isTruthyFlag = k => { const v = globalMap.get(k); return v !== undefined && v !== "" && v !== "0"; };

    const entries = COMPANIONS.map(comp => {
      const activePc = activeById.get(comp.id) || null;
      const reservePc = reserveById.get(comp.id) || null;
      const statusVal = companionStatusKeys(comp).map(k => globalMap.get(k)).find(v => v !== undefined);
      const portrait = companionPortrait(comp);

      if (activePc) return { ...comp, state: "active", pc: activePc, portrait, canMove: true };
      if (reservePc) {
        const left = statusVal === "3" || (comp.leaveKeys || []).some(isTruthyFlag);
        return { ...comp, state: left ? "left" : "hq", pc: reservePc, portrait, canMove: true };
      }
      if ((comp.deadKeys || []).some(isTruthyFlag)) return { ...comp, state: "dead", pc: null, portrait, canMove: false };
      if ((comp.arrestedKeys || []).some(isTruthyFlag)) return { ...comp, state: "arrested", pc: null, portrait, canMove: false };
      const hasStatus = statusVal !== undefined && statusVal !== "" && statusVal !== "0";
      const hasMetFlag = globals.some(g => g.v !== "" && g.v !== "0" && (comp.metPatterns || []).some(re => re.test(g.k)));
      if (hasStatus || hasMetFlag) return { ...comp, state: "met", pc: null, portrait, canMove: false };
      return { ...comp, state: "unmet", pc: null, portrait, canMove: false };
    });

    return {
      entries,
      total: entries.length,
      metCount: entries.filter(e => e.state !== "unmet").length,
      activeCount: entries.filter(e => e.state === "active").length,
      hqCount: entries.filter(e => e.state === "hq" || e.state === "left").length,
    };
  }

  function copyPlacement(fromPc, toPc) {
    if (!fromPc || !toPc) return;
    for (const tag of ["position", "rotation"]) {
      const keep = child(fromPc, tag), old = child(toPc, tag);
      if (keep && old) old.replaceWith(keep.cloneNode(true));
      else if (keep) toPc.append(keep.cloneNode(true));
    }
  }

  function clearCompanionLeaveFlags(doc, comp) {
    if (!comp) return;
    for (const k of comp.leaveKeys || []) deleteGlobal(doc, k);
    for (const prefix of comp.warningPrefixes || []) {
      for (const g of listGlobals(doc)) if (g.k.startsWith(prefix)) g.node.remove();
    }
  }

  // Moves an existing reserve character (<rosterpcs> or <nonPartyCnpcs>) into
  // the active squad (<pcs>). Copies the lead member's position so they spawn
  // beside the squad, and updates companion status globals when applicable.
  function addToSquad(doc, pc) {
    const loc = pcLocation(pc);
    if (loc === "active") throw new Error(`${pcName(pc)} is already in the active squad.`);
    if (loc !== "roster" && loc !== "cnpc") throw new Error(`${pcName(pc)} isn't in reserve at Ranger HQ.`);
    if (isCompanion(pc)) {
      const cid = text(pc, "companionId");
      if (pcs(doc).some(p => text(p, "companionId") === cid)) {
        throw new Error(`${pcName(pc)} is already in the active squad.`);
      }
    }
    const lead = pcs(doc)[0];
    if (lead) copyPlacement(lead, pc);
    ensure(rootOf(doc), "pcs").append(pc);
    if (isCompanion(pc)) removeCnpcCopies(doc, text(pc, "companionId"));
    const comp = companionInfo(pc);
    if (comp) {
      setCompanionStatus(doc, comp, "1");
      clearCompanionLeaveFlags(doc, comp);
    }
    const count = pcs(doc).length;
    return { pc, count, overCap: count > GAME_PARTY_CAP };
  }

  // Drops every <nonPartyCnpcs> entry for a companion who is now in <pcs>.
  function removeCnpcCopies(doc, cid) {
    for (const p of nonPartyCnpcs(doc)) if (text(p, "companionId") === cid) p.remove();
  }

  // Moves an active squad member into reserve at Ranger HQ: custom/premade
  // Rangers go to <rosterpcs>, story companions go to <nonPartyCnpcs>.
  function moveToReserve(doc, pc) {
    if (pcLocation(pc) !== "active") throw new Error(`${pcName(pc)} isn't in the active squad.`);
    if (pcs(doc).length <= 1) throw new Error("You need at least one active squad member.");
    if (isCompanion(pc)) {
      // Take the place of any stale HQ copy so the companion is listed once.
      const cid = text(pc, "companionId");
      const stale = nonPartyCnpcs(doc).filter(p => text(p, "companionId") === cid);
      if (stale.length) stale[0].replaceWith(pc);
      else ensure(rootOf(doc), "nonPartyCnpcs").append(pc);
      for (const old of stale.slice(1)) old.remove();
      const comp = companionInfo(pc);
      if (comp) setCompanionStatus(doc, comp, "2");
      return { pc, destination: "nonPartyCnpcs", count: pcs(doc).length };
    }
    ensure(rootOf(doc), "rosterpcs").append(pc);
    return { pc, destination: "rosterpcs", count: pcs(doc).length };
  }
  // Wasteland 3 point costs: attributes cost 1 point per rank (1..10);
  // skills cost 1,1,1, 2,2, 3,3, 4, 5, 6 per rank (28 total for rank 10).
  const SKILL_RANK_COSTS = [0, 1, 1, 1, 2, 2, 3, 3, 4, 5, 6];
  const SKILL_CUMULATIVE_COSTS = [0, 1, 2, 3, 5, 7, 10, 13, 17, 22, 28];

  function skillPointCost(fromLevel, toLevel) {
    const a = Math.min(10, Math.max(0, Math.trunc(Number(fromLevel) || 0)));
    const b = Math.min(10, Math.max(0, Math.trunc(Number(toLevel) || 0)));
    return SKILL_CUMULATIVE_COSTS[b] - SKILL_CUMULATIVE_COSTS[a];
  }
  function attributePointCost(fromLevel, toLevel) {
    const a = Math.min(10, Math.max(1, Math.trunc(Number(fromLevel) || 1)));
    const b = Math.min(10, Math.max(1, Math.trunc(Number(toLevel) || 1)));
    return b - a;
  }

  // The game gives 1 skill point, once, for each Intelligence rank above 1
  // (only even ranks before patch 1.3.0). Negative when Intelligence is lowered.
  function intelligenceSkillPoints(fromLevel, toLevel) {
    const rank = v => Math.min(10, Math.max(1, Math.trunc(Number(v) || 1)));
    return rank(toLevel) - rank(fromLevel);
  }

  // Deducts or refunds unspent attribute, skill or perk points when a
  // stat changes. If a stat is raised beyond available points, unpaid points
  // are tracked per (pc, statKey) so lowering it back does not conjure extra
  // points, while lowering a pre-existing stat still refunds real points.
  function spendAvailablePoints(pc, tag, cost, opts = {}) {
    const avail = Math.max(0, parseInt(text(pc, tag), 10) || 0);
    if (!cost) return { remaining: avail, spent: 0, over: 0, refunded: 0 };

    const tracker = opts.tracker;
    const key = opts.key;
    const getFree = () => {
      if (!tracker || !key) return 0;
      const map = tracker.get(pc);
      const raw = map ? (map.get(key) || 0) : 0;
      return opts.maxFree !== undefined ? Math.min(raw, Math.max(0, opts.maxFree)) : raw;
    };
    const setFree = n => {
      if (!tracker || !key) return;
      let map = tracker.get(pc);
      if (!map) { map = new Map(); tracker.set(pc, map); }
      if (n > 0) map.set(key, n); else map.delete(key);
    };

    if (cost > 0) {
      const spent = Math.min(avail, cost);
      const over = cost - spent;
      if (over > 0) setFree(getFree() + over);
      const remaining = avail - spent;
      if (spent > 0) setText(pc, tag, String(remaining));
      return { remaining, spent, over, refunded: 0 };
    }
    const back = -cost;
    const free = getFree();
    const absorbed = Math.min(free, back);
    if (absorbed > 0) setFree(free - absorbed);
    const refunded = back - absorbed;
    const remaining = Math.min(INT_MAX, avail + refunded);
    if (refunded > 0) setText(pc, tag, String(remaining));
    return { remaining, spent: 0, over: 0, refunded };
  }

  function setAllAttributes(pc, value) {
    let n = 0;
    for (const a of ATTRIBUTES) if (setText(pc, a, value)) n++;
    return n;
  }
  function findSkill(pc, id) { return children(child(pc, "skills"), "skill").find(s => text(s, "skillId") === String(id)) || null; }
  function setSkill(pc, id, level) {
    let s = findSkill(pc, id);
    if (!s) {
      const doc = pc.ownerDocument;
      s = newEl(doc, "skill");
      s.append(newEl(doc, "skillId", id), newEl(doc, "level", level));
      ensure(pc, "skills").append(s);
      return true;
    }
    return setText(s, "level", level);
  }

  // Perks whose ability the game grants when the perk is picked in game, so it
  // has to be added alongside. The first 9 are from a real save; the rest
  // follow the same naming.
  const PERK_ABILITIES = {
    PRK_SniperRifles_MarkTarget: "ABL_MarkTarget",
    PRK_BigGuns_SuppressingFire: "ABL_HMG_SuppressingFire",
    PRK_Explosives_MortarBlast: "ABL_RocketLauncher_MortarBlast",
    PRK_SmallArms_TrickShot: "ABL_Handgun_TrickShot",
    PRK_WeirdScience_Overcharge: "ABL_Energy_Overcharge",
    PRK_AutomaticWeapons_PuncturingShot: "ABL_AssaultRifle_PuncturingShot",
    PRK_AutomaticWeapons_SprayNPray: "ABL_SMG_SprayNPray",
    PRK_Leadership_Demoralize: "ABL_Leadership_Demoralize",
    PRK_Leadership_Rally: "ABL_Leadership_Rally",
    PRK_BigGuns_PressureCooker: "ABL_Flamethrower_PressureCooker",
    PRK_Brawling_ShaolinSurprise: "ABL_Brawling_ShaolinSurprise",
    PRK_MeleeCombat_BleedingStrike: "ABL_Bladed_BleedingStrike",
    PRK_MeleeCombat_HackNSlash: "ABL_MeleeCombat_HackNSlash",
    PRK_MeleeCombat_StunningBlow: "ABL_Blunt_StunningBlow",
    PRK_SmallArms_ShredderShot: "ABL_Shotgun_ShredderShot",
    PRK_WeirdScience_ConductiveBeams: "ABL_Hazard_ConductiveBeams",
  };

  // Maps PRK_<Prefix>_* codes to their skill lane and required skill level.
  const PERK_SKILL_LANES = {
    AnimalWhisperer: { skillId: "210", label: "Animal Whisperer" },
    ArmorModding: { skillId: "560", label: "Armor Modding" },
    AutomaticWeapons: { skillId: "10", label: "Automatic Weapons" },
    Barter: { skillId: "220", label: "Barter" },
    BigGuns: { skillId: "30", label: "Big Guns" },
    Brawling: { skillId: "40", label: "Brawling" },
    Explosives: { skillId: "240", label: "Explosives" },
    FirstAid: { skillId: "250", label: "First Aid" },
    Leadership: { skillId: "260", label: "Leadership" },
    Mechanics: { skillId: "280", label: "Mechanics" },
    MeleeCombat: { skillId: "20", label: "Melee Combat" },
    NerdStuff: { skillId: "230", label: "Nerd Stuff" },
    SmallArms: { skillId: "60", label: "Small Arms" },
    SneakyShit: { skillId: "550", label: "Sneaky Shit" },
    SniperRifles: { skillId: "80", label: "Sniper Rifles" },
    Survival: { skillId: "290", label: "Survival" },
    ToasterRepair: { skillId: "310", label: "Toaster Repair" },
    WeaponModding: { skillId: "320", label: "Weapon Modding" },
    WeirdScience: { skillId: "330", label: "Weird Science" },
  };

  function perkLaneInfo(code, desc = "") {
    const parts = (code || "").split("_");
    const group = parts[1] || "";
    const lane = PERK_SKILL_LANES[group];
    const m = /^([A-Za-z ]+?)\s+(\d+):\s*(.*)$/.exec(desc || "");
    if (lane) {
      let cleanDesc = desc || "";
      let reqLevel = 0;
      if (m) {
        reqLevel = parseInt(m[2], 10) || 0;
        cleanDesc = m[3];
      } else {
        const plainPrefix = new RegExp("^" + lane.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":\\s*", "i");
        cleanDesc = cleanDesc.replace(plainPrefix, "");
      }
      return { laneKey: "skill:" + lane.skillId, laneLabel: lane.label, skillId: lane.skillId, reqLevel, cleanDesc };
    }
    if (group === "Generic") {
      return { laneKey: "general", laneLabel: "General", skillId: null, reqLevel: 0, cleanDesc: desc || "" };
    }
    return { laneKey: "special", laneLabel: "Special & story rewards", skillId: null, reqLevel: 0, cleanDesc: desc || "" };
  }

  // Skill and General perks cost 1 perk point. Story and Ranger HQ rewards are free.
  function perkCostsPoint(code) {
    return /^PRK_/.test(code) && perkLaneInfo(code).laneKey !== "special";
  }
  // Perks the character still has although their skill is now too low. The game
  // keeps them in the save without giving their perk points back.
  function unmetPerks(pc, descOf) {
    return perkNodes(pc).map(p => text(p, "perkname")).filter(code => {
      const lane = perkLaneInfo(code, descOf(code));
      if (!lane.skillId) return false;
      const skill = findSkill(pc, lane.skillId);
      return (skill ? parseInt(text(skill, "level"), 10) || 0 : 0) < Math.max(1, lane.reqLevel);
    });
  }

  function perkNodes(pc) { return children(child(pc, "perks"), "perk"); }
  function hasPerk(pc, code) { return perkNodes(pc).some(p => text(p, "perkname") === code); }
  function abilities(pc) { return children(child(pc, "abilities"), "ability"); }
  function hasAbility(pc, code) { return abilities(pc).some(a => a.textContent === code); }
  function addAbility(pc, code) {
    if (hasAbility(pc, code)) return false;
    ensure(pc, "abilities").append(newEl(pc.ownerDocument, "ability", code));
    return true;
  }
  function removeAbility(pc, code) {
    const a = abilities(pc).find(x => x.textContent === code);
    if (a) a.remove();
    return !!a;
  }
  // Removing a perk only removes an ability that was added with it here, unless
  // withAbility is set (used when the perk's point is given back).
  const abilitiesAddedWithPerk = new WeakMap();
  function addPerk(pc, code) {
    if (hasPerk(pc, code)) return { added: false, ability: null };
    const doc = pc.ownerDocument;
    const p = newEl(doc, "perk");
    p.append(newEl(doc, "perkname", code));
    ensure(pc, "perks").append(p);
    const abl = PERK_ABILITIES[code];
    if (abl && addAbility(pc, abl)) {
      if (!abilitiesAddedWithPerk.has(pc)) abilitiesAddedWithPerk.set(pc, new Set());
      abilitiesAddedWithPerk.get(pc).add(abl);
      return { added: true, ability: abl };
    }
    return { added: true, ability: null };
  }
  function removePerk(pc, code, { withAbility = false } = {}) {
    const p = perkNodes(pc).find(x => text(x, "perkname") === code);
    if (!p) return { removed: false, ability: null };
    p.remove();
    const abl = PERK_ABILITIES[code];
    const ours = abilitiesAddedWithPerk.get(pc);
    // Not forgotten here, so undo then remove again still takes the ability.
    if (abl && (withAbility || (ours && ours.has(abl)))) {
      return { removed: true, ability: removeAbility(pc, abl) ? abl : null };
    }
    return { removed: true, ability: null };
  }
  // Background (BCK_) and quirk (QRK_) are perks too; there is one of each.
  function setSinglePerk(pc, prefix, code) {
    const current = perkNodes(pc).find(p => text(p, "perkname").startsWith(prefix));
    if (current && code) return setText(current, "perkname", code);
    if (current) { current.remove(); return true; }
    if (code) return addPerk(pc, code).added;
    return false;
  }

  // Status effects & mutations
  const MUTATIONS = [
    { code: "EFF_Radiation_AnimalReflexes", name: "Animal Reflexes", effect: "+5% evasion", good: true },
    { code: "EFF_Radiation_ChromaticSkin", name: "Chromatic Skin", effect: "+1s detection time", good: true },
    { code: "EFF_Radiation_ExtraElbow", name: "Extra Elbow", effect: "+25% throwing range", good: true },
    { code: "EFF_Radiation_FleshPocket", name: "Flesh Pocket", effect: "+1 quick slot", good: true },
    { code: "EFF_Radiation_HardenedSkeleton", name: "Hardened Skeleton", effect: "+4 armor", good: true },
    { code: "EFF_Radiation_HyperIntelligence", name: "Hyper-Intelligence", effect: "+5% XP", good: true },
    { code: "EFF_Radiation_ScaleSkin", name: "Scale Skin", effect: "+10% status resistance", good: true },
    { code: "EFF_Radiation_ThirdEye", name: "Third Eye", effect: "+5% crit chance", good: true },
    { code: "EFF_Radiation_WebbedToes", name: "Webbed Toes", effect: "+0.5 combat speed", good: true },
    { code: "EFF_Radiation_Nausea", name: "Nausea", effect: "-1 AP", good: false },
    { code: "EFF_Radiation_Shakes", name: "Shakes", effect: "-10% hit chance", good: false },
    { code: "EFF_Radiation_Weakness", name: "Weakness", effect: "-15% CON", good: false },
  ];
  function statusEffects(pc) { return children(child(pc, "statusEffects"), "statusEffect"); }
  function hasStatusEffect(pc, code) { return statusEffects(pc).some(s => text(s, "name") === code); }
  // turnsRemaining 1 matches how permanent mutations appear in real saves.
  function addStatusEffect(pc, code, turns = 1) {
    if (hasStatusEffect(pc, code)) return false;
    const doc = pc.ownerDocument;
    const s = newEl(doc, "statusEffect");
    s.append(newEl(doc, "name", code), newEl(doc, "turnsRemaining", turns));
    ensure(pc, "statusEffects").append(s);
    return true;
  }
  function removeStatusEffect(pc, code) {
    const s = statusEffects(pc).find(x => text(x, "name") === code);
    if (s) s.remove();
    return !!s;
  }

  // Pets (animal companions) & special followers (<followers> + G_FollowerStatus_*)
  // Follower integer IDs verified against real saves and community XML tables.
  // G_FollowerStatus_* values: 1 = following, 2 = dismissed / in Kennel, 3 = dead.
  const FOLLOWERS = [
    { id: "37", name: "Major Tomcat", kind: "pet", unique: true, where: "Ambush Site (Prologue)",
      bonus: "+2% Strike rate (+4% with Spirit Animal)",
      statusKey: "G_FollowerStatus_MajorTom",
      effect: "EFF_AnimalCompanion_MajorTomcat", spiritEffect: "EFF_AnimalCompanion_MajorTomcat_SpiritAnimal" },
    { id: "20", name: "Polly", kind: "pet", unique: true, where: "Bizarre Exterior",
      bonus: "+5% Evasion (+10% with Spirit Animal)",
      statusKey: "G_FollowerStatus_Polly", deadKeys: ["o1001_Polly_Dead"],
      effect: "EFF_AnimalCompanion_Polly", spiritEffect: "EFF_AnimalCompanion_Polly_SpiritAnimal" },
    { id: "18", name: "Billy and Jean", kind: "pet", unique: true, where: "Hoon Homestead",
      bonus: "+10% Crit damage (+20% with Spirit Animal)",
      statusKey: "G_FollowerStatus_TwoHeadedGoat",
      effect: "EFF_AnimalCompanion_MountainGoatTwoHeaded", spiritEffect: "EFF_AnimalCompanion_MountainGoatTwoheaded_SpiritAnimal" },
    { id: "15", name: "Growler Cub", kind: "pet", where: "Aspen / Snowed Inn Resort",
      bonus: "+2 Armour (+4 with Spirit Animal)",
      statusKey: "G_FollowerStatus_BearCub",
      effect: "EFF_AnimalCompanion_BearCub", spiritEffect: "EFF_AnimalCompanion_BearCub_SpiritAnimal" },
    { id: "16", name: "Honey Badger", kind: "pet", where: "Massacre Site",
      bonus: "+1 Downed time (+2 with Spirit Animal)",
      statusKey: "G_FollowerStatus_HoneyBadger",
      effect: "EFF_AnimalCompanion_HoneyBadger", spiritEffect: "EFF_AnimalCompanion_HoneyBadger_SpiritAnimal" },
    { id: "17", name: "Young Bison", kind: "pet", where: "Knox Bison Ranch",
      bonus: "+5% Crit resistance (+10% with Spirit Animal)",
      statusKey: "G_FollowerStatus_Bison",
      effect: "EFF_AnimalCompanion_YoungBison", spiritEffect: "EFF_AnimalCompanion_YoungBison_SpiritAnimal" },
    { id: "13", name: "Waste Wolf", kind: "pet", where: "Bizarre Exterior / Aspen",
      bonus: "+5% Sneak attack damage (+10% with Spirit Animal)",
      statusKey: "G_FollowerStatus_Wolf",
      effect: "EFF_AnimalCompanion_WasteWolf", spiritEffect: "EFF_AnimalCompanion_WasteWolf_SpiritAnimal" },
    { id: "14", name: "Razorback", kind: "pet", where: "Department of Energy / Aspen",
      bonus: "+2 Penetration (+4 with Spirit Animal)",
      statusKey: "G_FollowerStatus_Wolverine",
      effect: "EFF_AnimalCompanion_Wolverine", spiritEffect: "EFF_AnimalCompanion_Wolverine_SpiritAnimal" },
    { id: "41", name: "Stag", kind: "pet", where: "Machine Commune / Aspen",
      bonus: "+10% Melee damage (+20% with Spirit Animal)",
      statusKey: "G_FollowerStatus_Stag",
      effect: "EFF_AnimalCompanion_Stag", spiritEffect: "EFF_AnimalCompanion_Stag_SpiritAnimal" },
    { id: "12", name: "Mountain Goat", kind: "pet", where: "Gett Family Homestead",
      bonus: "+10% Crit damage (+20% with Spirit Animal)",
      statusKey: "G_FollowerStatus_MountainGoat",
      effect: "EFF_AnimalCompanion_MountainGoat", spiritEffect: "EFF_AnimalCompanion_MountainGoat_SpiritAnimal" },
    { id: "10", name: "Pig", kind: "pet", where: "The Warrens",
      bonus: "+15 Constitution (+30 with Spirit Animal)",
      statusKey: "G_FollowerStatus_Pig",
      effect: "EFF_AnimalCompanion_Pig", spiritEffect: "EFF_AnimalCompanion_Pig_SpiritAnimal" },
    { id: "40", name: "Doe", kind: "pet", where: "Machine Commune",
      bonus: "+0.5s Detection time (+1s with Spirit Animal)",
      statusKey: "G_FollowerStatus_Doe",
      effect: "EFF_AnimalCompanion_Doe", spiritEffect: "EFF_AnimalCompanion_Doe_SpiritAnimal" },
    { id: "11", name: "Dog", kind: "pet", where: "Ranger HQ / Colorado Springs",
      bonus: "+0.1 Combat speed (+0.2 with Spirit Animal)",
      statusKey: "G_FollowerStatus_Dog",
      effect: "EFF_AnimalCompanion_Dog", spiritEffect: "EFF_AnimalCompanion_Dog_SpiritAnimal" },
    { id: "9",  name: "Cat", kind: "pet", where: "Ranger HQ / Colorado Springs",
      bonus: "+6% Crit chance (+12% with Spirit Animal)",
      statusKey: "G_FollowerStatus_Cat",
      effect: "EFF_AnimalCompanion_Cat", spiritEffect: "EFF_AnimalCompanion_Cat_SpiritAnimal" },
    { id: "39", name: "Fox", kind: "pet", where: "Arapaho Caravan / Garden of the Gods",
      bonus: "+3 Leadership range (+6 with Spirit Animal)",
      statusKey: "G_FollowerStatus_Fox",
      effect: "EFF_AnimalCompanion_Fox", spiritEffect: "EFF_AnimalCompanion_Fox_SpiritAnimal" },
    { id: "42", name: "Rabbit", kind: "pet", where: "Broadmoor Heights / Garden of the Gods",
      bonus: "+10% Initiative (+20% with Spirit Animal)",
      statusKey: "G_FollowerStatus_Rabbit",
      effect: "EFF_AnimalCompanion_Rabbit", spiritEffect: "EFF_AnimalCompanion_Rabbit_SpiritAnimal" },
    { id: "8",  name: "Chicken", kind: "pet", where: "Garden of the Gods",
      bonus: "+3% XP bonus (+6% with Spirit Animal)",
      statusKey: "G_FollowerStatus_Chicken",
      effect: "EFF_AnimalCompanion_Chicken", spiritEffect: "EFF_AnimalCompanion_Chicken_SpiritAnimal" },
    { id: "26", name: "Poultron", kind: "follower", unique: true, where: "Ranger HQ Coop",
      bonus: "Melee combat mech (assembled from 5 Cyborg Chickens)" },
    { id: "43", name: "Party Pal", kind: "follower", unique: true, where: "Machine Commune",
      bonus: "Disco bot with ranged energy attacks and healing aura",
      activeGlobals: [["b4001_PartyPal_isFollowing", "1"]] },
    { id: "34", name: "Soviet Robot", kind: "follower", unique: true, where: "Scar Collector Mine",
      bonus: "Ranged combat robot" },
    { id: "32", name: "Courageous", kind: "follower", unique: true, where: "Toaster Repair Academy",
      bonus: "Golden Toaster with ranged fire attacks" },
    { id: "30", name: "Clone (Male)", kind: "follower", where: "Ranger HQ Med Bay",
      bonus: "Humanoid melee fighter" },
    { id: "31", name: "Clone (Female)", kind: "follower", where: "Ranger HQ Med Bay",
      bonus: "Humanoid melee fighter" },
    { id: "23", name: "Cyborg Chicken", kind: "follower", where: "Sans Luxe / Colorado Springs",
      bonus: "Cyborg Chicken (collect 5 at Ranger HQ Coop for Poultron)" },
    { id: "1",  name: "The Provost", kind: "follower", unique: true, where: "The Warrens",
      bonus: "Revolver fighter whose shots can damage armour" },
    { id: "2",  name: "Night Terror", kind: "follower", unique: true, where: "Steeltown DLC",
      bonus: "Very tough melee fighter" },
    { id: "44", name: "Di", kind: "follower", unique: true, where: "Steeltown DLC",
      bonus: "Can use a repair kit ability",
      statusKey: "G_FollowerStatus_Di" },
    { id: "45", name: "Vinters (bear suit)", kind: "follower", unique: true, where: "Scrapyard by the Steeltown gates",
      bonus: "+15 Fire, cold and energy resistance (+30 with Spirit Animal)",
      statusKey: "G_FollowerStatus_BearSuit",
      effect: "EFF_DLC1_AnimalCompanion_BearSuit", spiritEffect: "EFF_DLC1_AnimalCompanion_BearSuit_SpiritAnimal" },
    { id: "46", name: "Pustule (proto-drool)", kind: "follower", unique: true, where: "Holy Detonation DLC",
      bonus: "Former Ranger who benefits from Holy Radiation" },
    { id: "49", name: "Uber Clone (Male)", kind: "follower", where: "Cheyenne Mountain (Holy Detonation DLC)",
      bonus: "Bigger, tougher clone" },
    { id: "50", name: "Uber Clone (Female)", kind: "follower", where: "Cheyenne Mountain (Holy Detonation DLC)",
      bonus: "Bigger, tougher clone" },
    { id: "51", name: "Flesh Prince (tumor)", kind: "follower", unique: true, where: "Cheyenne Mountain (Holy Detonation DLC)",
      bonus: "Regeneration 10 (20 with Spirit Animal)",
      effect: "EFF_DLC2_AnimalCompanion_FleshTumor", spiritEffect: "EFF_DLC2_AnimalCompanion_FleshTumor_SpiritAnimal" },
  ];
  const FOLLOWER_BY_ID = new Map(FOLLOWERS.map(f => [f.id, f]));
  // Every follower number the game defines (its follower enum, read from the game's
  // global-metadata.dat). 0 (not following) and 1000 (scripted scenes) are left out.
  const FOLLOWER_NUMBERS = [
    "TheProvost", "NightTerror", "Jola", "Quarex", "FADER", "GeneralClone", "ClonedChicken",
    "AnimalCompanion_Chicken", "AnimalCompanion_Cat", "AnimalCompanion_Pig", "AnimalCompanion_Dog",
    "AnimalCompanion_MountainGoat", "AnimalCompanion_WasteWolf", "AnimalCompanion_Wolverine",
    "AnimalCompanion_BearCub", "AnimalCompanion_HoneyBadger", "AnimalCompanion_YoungBison",
    "AnimalCompanion_TwoHeadedMountainGoat", "AnimalCompanion_CyborgChicken", "AnimalCompanion_Polly",
    "AnimalCompanion_CyborgChicken_Torso", "AnimalCompanion_CyborgChicken_LeftArm",
    "AnimalCompanion_CyborgChicken_LeftLeg", "AnimalCompanion_CyborgChicken_RightArm",
    "AnimalCompanion_CyborgChicken_RightLeg", "AnimalCompanion_CyborgChicken_Voltron",
    "AngelaDeth", "NitaGett", "Ralphy", "ClonedMale", "ClonedFemale", "BraveLittleToaster", "Woodson",
    "SovietBot", "SaleneCrow", "GoldStandard", "MajorTomcat", "AnimalCompanion_ArmoredBison",
    "AnimalCompanion_Fox", "AnimalCompanion_Doe", "AnimalCompanion_Stag", "AnimalCompanion_Rabbit",
    "Robot_PartyPal", "Di", "BearSuit", "ProtoDrool", "RepairBot", "Iridium", "ClonedMaleUpgrade",
    "ClonedFemaleUpgrade", "Tumor", "AnimalCompanion_MountainGoat_Radiated",
    "AnimalCompanion_WasteWolf_Radiated", "AnimalCompanion_Wolverine_Radiated",
  ].map((code, i) => ({ id: String(i + 1), code }));
  // Names for the numbers that aren't in FOLLOWERS (story characters and variants).
  const EXTRA_FOLLOWER_NAMES = {
    "3": "Jola", "4": "Quarex", "5": "FADER", "6": "General Clone", "7": "Cloned Chicken",
    "19": "Cyborg Chicken", "21": "Cyborg Chicken (torso)", "22": "Cyborg Chicken (left arm)",
    "24": "Cyborg Chicken (right arm)", "25": "Cyborg Chicken (right leg)",
    "27": "Angela Deth", "28": "Nita Gett", "29": "Ralphy", "33": "Woodson", "35": "Salene Crow",
    "36": "Gold Standard", "38": "Armoured Bison", "47": "Repair Bot", "48": "Iridium",
    "52": "Mountain Goat (radiated)", "53": "Waste Wolf (radiated)", "54": "Razorback (radiated)",
  };

  function followerInfo(id) {
    const key = String(id);
    return FOLLOWER_BY_ID.get(key) || (EXTRA_FOLLOWER_NAMES[key] ? { id: key, name: EXTRA_FOLLOWER_NAMES[key], kind: "follower", bonus: "", where: "" } : null);
  }
  function followerPortrait(id) {
    if (typeof WikiPortraits === "undefined" || !WikiPortraits.pets) return null;
    const img = WikiPortraits.pets[String(id)];
    const info = followerInfo(id);
    return img ? { title: info ? info.name : "Follower " + id, img, url: null } : null;
  }
  function followers(doc) { return children(child(rootOf(doc), "followers"), "followerdata"); }
  function animalCompanions(doc) { return children(child(rootOf(doc), "animalCompanions"), "animaldata"); }

  function followerOwnerName(pc) {
    if (!pc) return "";
    const custom = text(pc, "displayName");
    if (custom) return custom;
    const comp = companionInfo(pc);
    return comp ? comp.followerPcName : pcName(pc);
  }
  function followerOwnerPc(doc, name) {
    const target = (name || "").trim().toLowerCase();
    if (!target) return null;
    const all = [...pcs(doc), ...rosterPcs(doc), ...nonPartyCnpcs(doc)];
    return all.find(pc => {
      const comp = companionInfo(pc);
      const candidates = [text(pc, "displayName"), comp && comp.followerPcName, comp && comp.name, pcName(pc)];
      return candidates.some(c => c && c.trim().toLowerCase() === target);
    }) || null;
  }

  function applyPetEffect(pc, def) {
    if (!pc || !def || !def.effect) return;
    const spirit = hasPerk(pc, "PRK_AnimalWhisperer_SpiritAnimal") && def.spiritEffect;
    const want = spirit ? def.spiritEffect : def.effect;
    const other = spirit ? def.effect : def.spiritEffect;
    if (other) removeStatusEffect(pc, other);
    addStatusEffect(pc, want, 1);
  }
  function clearPetEffect(pc, def) {
    if (!pc || !def) return;
    if (def.effect) removeStatusEffect(pc, def.effect);
    if (def.spiritEffect) removeStatusEffect(pc, def.spiritEffect);
  }

  // Summarises active followers, dead pets, kennel pets, and all available pets/followers.
  function followerRoster(doc) {
    const activeNodes = followers(doc);
    const kennelNodes = animalCompanions(doc);
    const globalMap = new Map(listGlobals(doc).map(g => [g.k, g.v]));
    const isTruthyFlag = k => { const v = globalMap.get(k); return v !== undefined && v !== "" && v !== "0"; };

    const activeById = new Map();
    const activeList = activeNodes.map(node => {
      const id = text(node, "follower");
      const ownerName = text(node, "pcName");
      const ownerPc = followerOwnerPc(doc, ownerName);
      const info = followerInfo(id) || { id, name: "Follower #" + id, kind: "follower", bonus: "", where: "" };
      const item = { ...info, node, ownerName, ownerPc, portrait: followerPortrait(id), state: "active" };
      if (!activeById.has(id)) activeById.set(id, []);
      activeById.get(id).push(item);
      return item;
    });

    const kennelIds = new Set(kennelNodes.filter(n => !text(n, "pcName").trim()).map(n => text(n, "follower")));

    const entries = FOLLOWERS.map(def => {
      const activeItems = activeById.get(def.id) || [];
      const portrait = followerPortrait(def.id);
      const statusVal = def.statusKey ? globalMap.get(def.statusKey) : undefined;
      const deadFlag = (def.deadKeys || []).some(isTruthyFlag);
      if (activeItems.length) {
        return { ...def, state: "active", activeItems, portrait };
      }
      if (statusVal === "3" || deadFlag) {
        return { ...def, state: "dead", activeItems: [], portrait };
      }
      if (statusVal === "2" || kennelIds.has(def.id)) {
        return { ...def, state: "kennel", activeItems: [], portrait };
      }
      return { ...def, state: "available", activeItems: [], portrait };
    });

    const entryById = new Map(entries.map(e => [e.id, e]));
    const numbered = FOLLOWER_NUMBERS.map(({ id, code }) => {
      const activeItems = activeById.get(id) || [];
      const known = entryById.get(id);
      return known ? { ...known, code }
        : { ...followerInfo(id), code, activeItems, portrait: followerPortrait(id), state: activeItems.length ? "active" : "available" };
    });

    return {
      active: activeList,
      entries,
      numbered,
      activeCount: activeList.length,
      deadCount: entries.filter(e => e.state === "dead").length,
      kennelCount: entries.filter(e => e.state === "kennel").length,
    };
  }

  function addOrReviveFollower(doc, id, ownerPc) {
    const key = String(id);
    if (!/^\d+$/.test(key)) throw new Error("Not a valid follower id: " + id);
    const owner = ownerPc || pcs(doc)[0];
    if (!owner) throw new Error("No active squad member to assign this pet to.");
    const ownerName = followerOwnerName(owner);
    const def = FOLLOWER_BY_ID.get(key) || null;

    const node = newEl(doc, "followerdata");
    const pos = child(owner, "position");
    const rot = child(owner, "rotation");
    node.append(
      newEl(doc, "follower", key),
      newEl(doc, "pcName", ownerName),
      pos ? pos.cloneNode(true) : (() => { const p = newEl(doc, "position"); p.append(newEl(doc, "x", "0"), newEl(doc, "y", "0"), newEl(doc, "z", "0")); return p; })(),
      rot ? rot.cloneNode(true) : newEl(doc, "rotation", "0"));
    ensure(rootOf(doc), "followers").append(node);

    // Sync patch 1.4+ Kennel entry if one exists for this pet.
    const kennelMatch = animalCompanions(doc).find(n => text(n, "follower") === key && !text(n, "pcName").trim());
    if (kennelMatch) setText(kennelMatch, "pcName", ownerName);

    if (def) {
      if (def.statusKey) setGlobal(doc, def.statusKey, "1");
      for (const k of def.deadKeys || []) deleteGlobal(doc, k);
      for (const [k, v] of def.activeGlobals || []) setGlobal(doc, k, v);
      applyPetEffect(owner, def);
    }
    return { node, ownerName, def };
  }

  function reassignFollower(doc, followerNode, newOwnerPc) {
    if (!followerNode || !newOwnerPc) return false;
    const key = text(followerNode, "follower");
    const def = FOLLOWER_BY_ID.get(key) || null;
    const oldOwnerName = text(followerNode, "pcName");
    const oldOwner = followerOwnerPc(doc, oldOwnerName);
    const newOwnerName = followerOwnerName(newOwnerPc);
    if (oldOwner === newOwnerPc && oldOwnerName === newOwnerName) return false;

    setText(followerNode, "pcName", newOwnerName);
    copyPlacement(newOwnerPc, followerNode);

    const kennelMatch = animalCompanions(doc).find(n => text(n, "follower") === key && text(n, "pcName") === oldOwnerName);
    if (kennelMatch) setText(kennelMatch, "pcName", newOwnerName);

    if (def) {
      const stillOwnedByOld = oldOwner && followers(doc).some(n => n !== followerNode && text(n, "follower") === key && followerOwnerPc(doc, text(n, "pcName")) === oldOwner);
      if (oldOwner && !stillOwnedByOld) clearPetEffect(oldOwner, def);
      applyPetEffect(newOwnerPc, def);
    }
    return true;
  }

  function removeFollower(doc, followerNode) {
    if (!followerNode) return false;
    const key = text(followerNode, "follower");
    const def = FOLLOWER_BY_ID.get(key) || null;
    const oldOwnerName = text(followerNode, "pcName");
    const oldOwner = followerOwnerPc(doc, oldOwnerName);
    followerNode.remove();

    const kennelMatch = animalCompanions(doc).find(n => text(n, "follower") === key && text(n, "pcName") === oldOwnerName);
    if (kennelMatch) setText(kennelMatch, "pcName", "");

    const remaining = followers(doc).filter(n => text(n, "follower") === key);
    if (def) {
      if (!remaining.length && def.statusKey) setGlobal(doc, def.statusKey, "2");
      const stillOwnedByOld = oldOwner && remaining.some(n => followerOwnerPc(doc, text(n, "pcName")) === oldOwner);
      if (oldOwner && !stillOwnedByOld) clearPetEffect(oldOwner, def);
    }
    return true;
  }

  // Equipment
  // Real gear codes start ITM_, ITM_DLCn_ or ITM_Crafting_ (crafted gear).
  // Recipes (…_Recipe_Equip_…) have the same names but aren't gear.
  const gear = kind => new RegExp(`^ITM_(DLC\\d_)?(Crafting_|Crafing_)?Equip_${kind}`);
  const GEAR_SLOTS = [
    { slot: 1, label: "Primary weapon", accepts: gear("Weapon_") },
    { slot: 2, label: "Secondary weapon", accepts: gear("Weapon_") },
    { slot: 28, label: "Helmet", accepts: gear("Armor_Helmet") },
    { slot: 3, label: "Body armor", accepts: gear("Armor_Chest") },
    { slot: 26, label: "Leg armor", accepts: gear("Armor_Legs") },
    { slot: 4, label: "Trinket / Weird Science", accepts: gear("(Trinket|WeirdScience)_") },
  ];
  const OTHER_SLOTS = {
    5: "Outfit (chest)", 6: "Outfit (legs)", 11: "Outfit (headwear)", 12: "Head", 13: "Hair", 14: "Facial hair / face",
    23: "Quick slot 1", 24: "Quick slot 2", 25: "Quick slot 3", 29: "Quick slot 4",
  };
  const QUICK_SLOTS = [23, 24, 25, 29];
  function slotLabel(slot) {
    const g = GEAR_SLOTS.find(s => s.slot === +slot);
    return g ? g.label : OTHER_SLOTS[slot] || "Slot " + slot;
  }
  function equipped(pc, slot) { return children(child(pc, "equipment"), "item").find(i => text(i, "slot") === String(slot)) || null; }
  function moveToInventory(doc, it) {
    setText(it, "slot", 0);
    const inv = inventory(doc);
    inv.insertBefore(it, inv.firstElementChild);
  }
  // Copies an equipped item (mods, loaded ammo and all) into the inventory,
  // leaving the original in its slot.
  function duplicateToInventory(doc, it) {
    const copy = it.cloneNode(true);
    setText(copy, "uid", uuid());
    moveToInventory(doc, copy);
    return copy;
  }
  function checkFitsSlot(slot, code) {
    const def = GEAR_SLOTS.find(s => s.slot === +slot);
    if (def && !def.accepts.test(code)) throw new Error(`${displayName(code)} can't go in the ${def.label} slot.`);
  }
  function putInSlot(pc, slot, item) {
    const current = equipped(pc, slot);
    if (current) moveToInventory(pc.ownerDocument, current);
    setText(item, "slot", slot);
    ensure(pc, "equipment").append(item);
    return item;
  }
  // Moves an item from the shared inventory into a gear slot; whatever was in
  // the slot goes back to the inventory. A stack gives up one item.
  function equip(pc, slot, invItem) {
    checkFitsSlot(slot, text(invItem, "templateName"));
    const qty = parseInt(text(invItem, "quantity"), 10) || 1;
    if (qty === 1) return putInSlot(pc, slot, invItem);
    setText(invItem, "quantity", qty - 1);
    const single = invItem.cloneNode(true);
    setText(single, "quantity", 1);
    setText(single, "uid", uuid());
    return putInSlot(pc, slot, single);
  }
  function equipNew(pc, slot, code) {
    checkFitsSlot(slot, code);
    return putInSlot(pc, slot, makeItem(pc.ownerDocument, code, 1));
  }
  // Outfit codes that could replace an outfit piece: same body part, same
  // body type (Male/Female) as what's worn now. null for slots we don't swap.
  const OUTFIT_PARTS = { 5: ["Chest"], 6: ["Legs"], 11: ["Helmet"] };
  function outfitOptions(pc, it) {
    const parts = OUTFIT_PARTS[text(it, "slot")];
    if (!parts) return null;
    const tokens = c => c.split("_");
    const bodyType = tokens(text(it, "templateName")).find(t => t === "Male" || t === "Female") ||
      children(child(pc, "equipment"), "item").map(i => tokens(text(i, "templateName")).find(t => t === "Male" || t === "Female")).find(Boolean);
    const partOf = c => tokens(c).find(t => /^(Chest|Legs|Helmet|Head|Hair|Beard|Feet|Hands|Eyes|Face)$/.test(t)) || null;
    return metaData.Outfits.filter(c => {
      if (isDevCode(c)) return false;
      const t = tokens(c);
      const g = t.find(x => x === "Male" || x === "Female");
      return (!g || !bodyType || g === bodyType) && parts.includes(partOf(c));
    });
  }

  function unequip(pc, slot) {
    const it = equipped(pc, slot);
    if (it) moveToInventory(pc.ownerDocument, it);
    return it;
  }

  // Mods: <item>…<mods><mod>CODE</mod>…</mods></item>.
  // The save doesn't say which mod slots a weapon has, so the rules come from
  // the code names: melee weapons take melee mods, other weapons take any gun
  // mod (not every gun has every slot), armour takes mods for its body part.
  // One mod per type: one Barrel, one Scope…, one mod per armour piece.
  const MOD_CODE = /^ITM_(?:Crafting_)?(?:WeaponMod_(Melee|Ranged)_([A-Za-z]+)|ArmorMod_(Chest|Helmet|Legs))_/;
  const MELEE_WEAPON = /^ITM_(DLC\d_)?(Crafting_|Crafing_)?Equip_Weapon_(Bladed|Blunt|Brawling|Melee)_/;
  const ARMOR_PART = /^ITM_(DLC\d_)?(Crafting_|Crafing_)?Equip_Armor_(Chest|Helmet|Legs)/;
  // "Melee", "Ranged", "Chest", "Helmet", "Legs", or null if the item takes no mods.
  function modGroup(itemCode) {
    if (gear("Weapon_").test(itemCode)) return MELEE_WEAPON.test(itemCode) ? "Melee" : "Ranged";
    const armor = ARMOR_PART.exec(itemCode);
    return armor ? armor[3] : null;
  }
  function modInfo(modCode) {
    const m = MOD_CODE.exec(modCode);
    if (!m) return null;
    return m[3] ? { group: m[3], type: m[3], slot: m[3] } : { group: m[1], type: m[1] + "_" + m[2], slot: m[2] };
  }
  function modFits(itemCode, modCode) {
    const info = modInfo(modCode);
    return !!info && info.group === modGroup(itemCode);
  }
  let modCodes = null;
  function modOptions(itemCode) {
    if (!modGroup(itemCode)) return [];
    modCodes ??= metaData.Items.filter(c => modInfo(c) && !isDevCode(c));
    return modCodes.filter(c => modFits(itemCode, c));
  }
  function itemMods(item) { return children(child(item, "mods"), "mod").map(m => m.textContent); }
  function returnModToInventory(doc, modCode) {
    if (ITEM_CODE.test(modCode) && !isOutfitItem(modCode)) addInventoryItem(doc, modCode, 1);
  }
  // Returns the code of the mod it replaced, or null. Any replaced mod goes back to inventory.
  function addMod(item, modCode) {
    const itemCode = text(item, "templateName");
    if (!modFits(itemCode, modCode)) throw new Error(`${displayName(modCode)} can't go on ${displayName(itemCode)}.`);
    const type = modInfo(modCode).type;
    const list = ensure(item, "mods");
    const same = children(list, "mod").find(m => modInfo(m.textContent)?.type === type);
    if (!same) { list.append(newEl(item.ownerDocument, "mod", modCode)); return null; }
    const old = same.textContent;
    same.textContent = modCode;
    returnModToInventory(item.ownerDocument, old);
    return old;
  }
  // Moves one mod from the shared inventory onto an item; any replaced mod goes back to inventory.
  function addModFromInventory(item, invItem) {
    const old = addMod(item, text(invItem, "templateName"));
    const qty = parseInt(text(invItem, "quantity"), 10) || 1;
    if (qty <= 1) invItem.remove();
    else setText(invItem, "quantity", qty - 1);
    return old;
  }
  function removeMod(item, modCode) {
    const list = child(item, "mods");
    const m = children(list, "mod").find(x => x.textContent === modCode);
    if (!m) return false;
    m.remove();
    if (!children(list, "mod").length) list.remove();
    returnModToInventory(item.ownerDocument, modCode);
    return true;
  }

  // Vehicles
  // Player turrets are ITM_Vehicle_Turret_X with a matching ITM_VehicleWeapon_Turret_X
  // unlock. The rest are enemy turrets. VehicleWeapon codes are unlocks, not parts.
  const playerTurret = {
    test(code) {
      const m = /^ITM_Vehicle_Turret_(\w+)$/.exec(code);
      return !!m && metaData.Items.includes("ITM_VehicleWeapon_Turret_" + m[1]);
    },
  };
  const VEHICLE_SLOTS = {
    1: { label: "Turret", accepts: playerTurret },
    18: { label: "Armor", accepts: /^ITM_VehicleArmor_/ },
    19: { label: "Hood ornament", accepts: /^ITM_VehicleHood_/ },
    21: { label: "Horn", accepts: /^ITM_VehicleHorn_/ },
    31: { label: "Chassis", accepts: /^ITM_VehicleChassis_/ },
    32: { label: "Mortar", accepts: /^ITM_VehicleMortar_/ },
    33: { label: "AI module", accepts: /^ITM_VehicleAI_/ },
  };
  function vehicleSlot(slot) { return VEHICLE_SLOTS[slot] || { label: "Slot " + slot, accepts: /^ITM_Vehicle(?!Unlock|Weapon)/ }; }
  function setVehiclePart(it, code) {
    const def = vehicleSlot(text(it, "slot"));
    if (!def.accepts.test(code) || isDevCode(code)) throw new Error(`${displayName(code)} can't go in the ${def.label} slot.`);
    return setText(it, "templateName", code);
  }
  function cars(doc) { return children(child(rootOf(doc), "cars"), "car"); }
  function carName(car, i) { return text(car, "carType") === "0" ? "Kodiak" : `Vehicle ${i + 1} (type ${text(car, "carType")})`; }

  // Collectibles
  const collection = key => COLLECTIONS.find(c => c.key === key);
  const byPrefix = re => () => metaData.Items.filter(c => re.test(c) && !isDevCode(c));
  const COLLECTIONS = [
    { key: "cassettetapes", label: "Cassette tapes", kind: "list", itemTag: "cassettetape", all: byPrefix(/^ITM_CassetteTape_/) },
    { key: "creepydolls", label: "Creepy dolls", kind: "list", itemTag: "creepydoll", all: byPrefix(/^ITM_CreepyDoll_/) },
    { key: "vehicleParts", label: "Kodiak parts", kind: "csv", all: byPrefix(/^ITM_Vehicle(Hood|Horn|Rims|Bumper|Armor|Weapon|Mortar|Chassis|Utility|AI)_/) },
    { key: "recipes", label: "Recipes", kind: "csv", all: byPrefix(/^ITM_(Crafting_)?Recipe_/) },
    { key: "craftedRecipes", label: "Already crafted (history)", kind: "csv", all: byPrefix(/^ITM_(Crafting_)?Recipe_/), history: true, noAddAll: true,
      note: "This is the game's record of what you've crafted, not what you can craft. Unlock recipes under Recipes." },
    { key: "appearances", label: "Unlocked outfits", kind: "csv", all: () => metaData.Outfits, noAddAll: true,
      note: "The outfit list includes pieces only NPCs wear, so there's no button to add them all. Add the ones you want." },
  ];
  function getCollection(doc, def) {
    const node = child(rootOf(doc), def.key);
    if (!node) return [];
    if (def.kind === "csv") return node.textContent.split(",").filter(Boolean);
    return children(node, def.itemTag).map(n => n.textContent);
  }
  function setCollection(doc, def, codes) {
    const node = ensure(rootOf(doc), def.key);
    const uniq = [...new Set(codes)];
    if (def.kind === "csv") return setText(rootOf(doc), def.key, uniq.join(","));
    const existing = children(node, def.itemTag);
    const keep = new Set(uniq);
    let changed = false;
    for (const n of existing) if (!keep.has(n.textContent)) { n.remove(); changed = true; }
    const have = new Set(existing.filter(n => n.parentNode).map(n => n.textContent));
    for (const c of uniq) if (!have.has(c)) { node.append(newEl(doc, def.itemTag, c)); changed = true; }
    return changed;
  }
  function addToCollection(doc, def, codes) {
    const cur = getCollection(doc, def);
    const add = [].concat(codes).filter(c => !cur.includes(c));
    if (add.length) setCollection(doc, def, cur.concat(add));
    // Something you've crafted must also be a recipe you know.
    if (def.history && add.length) addToCollection(doc, collection("recipes"), add);
    return add.length;
  }
  function removeFromCollection(doc, def, code) {
    const cur = getCollection(doc, def);
    if (!cur.includes(code)) return false;
    setCollection(doc, def, cur.filter(c => c !== code));
    return true;
  }
  let codeToCollection = null;
  function collectionFor(code) {
    if (!codeToCollection) {
      codeToCollection = new Map();
      for (const def of COLLECTIONS) if (def.key !== "appearances" && !def.history) for (const c of def.all()) if (!codeToCollection.has(c)) codeToCollection.set(c, def);
    }
    return codeToCollection.get(code) || null;
  }
  const isInventoryCode = code => !isOutfitItem(code) && !collectionFor(code);

  // Outfit pieces grouped into sets by the start of their code
  // ("Elf_Male_Chest" and "Elf_Male_Legs" are both in "Elf").
  const PIECE_WORD = /^(Male|Female|Chest\d*|Legs\d*|Feet|Head|Helmet|Hands|Eyes|Face|Mask|Hair|Beard|Convo)$/;
  function outfitSetKey(code) {
    const parts = code.split("_");
    const i = parts.findIndex(p => PIECE_WORD.test(p));
    return (i > 0 ? parts.slice(0, i) : parts).join("_");
  }
  function outfitSets(doc) {
    const def = collection("appearances");
    const all = [...new Set([...def.all(), ...(doc ? getCollection(doc, def) : [])])];
    const sets = new Map();
    for (const code of all) {
      const key = outfitSetKey(code);
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push(code);
    }
    const itemFor = {};
    for (const [item, prefix] of Object.entries(OUTFIT_PIECE_PREFIX)) itemFor[prefix.replace(/_$/, "")] = item;
    return [...sets].map(([key, pieces]) => ({
      key, pieces,
      name: itemFor[key] ? displayName(itemFor[key]) : key.replace(/_/g, " ").replace(/([a-z])([A-Z0-9])/g, "$1 $2"),
    })).sort((a, b) => a.name.localeCompare(b.name));
  }
  function outfitSetForItem(code) {
    const prefix = OUTFIT_PIECE_PREFIX[code];
    return prefix ? prefix.replace(/_$/, "") : null;
  }

  function missingFromCollection(doc, def) {
    const have = new Set(getCollection(doc, def));
    return def.all().filter(c => !have.has(c));
  }

  // Character export / import
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const CHAR_FORMAT = "wasteland3-save-editor/character";
  function exportCharacter(pc) {
    return JSON.stringify({ format: CHAR_FORMAT, version: 1, name: pcName(pc), exported: new Date().toISOString(), xml: SaveFile.serialize(pc, false) }, null, 2);
  }
  const REQUIRED_PC_PARTS = ["level", "xp", "equipment", "skills", "perks", "coordination", "luck", "awareness", "strength", "speed", "intelligence", "charisma"];

  // Reads a character export and checks it against the save without changing
  // anything. Throws if it can't be imported; otherwise returns warnings.
  // When target is null, checks for adding as a new squad member.
  function checkImport(doc, json, target) {
    let data;
    try { data = typeof json === "string" ? JSON.parse(json) : json; } catch { throw new Error("That file isn't a character export."); }
    if (!data || data.format !== CHAR_FORMAT || typeof data.xml !== "string") throw new Error("That file isn't a character export from this editor.");
    const parsed = new DOMParser().parseFromString(data.xml, "application/xml");
    if (parsed.querySelector("parsererror") || parsed.documentElement.nodeName !== "pc") throw new Error("The character file is damaged.");
    const pc = parsed.documentElement;
    const missing = REQUIRED_PC_PARTS.filter(t => !child(pc, t));
    if (missing.length) throw new Error("The character file is incomplete (missing " + missing.join(", ") + ").");
    const cid = text(pc, "companionId");
    const comp = cid !== "" && cid !== "-1";
    const dupPool = target ? pcs(doc) : [...pcs(doc), ...nonPartyCnpcs(doc)];
    if (comp && dupPool.some(p => p !== target && text(p, "companionId") === cid)) {
      throw new Error(`${pcName(pc)} is already in this ${target ? "squad" : "save"}, and a companion can't be in it twice.`);
    }
    const warnings = [];
    if (comp) warnings.push(`${pcName(pc)} is a story companion. Importing companions into another save may confuse the story.`);
    if (!target && pcs(doc).length >= GAME_PARTY_CAP) {
      warnings.push(`Your squad already has ${pcs(doc).length} members. Going over ${GAME_PARTY_CAP} locks the in-game Manage Squad screen and can stall a few Steeltown DLC cutscenes.`);
    }
    if (target) {
      const targetName = text(target, "displayName");
      const followers = children(child(rootOf(doc), "followers"), "followerdata").filter(f => targetName && text(f, "pcName") === targetName);
      if (followers.length) warnings.push(`${followers.length} follower${followers.length === 1 ? " is" : "s are"} assigned to ${pcName(target)} by name and may stop following anyone.`);
    }
    return { parsed: pc, name: pcName(pc), warnings };
  }

  function refreshImportedIds(pc) {
    for (const u of pc.querySelectorAll("uid")) if (GUID.test(u.textContent)) u.textContent = uuid();
    if (child(pc, "clientUniqueUGCKey") && text(pc, "clientUniqueUGCKey")) setText(pc, "clientUniqueUGCKey", uuid());
  }

  // Replaces target with the imported character. Keeps the target's position
  // so they don't spawn somewhere odd, and gives items fresh uids.
  function importCharacter(doc, json, target) {
    const { parsed, warnings } = checkImport(doc, json, target);
    const pc = doc.importNode(parsed, true);
    copyPlacement(target, pc);
    refreshImportedIds(pc);
    target.replaceWith(pc);
    return { pc, warnings };
  }

  // Appends an imported character to the active squad (<pcs>).
  function importAsNewMember(doc, json) {
    const { parsed, warnings } = checkImport(doc, json, null);
    const pc = doc.importNode(parsed, true);
    const lead = pcs(doc)[0];
    if (lead) copyPlacement(lead, pc);
    refreshImportedIds(pc);
    ensure(rootOf(doc), "pcs").append(pc);
    const comp = companionInfo(pc);
    if (comp) {
      setCompanionStatus(doc, comp, "1");
      clearCompanionLeaveFlags(doc, comp);
    }
    return { pc, warnings, count: pcs(doc).length };
  }

  // Diff
  // Children are matched by a stable key where possible (uid, global name,
  // skill id, …) so inserting one item doesn't make every later item look
  // changed. Squad members are matched by companion id or name. Anything else
  // falls back to position among same-named siblings.
  const KEY_FIELDS = ["uid", "k", "skillId", "perkname", "name", "filename", "uniqueId", "instanceId", "id", "templateName", "follower"];
  const isLeaf = n => !n.firstElementChild;

  // Companions by their id; rangers by their creation key if they have one,
  // otherwise by name.
  function pcIdentity(pc) {
    const cid = text(pc, "companionId");
    if (cid && cid !== "-1") return "companion " + cid;
    const key = text(pc, "clientUniqueUGCKey");
    if (key) return "ranger " + key;
    const name = text(pc, "displayName");
    return name ? "ranger " + name : "";
  }

  function keyPlan(parent) {
    const groups = new Map();
    for (let c = parent.firstElementChild; c; c = c.nextElementSibling) {
      if (!groups.has(c.nodeName)) groups.set(c.nodeName, []);
      groups.get(c.nodeName).push(c);
    }
    const plan = new Map(); // tag -> { by, field?, unsafe? }
    for (const [tag, list] of groups) {
      if (tag === "pc") {
        const ids = list.map(pcIdentity);
        plan.set(tag, ids.every(Boolean) && new Set(ids).size === ids.length ? { by: "pcid" } : { by: "index", unsafe: true });
        continue;
      }
      // Keyed even when alone, so it still matches when the other side has more.
      let chosen = null;
      for (const f of KEY_FIELDS) {
        const vals = list.map(c => { const k = child(c, f); return k && isLeaf(k) ? k.textContent : null; });
        if (vals.every(v => v !== null && v !== "") && new Set(vals).size === vals.length) { chosen = { by: "field", field: f }; break; }
      }
      if (!chosen && list.length > 1 && list.every(isLeaf)) {
        const vals = list.map(c => c.textContent);
        if (new Set(vals).size === vals.length) chosen = { by: "text" };
      }
      plan.set(tag, chosen || { by: "index" });
    }
    return { groups, plan };
  }
  function stepFor(node, how, index) {
    if (how.by === "field") return { tag: node.nodeName, by: "field", field: how.field, value: text(node, how.field) };
    if (how.by === "text") return { tag: node.nodeName, by: "text", value: node.textContent };
    if (how.by === "pcid") return { tag: node.nodeName, by: "pcid", value: pcIdentity(node) };
    return how.unsafe ? { tag: node.nodeName, by: "index", index, unsafe: true } : { tag: node.nodeName, by: "index", index };
  }
  function stepKey(s) { return s.tag + "|" + s.by + "|" + (s.by === "index" ? s.index : (s.field || "") + "=" + s.value); }

  function attrsDiffer(x, y) {
    if (x.attributes.length !== y.attributes.length) return true;
    for (const a of x.attributes) if (y.getAttribute(a.name) !== a.value) return true;
    return false;
  }
  // True when same-named children aren't next to each other, e.g. the
  // alternating <mod>/<perceived> pairs inside <modifier>.
  function interleaved(parent) {
    const seen = new Set();
    let prev = null;
    for (let c = parent.firstElementChild; c; c = c.nextElementSibling) {
      if (c.nodeName !== prev && seen.has(c.nodeName)) return true;
      seen.add(c.nodeName);
      prev = c.nodeName;
    }
    return false;
  }
  const tagSequence = n => children(n).map(c => c.nodeName).join(",");
  // Element as text without indentation, for comparing subtrees.
  function canon(n) {
    const attrs = [...n.attributes].map(a => ` ${a.name}="${a.value}"`).sort().join("");
    if (isLeaf(n)) return `<${n.nodeName}${attrs}>${n.textContent}</${n.nodeName}>`;
    return `<${n.nodeName}${attrs}>${children(n).map(canon).join("")}</${n.nodeName}>`;
  }

  // Differences between two saves. Each change has kind (changed / added /
  // removed), path (steps from <save>), raw before/after values, and a label;
  // beforeLabel/afterLabel hold readable names when the value is a code.
  // opts.unchanged(node) may return true for nodes of b known to be untouched
  // since b was a copy of a; their subtrees are skipped.
  function diff(a, b, opts = {}) {
    const out = [];
    const walk = (x, y, path) => {
      if (opts.unchanged && opts.unchanged(y)) return;
      if (attrsDiffer(x, y)) { out.push({ kind: "changed", path, before: summarize(x), after: summarize(y), node: y, replace: true, beforeCanon: canon(x) }); return; }
      if (isLeaf(x) && isLeaf(y)) {
        if (x.textContent === y.textContent) return;
        // Comma lists (outfits, recipes, Kodiak parts) are reported entry by entry.
        if (CSV_TAGS.has(y.nodeName) && y.parentNode === rootOf(y.ownerDocument)) {
          const before = new Set(x.textContent.split(",").filter(Boolean)), after = new Set(y.textContent.split(",").filter(Boolean));
          for (const code of after) if (!before.has(code)) out.push({ kind: "added", path, csv: code, after: code, afterLabel: displayName(code), node: y });
          for (const code of before) if (!after.has(code)) out.push({ kind: "removed", path, csv: code, before: code, beforeLabel: displayName(code), node: y });
          return;
        }
        out.push({ kind: "changed", path, before: x.textContent, after: y.textContent, node: y });
        return;
      }
      if (isLeaf(x) !== isLeaf(y)) { out.push({ kind: "changed", path, before: summarize(x), after: summarize(y), node: y, replace: true, beforeCanon: canon(x) }); return; }
      // Order matters where different tags alternate; copy the whole element.
      if ((interleaved(x) || interleaved(y)) && tagSequence(x) !== tagSequence(y)) {
        out.push({ kind: "changed", path, before: summarize(x), after: summarize(y), node: y, replace: true, beforeCanon: canon(x) });
        return;
      }
      const A = keyPlan(x), B = keyPlan(y);
      const plan = new Map();
      for (const tag of new Set([...A.plan.keys(), ...B.plan.keys()])) {
        const pa = A.plan.get(tag), pb = B.plan.get(tag);
        // A list of plain values with one entry on one side and several on
        // the other is still matched by value, not position.
        const loneLeaf = P => P.groups.get(tag).length === 1 && isLeaf(P.groups.get(tag)[0]);
        if (pa && pb && pa.by === "text" && pb.by === "index" && loneLeaf(B)) plan.set(tag, pa);
        else if (pa && pb && pb.by === "text" && pa.by === "index" && loneLeaf(A)) plan.set(tag, pb);
        else if (pa && pb && pa.by === pb.by && pa.field === pb.field) plan.set(tag, pa.unsafe || pb.unsafe ? { ...pa, unsafe: true } : pa);
        else if (pa && !pb) plan.set(tag, pa);
        else if (pb && !pa) plan.set(tag, pb);
        else plan.set(tag, { by: "index", unsafe: tag === "pc" });
      }
      const index = P => {
        const m = new Map();
        for (const [tag, list] of P.groups) {
          const how = plan.get(tag);
          list.forEach((n, i) => { const st = stepFor(n, how, i); m.set(stepKey(st), { node: n, step: st }); });
        }
        return m;
      };
      const ma = index(A), mb = index(B);
      for (const [k, ea] of ma) {
        const eb = mb.get(k);
        if (eb) walk(ea.node, eb.node, path.concat([ea.step]));
        else out.push({ kind: "removed", path: path.concat([ea.step]), before: summarize(ea.node), node: ea.node, beforeCanon: canon(ea.node) });
      }
      const stepOf = new Map([...mb.values()].map(e => [e.node, e.step]));
      for (const [k, eb] of mb) if (!ma.has(k)) {
        const prev = eb.node.previousElementSibling;
        out.push({ kind: "added", path: path.concat([eb.step]), after: summarize(eb.node), node: eb.node, anchor: prev ? stepOf.get(prev) : null });
      }
    };
    walk(rootOf(a.nodeType === 9 ? a : a.ownerDocument), rootOf(b.nodeType === 9 ? b : b.ownerDocument), []);
    for (const c of out) {
      c.label = describePath(c.path, c.kind === "removed" && !c.csv ? rootOf(a) : rootOf(b));
      if (c.csv) c.label += " › " + displayName(c.csv);
      if (c.kind === "changed" && !c.replace) {
        if (CODE_VALUE.test(c.before)) c.beforeLabel = displayName(c.before);
        if (CODE_VALUE.test(c.after)) c.afterLabel = displayName(c.after);
      }
    }
    return out;
  }
  const CSV_TAGS = new Set(COLLECTIONS.filter(c => c.kind === "csv").map(c => c.key));
  const CODE_VALUE = /^(ITM|PRK|QRK|BCK|ABL|EFF)_[\w-]+$/;

  function changeNode(doc, c) {
    if (c.csv || c.kind !== "removed") return resolve(doc, c.path) || (c.node && c.node.ownerDocument === doc ? c.node : null);
    return resolve(doc, c.path.slice(0, -1));
  }
  function indexAmongSame(n) {
    let i = 0;
    for (let s = n.previousElementSibling; s; s = s.previousElementSibling) if (s.nodeName === n.nodeName) i++;
    return i;
  }

  function findStep(n, s) {
    const list = children(n, s.tag);
    if (s.by === "index") return list[s.index] || null;
    if (s.by === "text") return list.find(c => c.textContent === s.value) || null;
    if (s.by === "pcid") {
      const hits = list.filter(c => pcIdentity(c) === s.value);
      return hits.length === 1 ? hits[0] : null;
    }
    return list.find(c => text(c, s.field) === s.value) || null;
  }
  function resolve(doc, path) {
    let n = rootOf(doc);
    for (const s of path) {
      n = findStep(n, s);
      if (!n) return null;
    }
    return n;
  }

  // Applies diff entries (from diff(before, after)) to another save.
  // Every target is found first, against the save as it is, so one change
  // can't shift what a later one points at. A change whose current value
  // isn't the "before" value is a conflict and is skipped unless opts.force.
  // Returns { applied, failed: [{change, reason}], conflicts: [{change, current}] }.
  function applyChanges(doc, changes, opts = {}) {
    const result = { applied: 0, failed: [], conflicts: [] };
    const fail = (c, reason) => result.failed.push({ change: c, reason });
    const plans = [];
    for (const c of changes) {
      if (c.path.some(s => s.unsafe)) { fail(c, "can't tell which squad member this belongs to"); continue; }
      if (c.csv) {
        const n = resolve(doc, c.path);
        if (!n) { fail(c, "not found"); continue; }
        plans.push({ c, n });
      } else if (c.kind === "changed") {
        const n = resolve(doc, c.path);
        if (!n) { fail(c, "not found"); continue; }
        if (!opts.force && (c.replace ? c.beforeCanon !== undefined && canon(n) !== c.beforeCanon : n.textContent !== c.before)) {
          result.conflicts.push({ change: c, current: c.replace ? summarize(n) + " (different contents)" : n.textContent });
          continue;
        }
        plans.push({ c, n });
      } else if (c.kind === "added") {
        const parentPath = c.path.slice(0, -1);
        const parent = resolve(doc, parentPath);
        if (!parent) { fail(c, "the place it goes doesn't exist in this save"); continue; }
        if (c.path[c.path.length - 1].by !== "index" && resolve(doc, c.path)) { fail(c, "already there"); continue; }
        const anchor = c.anchor ? findStep(parent, c.anchor) : null;
        plans.push({ c, parent, anchor, parentKey: parentPath.map(stepKey).join("/") });
      } else if (c.kind === "removed") {
        const n = resolve(doc, c.path);
        if (!n) { fail(c, "already gone"); continue; }
        if (!opts.force && c.beforeCanon !== undefined && canon(n) !== c.beforeCanon) {
          result.conflicts.push({ change: c, current: summarize(n) + " (different contents)" });
          continue;
        }
        plans.push({ c, n });
      }
    }
    const inserted = new Map(); // parentKey|stepKey -> node added in this batch
    for (const p of plans) {
      const c = p.c;
      if (c.csv) {
        const codes = p.n.textContent.split(",").filter(Boolean);
        const has = codes.includes(c.csv);
        if (c.kind === "added" && has) { fail(c, "already there"); continue; }
        if (c.kind === "removed" && !has) { fail(c, "already gone"); continue; }
        p.n.textContent = (c.kind === "added" ? codes.concat(c.csv) : codes.filter(x => x !== c.csv)).join(",");
      } else if (c.kind === "changed") {
        if (c.replace) p.n.replaceWith(doc.importNode(c.node, true));
        else p.n.textContent = c.after;
      } else if (c.kind === "added") {
        const node = doc.importNode(c.node, true);
        const after = p.anchor || (c.anchor && inserted.get(p.parentKey + "|" + stepKey(c.anchor)));
        if (after && after.parentNode === p.parent) after.after(node);
        else if (c.anchor === null) p.parent.insertBefore(node, p.parent.firstElementChild);
        else p.parent.append(node);
        inserted.set(p.parentKey + "|" + stepKey(c.path[c.path.length - 1]), node);
      } else if (c.kind === "removed") {
        p.n.remove();
      }
      result.applied++;
    }
    return result;
  }

  // Fog of war
  //
  // Each map's fog is a run-length string in <fow>: "<bit><count>;" tokens
  // over a square grid, where 1 = revealed and 0 = still fogged. The world map
  // lives in <worldMap><worldmap><fow> (512x512); every area the party has
  // entered has its own <levels><level><fow> (usually 256x256). Areas never
  // visited have no entry yet, so there is nothing to reveal for them.

  function fogStats(fow) {
    let total = 0, revealed = 0;
    for (const token of fow.split(";")) {
      if (!token) continue;
      if (!/^[01]\d+$/.test(token)) return null;
      const n = +token.slice(1);
      total += n;
      if (token[0] === "1") revealed += n;
    }
    return total ? { total, revealed } : null;
  }

  function areaName(code) {
    return code.replace(/^ar_[a-z]?\d+_/, "")
      .replace(/([a-z\d])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2") || code;
  }

  function fogMaps(doc) {
    const maps = [];
    const add = (kind, code, name, node) => {
      const stats = node && fogStats(node.textContent);
      if (stats) maps.push({ kind, code, name, node, ...stats, cleared: stats.revealed === stats.total });
    };
    add("world", "worldmap", "Colorado world map", child(child(child(rootOf(doc), "worldMap"), "worldmap"), "fow"));
    for (const level of children(child(rootOf(doc), "levels"), "level")) {
      const code = text(level, "name") || "";
      add("area", code, areaName(code), child(level, "fow"));
    }
    return maps;
  }

  // Returns true when the map had fog left to clear.
  function clearFog(map) {
    const stats = fogStats(map.node.textContent);
    if (!stats || stats.revealed === stats.total) return false;
    map.node.textContent = `1${stats.total};`;
    return true;
  }

  function clearAllFog(doc, kind) {
    return fogMaps(doc).filter(m => !kind || m.kind === kind).filter(clearFog).length;
  }

  // Human readable labels
  const SECTION_NAMES = {
    pcs: "Squad", rosterpcs: "Reserve Rangers", hostInventory: "Inventory", globals: "Story flags", cars: "Vehicles", levels: "Map areas",
    quests: "Quests", conversations: "Conversations", factions: "Factions", worldMap: "World map",
    followers: "Followers", animalCompanions: "Animal companions", nonPartyCnpcs: "Companions not in party",
    cassettetapes: "Cassette tapes", creepydolls: "Creepy dolls", appearances: "Unlocked outfits",
    vehicleParts: "Kodiak parts", recipes: "Recipes", craftedRecipes: "Crafting recipes", paintJobs: "Paint jobs",
    money: "Money", statusEffects: "Status effects", perks: "Perks", abilities: "Abilities", skills: "Skills",
    equipment: "Equipment", hitpoints: "Hit points", availableAttributePoints: "Unspent attribute points",
    availableSkillPoints: "Unspent skill points", perkPoints: "Unspent perk points", xp: "XP", level: "Level",
  };
  function friendlyTag(tag) { return SECTION_NAMES[tag] || tag; }
  function nodeLabel(n) {
    switch (n.nodeName) {
      case "pc": return pcName(n);
      case "item": return displayName(text(n, "templateName")) || "item";
      case "skill": return SKILLS[text(n, "skillId")] || "skill " + text(n, "skillId");
      case "perk": return displayName(text(n, "perkname"));
      case "statusEffect": return displayName(text(n, "name"));
      case "global": return text(n, "k");
      case "level": return text(n, "name") ? locationName(text(n, "name")) : "level";
      case "car": return carName(n, indexAmongSame(n));
      case "followerdata":
      case "animaldata": {
        const info = followerInfo(text(n, "follower"));
        return info ? info.name : "Follower #" + text(n, "follower");
      }
      default:
        if (isLeaf(n) && /^[A-Z]{3}_/.test(n.textContent)) return displayName(n.textContent);
        return friendlyTag(n.nodeName);
    }
  }
  function describePath(path, root) {
    const parts = [];
    let n = root;
    for (const s of path) {
      const next = findStep(n, s);
      if (!next) { parts.push(friendlyTag(s.tag)); break; }
      n = next;
      // Skip noise like "global › v" -> just the global's name.
      if (n.nodeName === "v" && n.parentNode.nodeName === "global") continue;
      if (n.nodeName === "level" && n.parentNode.nodeName === "skill") { parts.push("level"); continue; }
      parts.push(nodeLabel(n));
    }
    return parts.join(" › ");
  }
  function summarize(n) {
    if (isLeaf(n)) return n.textContent.length > 80 ? n.textContent.slice(0, 77) + "…" : n.textContent;
    if (n.nodeName === "item") return `${text(n, "quantity") || 1} × ${displayName(text(n, "templateName"))}`;
    return nodeLabel(n);
  }
  function sectionOf(change) { return change.path.length ? friendlyTag(change.path[0].tag) : "Save"; }

  return {
    INT_MAX, INT_MIN, GUID, clampInt, isDevCode,
    getGlobal, setGlobal, deleteGlobal, listGlobals, PARTY_STATS, reputations,
    makeItem, addInventoryItem, isStackable, MAX_COPIES, splitStack, duplicateItem, getScrap, setScrap, itemCategory, ITEM_CATEGORIES, isInventoryCode,
    ATTRIBUTES, SKILLS, COMBAT_SHOOTING, GAME_PARTY_CAP, COMPANIONS,
    pcs, rosterPcs, nonPartyCnpcs, hqCnpcs, isStaleCnpc, allReservePcs, isCompanion, companionInfo, pcLocation, pcName, pcIdentity, pcPortrait, companionPortrait, companionRoster,
    addToSquad, moveToReserve, setAllAttributes, findSkill, setSkill,
    SKILL_RANK_COSTS, SKILL_CUMULATIVE_COSTS, skillPointCost, attributePointCost, intelligenceSkillPoints, spendAvailablePoints,
    PERK_ABILITIES, perkLaneInfo, perkCostsPoint, unmetPerks, hasPerk, addPerk, removePerk, setSinglePerk, abilities, hasAbility, addAbility, removeAbility,
    MUTATIONS, statusEffects, hasStatusEffect, addStatusEffect, removeStatusEffect,
    FOLLOWERS, FOLLOWER_NUMBERS, followers, animalCompanions, followerInfo, followerPortrait, followerOwnerName, followerOwnerPc, followerRoster, addOrReviveFollower, reassignFollower, removeFollower,
    GEAR_SLOTS, QUICK_SLOTS, slotLabel, equipped, equip, equipNew, unequip, duplicateToInventory, outfitOptions,
    modInfo, modFits, modOptions, itemMods, addMod, addModFromInventory, removeMod,
    vehicleSlot, setVehiclePart, cars, carName,
    COLLECTIONS, collection, getCollection, addToCollection, removeFromCollection, missingFromCollection, collectionFor,
    isOutfitItem, unlockOutfit, outfitSets, outfitSetKey, outfitSetForItem,
    exportCharacter, checkImport, importCharacter, importAsNewMember,
    fogStats, areaName, fogMaps, clearFog, clearAllFog,
    diff, resolve, applyChanges, changeNode, sectionOf,
  };
})();
