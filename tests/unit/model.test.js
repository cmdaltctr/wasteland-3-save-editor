"use strict";

let d;
const pcAt = i => Model.pcs(d)[i];

describe("Story flags and party stats", () => {
  beforeEach(() => { d = Fixtures.doc(); });

  it("reads and writes existing flags", () => {
    expect(Model.getGlobal(d, "G_Fame")).toBe("107");
    expect(Model.setGlobal(d, "G_Fame", 200)).toBeTruthy();
    expect(Model.getGlobal(d, "G_Fame")).toBe("200");
  });

  it("reports no change when the value is the same", () => {
    expect(Model.setGlobal(d, "G_Fame", 107)).toBeFalsy();
  });

  it("creates missing flags at the end of globals", () => {
    Model.setGlobal(d, "My_New_Flag", 3);
    const last = d.querySelector("globals").lastElementChild;
    expect(text(last, "k")).toBe("My_New_Flag");
    expect(text(last, "v")).toBe("3");
  });

  it("deletes flags", () => {
    expect(Model.deleteGlobal(d, "G_Fame")).toBeTruthy();
    expect(Model.getGlobal(d, "G_Fame")).toBe(undefined);
    expect(Model.deleteGlobal(d, "G_Fame")).toBeFalsy();
  });

  it("lists faction reputation but not the 'changed' markers", () => {
    const reps = Model.reputations(d);
    expect(reps.map(r => r.k)).toEqual(["G_Reputation_Gippers"]);
    expect(reps[0].label).toBe("Gippers");
    expect(reps[0].v).toBe("-1996");
  });
});

describe("Inventory", () => {
  beforeEach(() => { d = Fixtures.doc(); });

  it("adds an item at the top with every field the game writes", () => {
    const it = Model.addInventoryItem(d, "ITM_Consumable_Healing_MedHypo", 5);
    expect(d.querySelector("hostInventory").firstElementChild).toBe(it);
    expect(children(it).map(c => c.nodeName)).toEqual(["templateName", "slot", "ammoLoaded", "quantity", "uid", "isLockedForMerchant", "merchantBarterLevelRequirement"]);
    expect(text(it, "quantity")).toBe("5");
    expect(text(it, "uid")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("won't put outfits in the inventory", () => {
    expect(() => Model.addInventoryItem(d, "ITM_Appearance_HipsterOutfit", 1)).toThrow(/outfit/);
  });

  it("unlocks a known outfit's pieces", () => {
    const n = Model.unlockOutfit(d, "ITM_Appearance_ElfOutfit");
    expect(n).toBeGreaterThan(0);
    const have = Model.getCollection(d, Model.COLLECTIONS.find(c => c.key === "appearances"));
    expect(have.includes("Elf_Male_Chest")).toBeTruthy();
    expect(Model.unlockOutfit(d, "ITM_Appearance_ElfOutfit")).toBe(0);
    expect(Model.unlockOutfit(d, "ITM_Appearance_HipsterOutfit")).toBe(null);
  });

  it("refuses codes with odd characters", () => {
    expect(() => Model.addInventoryItem(d, "ITM_<bad>", 1)).toThrow(/valid item code/);
  });

  it("clamps quantity to at least 1", () => {
    expect(text(Model.addInventoryItem(d, "ITM_Scrap", 0), "quantity")).toBe("1");
  });

  it("duplicates with a new uid", () => {
    const first = d.querySelector("hostInventory > item");
    const copy = Model.duplicateItem(first);
    expect(first.nextElementSibling).toBe(copy);
    expect(text(copy, "templateName")).toBe(text(first, "templateName"));
    expect(text(copy, "uid") === text(first, "uid")).toBeFalsy();
  });

  it("reads and sets scrap, merging stacks", () => {
    expect(Model.getScrap(d)).toBe(9272);
    Model.addInventoryItem(d, "ITM_Scrap", 8);
    expect(Model.getScrap(d)).toBe(9280);
    Model.setScrap(d, 50);
    expect(Model.getScrap(d)).toBe(50);
    expect([...d.querySelectorAll("hostInventory > item")].filter(i => text(i, "templateName") === "ITM_Scrap").length).toBe(1);
  });

  it("creates a scrap stack if there isn't one", () => {
    const x = Fixtures.doc("<save><hostInventory></hostInventory></save>");
    Model.setScrap(x, 25);
    expect(Model.getScrap(x)).toBe(25);
  });

  it("puts item codes in sensible categories", () => {
    expect(Model.itemCategory("ITM_Equip_Weapon_SniperRifle_Tier6-1_SR2000Argent")).toBe("Weapons");
    expect(Model.itemCategory("ITM_Equip_Armor_Helmet_Light_Tier6-1_RangerHelmet")).toBe("Armor");
    expect(Model.itemCategory("ITM_Consumable_Healing_MedicPack")).toBe("Consumables");
    expect(Model.itemCategory("Ammo556mm")).toBe("Ammo");
    expect(Model.itemCategory("ITM_Scrap")).toBe("Misc");
    expect(Model.itemCategory("ITM_Equip_Trinket_Clown_Nose")).toBe("Armor");
    expect(Model.itemCategory("ITM_WeaponMod_Ranged_Scope_Tier1")).toBe("Mods");
    expect(Model.itemCategory("ITM_Junk_Generic_Tier1_BrokenToaster")).toBe("Junk");
    expect(Model.itemCategory("ITM_SkillBook_Barter")).toBe("Consumables");
    expect(Model.itemCategory("ITM_DLC1_Recipe_Equip_Weapon_Bladed_IgnitionSpear_Elite_Tier5")).toBe("Misc");
    expect(Model.itemCategory("ITM_VehicleHood_WolfSkull")).toBe("Misc");
    expect(Model.itemCategory("ITM_Something_Odd")).toBe("Misc");
  });
});

describe("Squad", () => {
  beforeEach(() => { d = Fixtures.doc(); });

  it("names custom rangers and companions", () => {
    expect(Model.pcName(pcAt(0))).toBe("Zoë & Co");
    expect(Model.pcName(pcAt(1))).toBe("Lucia Wesson");
  });

  it("sets all attributes at once", () => {
    expect(Model.setAllAttributes(pcAt(0), 10)).toBe(5);
    for (const a of Model.ATTRIBUTES) expect(text(pcAt(0), a)).toBe("10");
  });

  it("changes and adds skills", () => {
    Model.setSkill(pcAt(0), "80", 10);
    expect(text(Model.findSkill(pcAt(0), "80"), "level")).toBe("10");
    Model.setSkill(pcAt(0), Model.COMBAT_SHOOTING, 1);
    expect(text(Model.findSkill(pcAt(0), "570"), "level")).toBe("1");
  });

  it("adds a perk's ability along with the perk", () => {
    const r = Model.addPerk(pcAt(0), "PRK_Leadership_Rally");
    expect(r).toEqual({ added: true, ability: "ABL_Leadership_Rally" });
    expect(Model.hasAbility(pcAt(0), "ABL_Leadership_Rally")).toBeTruthy();
  });

  it("removes the ability when the perk is removed", () => {
    Model.addPerk(pcAt(0), "PRK_Leadership_Rally");
    expect(Model.removePerk(pcAt(0), "PRK_Leadership_Rally")).toEqual({ removed: true, ability: "ABL_Leadership_Rally" });
    expect(Model.hasAbility(pcAt(0), "ABL_Leadership_Rally")).toBeFalsy();
  });

  it("doesn't add a perk twice", () => {
    expect(Model.addPerk(pcAt(0), "PRK_Generic_Healthy").added).toBeFalsy();
  });

  it("leaves an existing ability alone when adding its perk", () => {
    expect(Model.addPerk(pcAt(0), "PRK_Generic_Hardened").ability).toBe(null);
  });

  it("sets and clears the quirk", () => {
    Model.setSinglePerk(pcAt(0), "QRK_", "QRK_LoneWolf");
    expect(Model.hasPerk(pcAt(0), "QRK_LoneWolf")).toBeTruthy();
    expect(Model.hasPerk(pcAt(0), "QRK_None")).toBeFalsy();
    Model.setSinglePerk(pcAt(0), "QRK_", "");
    expect([...pcAt(0).querySelectorAll("perkname")].some(p => p.textContent.startsWith("QRK_"))).toBeFalsy();
  });

  it("adds a background to someone without one", () => {
    const x = Fixtures.doc("<save><pcs><pc></pc></pcs></save>");
    Model.setSinglePerk(Model.pcs(x)[0], "BCK_", "BCK_Academic");
    expect(Model.hasPerk(Model.pcs(x)[0], "BCK_Academic")).toBeTruthy();
  });

  it("adds and removes mutations in the same format as the game", () => {
    expect(Model.addStatusEffect(pcAt(0), "EFF_Radiation_ThirdEye")).toBeTruthy();
    const last = pcAt(0).querySelector("statusEffects").lastElementChild;
    expect(SaveFile.serialize(last, false)).toBe("<statusEffect><name>EFF_Radiation_ThirdEye</name><turnsRemaining>1</turnsRemaining></statusEffect>");
    expect(Model.addStatusEffect(pcAt(0), "EFF_Radiation_ThirdEye")).toBeFalsy();
    expect(Model.removeStatusEffect(pcAt(0), "EFF_Radiation_ThirdEye")).toBeTruthy();
    expect(Model.hasStatusEffect(pcAt(0), "EFF_Radiation_ThirdEye")).toBeFalsy();
  });
});

describe("Equipment", () => {
  beforeEach(() => { d = Fixtures.doc(); });
  const inv = () => [...d.querySelectorAll("hostInventory > item")];
  const find = code => inv().find(i => text(i, "templateName") === code);

  it("swaps a weapon in, taking one from a stack and returning the old one", () => {
    const pc = pcAt(0);
    const stack = find("ITM_Equip_Weapon_SniperRifle_Tier3-1_PerkeleModel85");
    const it = Model.equip(pc, 1, stack);
    expect(text(Model.equipped(pc, 1), "templateName")).toBe("ITM_Equip_Weapon_SniperRifle_Tier3-1_PerkeleModel85");
    expect(text(it, "quantity")).toBe("1");
    expect(text(stack, "quantity")).toBe("1");
    expect(text(it, "uid") === text(stack, "uid")).toBeFalsy();
    const back = find("ITM_Equip_Weapon_SniperRifle_Tier6-1_SR2000Argent");
    expect(text(back, "slot")).toBe("0");
  });

  it("moves a single item rather than copying it", () => {
    const pc = pcAt(0);
    const helmet = find("ITM_Equip_Armor_Helmet_Light_Tier6-1_RangerHelmet");
    Model.equip(pc, 28, helmet);
    expect(find("ITM_Equip_Armor_Helmet_Light_Tier6-1_RangerHelmet")).toBe(undefined);
    expect(text(Model.equipped(pc, 28), "slot")).toBe("28");
  });

  it("equips a new item that wasn't in the inventory", () => {
    const pc = pcAt(0);
    const it = Model.equipNew(pc, 1, "ITM_Equip_Weapon_SniperRifle_Tier1-1_SlagSniper");
    expect(Model.equipped(pc, 1)).toBe(it);
    expect(text(it, "quantity")).toBe("1");
    expect(text(find("ITM_Equip_Weapon_SniperRifle_Tier6-1_SR2000Argent"), "slot")).toBe("0");
    expect(() => Model.equipNew(pc, 28, "ITM_Scrap")).toThrow(/can't go in the Helmet slot/);
  });

  it("refuses items that don't fit the slot", () => {
    expect(() => Model.equip(pcAt(0), 28, find("ITM_Consumable_Healing_MedicPack"))).toThrow(/can't go in the Helmet slot/);
  });

  it("unequips into the inventory", () => {
    Model.unequip(pcAt(0), 3);
    expect(Model.equipped(pcAt(0), 3)).toBe(null);
    expect(text(inv()[0], "templateName")).toBe("ITM_Equip_Armor_Chest_Light_Tier6-1_RangerArmor");
  });

  it("copies an equipped weapon and its mods into the inventory", () => {
    const original = Model.equipped(pcAt(0), 1);
    Model.addMod(original, "ITM_WeaponMod_Ranged_Scope_Tier1-1");
    Model.addMod(original, "ITM_WeaponMod_Ranged_Magazine_Tier1-1");
    setText(original, "ammoLoaded", 4);
    const before = original.outerHTML;
    const copy = Model.duplicateToInventory(d, original);
    expect(original.outerHTML).toBe(before);
    expect(Model.equipped(pcAt(0), 1)).toBe(original);
    expect(inv()[0]).toBe(copy);
    expect(text(copy, "slot")).toBe("0");
    expect(text(copy, "ammoLoaded")).toBe("4");
    expect(Model.itemMods(copy)).toEqual(Model.itemMods(original));
    expect(Model.itemMods(copy).length).toBe(3);
    expect(text(copy, "uid") === text(original, "uid")).toBeFalsy();
  });

  it("offers outfit pieces for the same body part and body type", () => {
    const chest = Model.equipped(pcAt(0), 5);
    const options = Model.outfitOptions(pcAt(0), chest);
    expect(options.length).toBeGreaterThan(10);
    for (const c of options) {
      expect(c.includes("_Female_")).toBeFalsy();
      expect(c.split("_").includes("Chest")).toBeTruthy();
    }
    expect(Model.outfitOptions(pcAt(0), Model.equipped(pcAt(0), 23))).toBe(null);
  });

  it("labels slots", () => {
    expect(Model.slotLabel(1)).toBe("Primary weapon");
    expect(Model.slotLabel("23")).toBe("Quick slot 1");
    expect(Model.slotLabel(99)).toBe("Slot 99");
  });
});

describe("Weapon and armour mods", () => {
  beforeEach(() => { d = Fixtures.doc(); });
  const SNIPER = "ITM_Equip_Weapon_SniperRifle_Tier6-1_SR2000Argent";
  const HELMET = "ITM_Equip_Armor_Helmet_Light_Tier6-1_RangerHelmet";
  const sniper = () => [...d.querySelectorAll("item")].find(i => text(i, "templateName") === SNIPER);
  const invItems = () => children(child(d.documentElement, "hostInventory"), "item");
  const invCodes = () => invItems().map(i => text(i, "templateName"));

  it("reads the mods already on an item", () => {
    expect(Model.itemMods(sniper())).toEqual(["ITM_WeaponMod_Ranged_Barrel_Tier2-3"]);
    expect(Model.itemMods(Model.makeItem(d, SNIPER))).toEqual([]);
  });

  it("checks whether a mod fits an item and reads its slot info", () => {
    expect(Model.modInfo("ITM_WeaponMod_Ranged_Scope_Tier1-1")).toEqual({ group: "Ranged", type: "Ranged_Scope", slot: "Scope" });
    expect(Model.modInfo("ITM_ArmorMod_Helmet_Tier1-1_GlancePlates")).toEqual({ group: "Helmet", type: "Helmet", slot: "Helmet" });
    expect(Model.modInfo("ITM_Scrap")).toBe(null);
    expect(Model.modFits(SNIPER, "ITM_WeaponMod_Ranged_Scope_Tier1-1")).toBeTruthy();
    expect(Model.modFits(SNIPER, "ITM_WeaponMod_Melee_Grip_Tier1-1")).toBeFalsy();
    expect(Model.modFits(HELMET, "ITM_ArmorMod_Helmet_Tier1-1_GlancePlates")).toBeTruthy();
    expect(Model.modFits(HELMET, "ITM_ArmorMod_Chest_Tier1-1_AramidPads")).toBeFalsy();
  });

  it("offers mods that suit the item, and none for other items", () => {
    const gun = Model.modOptions(SNIPER);
    expect(gun.includes("ITM_WeaponMod_Ranged_Scope_Tier1-1")).toBeTruthy();
    expect(gun.includes("ITM_WeaponMod_Melee_Grip_Tier1-1")).toBeFalsy();
    expect(gun.some(c => /Recipe/.test(c))).toBeFalsy();
    const blade = Model.modOptions("ITM_Equip_Weapon_Bladed_Tier1-1_HuntingKnife");
    expect(blade.includes("ITM_WeaponMod_Melee_Grip_Tier1-1")).toBeTruthy();
    expect(blade.includes("ITM_WeaponMod_Ranged_Scope_Tier1-1")).toBeFalsy();
    const helmet = Model.modOptions(HELMET);
    expect(helmet.includes("ITM_ArmorMod_Helmet_Tier1-1_GlancePlates")).toBeTruthy();
    expect(helmet.includes("ITM_ArmorMod_Chest_Tier1-1_AramidPads")).toBeFalsy();
    expect(Model.modOptions("ITM_Consumable_Healing_MedicPack")).toEqual([]);
  });

  it("adds a mod, replacing one of the same type and returning the old mod to inventory", () => {
    const gun = sniper();
    const beforeCount = invItems().length;
    expect(Model.addMod(gun, "ITM_WeaponMod_Ranged_Scope_Tier1-1")).toBe(null);
    expect(invItems().length).toBe(beforeCount);
    expect(Model.addMod(gun, "ITM_WeaponMod_Ranged_Barrel_Tier1-1")).toBe("ITM_WeaponMod_Ranged_Barrel_Tier2-3");
    expect(Model.itemMods(gun)).toEqual(["ITM_WeaponMod_Ranged_Barrel_Tier1-1", "ITM_WeaponMod_Ranged_Scope_Tier1-1"]);
    const returned = invItems().find(i => text(i, "templateName") === "ITM_WeaponMod_Ranged_Barrel_Tier2-3");
    expect(returned).toBeTruthy();
    expect(text(returned, "slot")).toBe("0");
    expect(text(returned, "quantity")).toBe("1");
  });

  it("creates the mods list on an item that had none and returns replaced armour mods", () => {
    const helmet = Model.makeItem(d, HELMET);
    expect(Model.addMod(helmet, "ITM_ArmorMod_Helmet_Tier1-1_GlancePlates")).toBe(null);
    expect(helmet.querySelector("mods > mod").textContent).toBe("ITM_ArmorMod_Helmet_Tier1-1_GlancePlates");
    expect(Model.addMod(helmet, "ITM_ArmorMod_Helmet_Tier1-2_ImpactFoam")).toBe("ITM_ArmorMod_Helmet_Tier1-1_GlancePlates");
    expect(invCodes().includes("ITM_ArmorMod_Helmet_Tier1-1_GlancePlates")).toBeTruthy();
  });

  it("refuses mods that don't suit the item", () => {
    expect(() => Model.addMod(sniper(), "ITM_WeaponMod_Melee_Grip_Tier1-1")).toThrow(/can't go on/);
    expect(() => Model.addMod(sniper(), "ITM_Scrap")).toThrow(/can't go on/);
  });

  it("removes a mod, removes the empty list, and returns the mod to inventory", () => {
    const gun = sniper();
    const beforeCount = invItems().length;
    expect(Model.removeMod(gun, "ITM_WeaponMod_Ranged_Scope_Tier1-1")).toBeFalsy();
    expect(invItems().length).toBe(beforeCount);
    expect(Model.removeMod(gun, "ITM_WeaponMod_Ranged_Barrel_Tier2-3")).toBeTruthy();
    expect(Model.itemMods(gun)).toEqual([]);
    expect(child(gun, "mods")).toBe(null);
    const returned = invItems().find(i => text(i, "templateName") === "ITM_WeaponMod_Ranged_Barrel_Tier2-3");
    expect(returned).toBeTruthy();
    expect(text(returned, "slot")).toBe("0");
    expect(text(returned, "quantity")).toBe("1");

    const helmet = Model.makeItem(d, HELMET);
    Model.addMod(helmet, "ITM_ArmorMod_Helmet_Tier1-1_GlancePlates");
    expect(Model.removeMod(helmet, "ITM_ArmorMod_Helmet_Tier1-1_GlancePlates")).toBeTruthy();
    expect(invCodes().includes("ITM_ArmorMod_Helmet_Tier1-1_GlancePlates")).toBeTruthy();
  });

  it("fits a mod from inventory, consuming one copy and returning any replaced mod", () => {
    const gun = sniper();
    const invBarrel = Model.addInventoryItem(d, "ITM_WeaponMod_Ranged_Barrel_Tier1-1", 1);
    expect(Model.addModFromInventory(gun, invBarrel)).toBe("ITM_WeaponMod_Ranged_Barrel_Tier2-3");
    expect(Model.itemMods(gun)).toEqual(["ITM_WeaponMod_Ranged_Barrel_Tier1-1"]);
    expect(invBarrel.parentNode).toBe(null);
    expect(invCodes().includes("ITM_WeaponMod_Ranged_Barrel_Tier2-3")).toBeTruthy();

    const stackedScope = Model.addInventoryItem(d, "ITM_WeaponMod_Ranged_Scope_Tier1-1", 1);
    setText(stackedScope, "quantity", "3");
    expect(Model.addModFromInventory(gun, stackedScope)).toBe(null);
    expect(Model.itemMods(gun)).toEqual(["ITM_WeaponMod_Ranged_Barrel_Tier1-1", "ITM_WeaponMod_Ranged_Scope_Tier1-1"]);
    expect(stackedScope.parentNode).toBeTruthy();
    expect(text(stackedScope, "quantity")).toBe("2");

    const meleeMod = Model.addInventoryItem(d, "ITM_WeaponMod_Melee_Grip_Tier1-1", 1);
    expect(() => Model.addModFromInventory(gun, meleeMod)).toThrow(/can't go on/);
    expect(meleeMod.parentNode).toBeTruthy();
  });
});

describe("Vehicles", () => {
  beforeEach(() => { d = Fixtures.doc(); });

  it("finds the Kodiak and its slots", () => {
    expect(Model.carName(Model.cars(d)[0], 0)).toBe("Kodiak");
    expect(Model.vehicleSlot(18).label).toBe("Armor");
    expect(Model.vehicleSlot(18).accepts.test("ITM_VehicleArmor_HeavyArmorPlating")).toBeTruthy();
    expect(Model.vehicleSlot(77).label).toBe("Slot 77");
  });
});

describe("Collectibles", () => {
  beforeEach(() => { d = Fixtures.doc(); });
  const def = key => Model.COLLECTIONS.find(c => c.key === key);

  it("reads comma lists and element lists", () => {
    expect(Model.getCollection(d, def("appearances"))).toEqual(["Scientist_Male_Chest", "RangerN_Male_Chest"]);
    expect(Model.getCollection(d, def("creepydolls"))).toEqual(["ITM_CreepyDoll_Zoophiliac"]);
  });

  it("adds to a comma list without duplicates", () => {
    expect(Model.addToCollection(d, def("vehicleParts"), ["ITM_VehicleHood_WolfSkull", "ITM_VehicleHood_Dragon"])).toBe(1);
    expect(text(d.documentElement, "vehicleParts")).toBe("ITM_VehicleHood_WolfSkull,ITM_VehicleHorn_Police,ITM_VehicleHood_Dragon");
  });

  it("adds to an element list as new elements", () => {
    Model.addToCollection(d, def("cassettetapes"), "ITM_CassetteTape_X_ElevenMile_HoonDiary");
    expect(SaveFile.serialize(d.querySelector("cassettetapes"), false)).toBe("<cassettetapes><cassettetape>ITM_CassetteTape_B_Denver_ANewWell</cassettetape><cassettetape>ITM_CassetteTape_X_ElevenMile_HoonDiary</cassettetape></cassettetapes>");
  });

  it("removes entries", () => {
    expect(Model.removeFromCollection(d, def("creepydolls"), "ITM_CreepyDoll_Zoophiliac")).toBeTruthy();
    expect(Model.getCollection(d, def("creepydolls"))).toEqual([]);
    expect(Model.removeFromCollection(d, def("creepydolls"), "ITM_CreepyDoll_Zoophiliac")).toBeFalsy();
  });

  it("handles an empty comma list", () => {
    expect(Model.getCollection(d, def("craftedRecipes"))).toEqual([]);
    Model.addToCollection(d, def("craftedRecipes"), "ITM_Crafting_Recipe_Junk_DogShit");
    expect(text(d.documentElement, "craftedRecipes")).toBe("ITM_Crafting_Recipe_Junk_DogShit");
  });

  it("lists what's missing from every collection", () => {
    for (const c of Model.COLLECTIONS) {
      const missing = Model.missingFromCollection(d, c);
      expect(missing.length).toBeGreaterThan(0);
      for (const have of Model.getCollection(d, c)) expect(missing.includes(have)).toBeFalsy();
    }
  });
});

describe("Character export and import", () => {
  beforeEach(() => { d = Fixtures.doc(); });

  it("round-trips a character into another slot", () => {
    const json = Model.exportCharacter(pcAt(0));
    const target = pcAt(1);
    const pos = SaveFile.serialize(child(target, "position"), false);
    const { pc, warnings } = Model.importCharacter(d, json, target);
    expect(Model.pcs(d).length).toBe(2);
    expect(Model.pcs(d)[1]).toBe(pc);
    expect(Model.pcName(pc)).toBe("Zoë & Co");
    expect(SaveFile.serialize(child(pc, "position"), false)).toBe(pos);
    expect(warnings).toEqual([]);
  });

  it("keeps the target's position even when the import has none", () => {
    const json = JSON.parse(Model.exportCharacter(pcAt(0)));
    const target = pcAt(1);
    const pos = SaveFile.serialize(child(target, "position"), false);
    const xml = new DOMParser().parseFromString(json.xml, "application/xml");
    for (const t of ["position", "rotation"]) { const n = xml.documentElement.querySelector(":scope > " + t); if (n) n.remove(); }
    json.xml = SaveFile.serialize(xml, false);
    const { pc } = Model.importCharacter(d, JSON.stringify(json), target);
    expect(SaveFile.serialize(child(pc, "position"), false)).toBe(pos);
  });

  it("gives imported gear new uids", () => {
    const json = Model.exportCharacter(pcAt(0));
    const { pc } = Model.importCharacter(d, json, pcAt(1));
    const before = [...pcAt(0).querySelectorAll("equipment uid")].map(u => u.textContent);
    for (const u of pc.querySelectorAll("equipment uid")) expect(before.includes(u.textContent)).toBeFalsy();
  });

  it("warns about importing a story companion", () => {
    const json = Model.exportCharacter(pcAt(1));
    expect(Model.importCharacter(d, json, pcAt(1)).warnings.length).toBe(1);
  });

  it("won't put the same companion in the squad twice", () => {
    const json = Model.exportCharacter(pcAt(1));
    const before = SaveFile.serialize(d, false);
    expect(() => Model.importCharacter(d, json, pcAt(0))).toThrow(/already in this squad/);
    expect(SaveFile.serialize(d, false)).toBe(before);
  });

  it("rejects an empty or incomplete character without changing anything", () => {
    const before = SaveFile.serialize(d, false);
    const empty = JSON.stringify({ format: "wasteland3-save-editor/character", xml: "<pc/>" });
    expect(() => Model.importCharacter(d, empty, pcAt(0))).toThrow(/incomplete/);
    expect(SaveFile.serialize(d, false)).toBe(before);
  });

  it("keeps every piece of gear and the rotation on import", () => {
    const json = Model.exportCharacter(pcAt(0));
    const target = pcAt(1);
    const rotation = text(target, "rotation");
    const { pc } = Model.importCharacter(d, json, target);
    expect(pc.querySelectorAll("equipment > item").length).toBe(4);
    expect(text(pc, "rotation")).toBe(rotation);
    const uids = [...d.querySelectorAll("uid")].map(u => u.textContent);
    expect(new Set(uids).size).toBe(uids.length);
  });

  it("lists warnings before anything is replaced", () => {
    const json = Model.exportCharacter(pcAt(1));
    const before = SaveFile.serialize(d, false);
    const check = Model.checkImport(d, json, pcAt(1));
    expect(check.name).toBe("Lucia Wesson");
    expect(check.warnings.length).toBe(1);
    expect(SaveFile.serialize(d, false)).toBe(before);
  });

  it("rejects files that aren't exports", () => {
    expect(() => Model.importCharacter(d, "not json", pcAt(0))).toThrow(/isn't a character export/);
    expect(() => Model.importCharacter(d, '{"format":"other"}', pcAt(0))).toThrow(/isn't a character export/);
    expect(() => Model.importCharacter(d, JSON.stringify({ format: "wasteland3-save-editor/character", xml: "<nope>" }), pcAt(0))).toThrow(/damaged/);
  });
});

describe("Limits that keep saves loadable", () => {
  beforeEach(() => { d = Fixtures.doc(); });

  it("keeps numbers within 32-bit whole numbers", () => {
    expect(Model.clampInt(1e23)).toBe("2147483647");
    expect(Model.clampInt(-1e23)).toBe("-2147483648");
    expect(Model.clampInt("12.7")).toBe("12");
    expect(Model.clampInt("abc", 1)).toBe("1");
    expect(text(Model.addInventoryItem(d, "ITM_Scrap", 1e23), "quantity")).toBe("2147483647");
    Model.setScrap(d, 1e23);
    expect(Model.getScrap(d)).toBe(2147483647);
  });

  it("never offers recipes for gear slots", () => {
    for (const def of Model.GEAR_SLOTS) {
      const accepted = metaData.Items.filter(c => def.accepts.test(c));
      expect(accepted.length).toBeGreaterThan(0);
      expect(accepted.filter(c => /Recipe/.test(c))).toEqual([]);
    }
  });

  it("only offers player turrets for the Kodiak turret", () => {
    const turrets = metaData.Items.filter(c => Model.vehicleSlot(1).accepts.test(c));
    expect(turrets.includes("ITM_Vehicle_Turret_PatriotBlaster")).toBeTruthy();
    expect(turrets.filter(c => /VehicleWeapon|_Npc|AmbushSite|WarBot|PatriarchTank/.test(c))).toEqual([]);
  });

  it("refuses the wrong part for a Kodiak slot", () => {
    const armor = [...d.querySelectorAll("cars item")].find(i => text(i, "slot") === "18");
    expect(() => Model.setVehiclePart(armor, "ITM_VehicleHood_WolfSkull")).toThrow(/can't go in the Armor slot/);
    Model.setVehiclePart(armor, "ITM_VehicleArmor_AlloyArmorPlating");
    expect(text(armor, "templateName")).toBe("ITM_VehicleArmor_AlloyArmorPlating");
  });

  it("only offers headwear for the headwear outfit slot", () => {
    const pc = pcAt(0);
    const it = Model.makeItem(d, "Mask_Male_02", 1);
    setText(it, "slot", 11);
    pc.querySelector("equipment").append(it);
    const options = Model.outfitOptions(pc, it);
    expect(options.length).toBeGreaterThan(0);
    for (const c of options) expect(c.split("_").includes("Helmet")).toBeTruthy();
  });

  it("recognises test, deprecated and NPC-only codes", () => {
    expect(Model.isDevCode("ITM_CassetteTape_Test1")).toBeTruthy();
    expect(Model.isDevCode("ITM_Vehicle_Turret_Payaso_Npc")).toBeTruthy();
    expect(Model.isDevCode("EFF_TEST_StatusEffectTester")).toBeTruthy();
    expect(Model.isDevCode("ITM_Consumable_Healing_MedicPack")).toBeFalsy();
    for (const def of Model.COLLECTIONS.filter(c => c.key !== "appearances")) expect(def.all().filter(Model.isDevCode)).toEqual([]);
  });

  it("treats crafting recipes as recipes, and crafting history as history", () => {
    const recipes = Model.COLLECTIONS.find(c => c.key === "recipes");
    const history = Model.COLLECTIONS.find(c => c.key === "craftedRecipes");
    expect(Model.collectionFor("ITM_Crafting_Recipe_Junk_DogShit")).toBe(recipes);
    Model.addToCollection(d, history, "ITM_Crafting_Recipe_Junk_DogShit");
    expect(Model.getCollection(d, recipes).includes("ITM_Crafting_Recipe_Junk_DogShit")).toBeTruthy();
  });

  it("keeps an ability the character already had when a perk is removed", () => {
    const pc = pcAt(0);
    Model.addAbility(pc, "ABL_Leadership_Rally");
    const r = Model.addPerk(pc, "PRK_Leadership_Rally");
    expect(r.ability).toBe(null);
    Model.removePerk(pc, "PRK_Leadership_Rally");
    expect(Model.hasAbility(pc, "ABL_Leadership_Rally")).toBeTruthy();
    expect(Model.abilities(pc).filter(a => a.textContent === "ABL_Leadership_Rally").length).toBe(1);
  });
});

describe("Stacks", () => {
  const count = (doc, code) => [...doc.querySelectorAll("hostInventory > item")].filter(i => text(i, "templateName") === code);

  it("adds consumables, ammo and scrap as one stack", () => {
    const doc = Fixtures.doc();
    Model.addInventoryItem(doc, "ITM_Consumable_Healing_MedHypo", 6);
    expect(count(doc, "ITM_Consumable_Healing_MedHypo").map(i => text(i, "quantity"))).toEqual(["6"]);
  });

  it("adds gear as one item per copy, each with its own uid", () => {
    const doc = Fixtures.doc();
    const code = "ITM_Equip_Armor_Helmet_Light_Tier2-1_Merc";
    Model.addInventoryItem(doc, code, 6);
    const items = count(doc, code);
    expect(items.length).toBe(6);
    expect(items.every(i => text(i, "quantity") === "1")).toBeTruthy();
    expect(new Set(items.map(i => text(i, "uid"))).size).toBe(6);
  });

  it("caps copies of things that don't stack", () => {
    const doc = Fixtures.doc();
    Model.addInventoryItem(doc, "ITM_WeaponMod_Ranged_Scope_Tier2-1", 1000);
    expect(count(doc, "ITM_WeaponMod_Ranged_Scope_Tier2-1").length).toBe(Model.MAX_COPIES);
  });

  it("treats ammo as stackable, even though its codes have no ITM_ prefix", () => {
    expect(Model.isStackable("Ammo9mm")).toBeTruthy();
    expect(Model.isStackable("ITM_SkillBook_CombatShooting")).toBeFalsy();
  });

  it("splits a stack of gear into separate items", () => {
    const doc = Fixtures.doc();
    const code = "ITM_Equip_Armor_Helmet_Light_Tier2-1_Merc";
    const item = Model.addInventoryItem(doc, code, 1);
    setText(item, "quantity", 3);
    expect(Model.splitStack(item)).toBe(3);
    const items = count(doc, code);
    expect(items.length).toBe(3);
    expect(items.every(i => text(i, "quantity") === "1")).toBeTruthy();
    expect(new Set(items.map(i => text(i, "uid"))).size).toBe(3);
  });

  it("lists ammo so it can be added", () => {
    expect(metaData.Items).toContain("AmmoRocket");
    expect(Model.isInventoryCode("AmmoRocket")).toBeTruthy();
  });

  it("splits big stacks a hundred at a time without losing any", () => {
    const doc = Fixtures.doc();
    const code = "ITM_Equip_Armor_Helmet_Light_Tier2-1_Merc";
    const item = Model.addInventoryItem(doc, code, 1);
    setText(item, "quantity", 250);
    expect(Model.splitStack(item)).toBe(Model.MAX_COPIES);
    const total = count(doc, code).reduce((n, i) => n + +text(i, "quantity"), 0);
    expect(total).toBe(250);
  });

  it("stacks crafted consumables", () => {
    expect(Model.isStackable("ITM_Crafting_Consumable_Alcohol_SuperSqueezins")).toBeTruthy();
  });

  it("clamps infinite numbers to the limit", () => {
    expect(Model.clampInt("1e999")).toBe(String(Model.INT_MAX));
    expect(Model.clampInt(-Infinity, 0)).toBe("0");
  });
});

describe("Party roster, portraits and unique companions", () => {
  const makeRanger = (name, portrait, level = 10) =>
    `<pc><displayName>${name}</displayName><isCustomDisplayName>True</isCustomDisplayName><clientUniqueUGCKey>${uuid()}</clientUniqueUGCKey>` +
    `<portraitName>${portrait}</portraitName><level>${level}</level><xp>1000</xp><hitpoints>100</hitpoints><companionId>-1</companionId>` +
    `<coordination>4</coordination><luck>4</luck><awareness>4</awareness><strength>4</strength><speed>4</speed><intelligence>4</intelligence><charisma>4</charisma>` +
    `<availableAttributePoints>0</availableAttributePoints><availableSkillPoints>0</availableSkillPoints>` +
    `<equipment></equipment><skills></skills><abilities></abilities><position><x>99</x><y>99</y><z>99</z></position><rotation>180</rotation>` +
    `<perks><perk><perkname>BCK_Bookworm</perkname></perk></perks><perkPoints>0</perkPoints><statusEffects></statusEffects></pc>`;

  const makeComp = (cid, bck, level = 12) =>
    `<pc><level>${level}</level><xp>2000</xp><hitpoints>120</hitpoints><companionId>${cid}</companionId>` +
    `<coordination>5</coordination><luck>4</luck><awareness>5</awareness><strength>4</strength><speed>4</speed><intelligence>4</intelligence><charisma>4</charisma>` +
    `<availableAttributePoints>0</availableAttributePoints><availableSkillPoints>0</availableSkillPoints>` +
    `<equipment></equipment><skills></skills><abilities></abilities><position><x>88</x><y>88</y><z>88</z></position><rotation>90</rotation>` +
    `<perks><perk><perkname>${bck}</perkname></perk></perks><perkPoints>0</perkPoints><statusEffects></statusEffects></pc>`;

  const rosterSave = () => Fixtures.doc(
    `<save><version>0.91</version><pcs>${makeRanger("Alpha", "M_28", 15)}${makeComp(7, "BCK_LuciaWesson", 14)}</pcs>` +
    `<rosterpcs>${makeRanger("Wolf", "F_04", 13)}</rosterpcs>` +
    `<nonPartyCnpcs>${makeComp(6, "BCK_MarshalKwon", 14)}${makeComp(4, "BCK_Psychopath", 18)}</nonPartyCnpcs>` +
    `<hostInventory></hostInventory><globals>` +
      `<global><k>G_CompanionStatus_Lucia</k><v>1</v></global>` +
      `<global><k>G_CompanionStatus_Kwon</k><v>3</v></global>` +
      `<global><k>G_Kwon_LeavePartySequenceTriggered</k><v>1</v></global>` +
      `<global><k>G_Kwon_AttackWarnings_CoSpr</k><v>3</v></global>` +
      `<global><k>G_CompanionStatus_Victory</k><v>2</v></global>` +
      `<global><k>a1001_Scotchmo_InColorado</k><v>2</v></global>` +
      `<global><k>m2001_FirstDriver_Dead</k><v>1</v></global>` +
    `</globals></save>`
  );

  it("names Victory Buchanan by companionId rather than background", () => {
    const doc = rosterSave();
    const vic = Model.nonPartyCnpcs(doc)[1];
    expect(Model.pcName(vic)).toBe("Victory Buchanan");
  });

  it("resolves portraits for companions, custom Rangers and duo starters", () => {
    const doc = rosterSave();
    expect(Model.pcPortrait(Model.pcs(doc)[0]).img).toContain("M_28.png");
    expect(Model.pcPortrait(Model.pcs(doc)[1]).img).toContain("WL3_Lucia_Wesson.png");
    expect(Model.pcPortrait(Model.rosterPcs(doc)[0]).img).toContain("F_04.png");
    const yuri = Fixtures.doc(`<save><pcs><pc><displayName>Yuri</displayName><companionId>-1</companionId><perks><perk><perkname>BCK_Yuri</perkname></perk></perks></pc></pcs></save>`);
    expect(Model.pcPortrait(Model.pcs(yuri)[0]).img).toContain("Yuri.png");
  });

  it("summarises met, active, HQ, left, dead and unmet unique companions", () => {
    const doc = rosterSave();
    const r = Model.companionRoster(doc);
    expect(r.total).toBe(8);
    expect(r.metCount).toBe(5);
    expect(r.activeCount).toBe(1);
    expect(r.hqCount).toBe(2);
    const byId = Object.fromEntries(r.entries.map(e => [e.id, e]));
    expect(byId["7"].state).toBe("active");
    expect(byId["4"].state).toBe("hq");
    expect(byId["6"].state).toBe("left");
    expect(byId["10"].state).toBe("met");
    expect(byId["10"].canMove).toBeFalsy();
    expect(byId["12"].state).toBe("dead");
    expect(byId["12"].canMove).toBeFalsy();
    expect(byId["5"].state).toBe("unmet");
    expect(byId["5"].canMove).toBeFalsy();
  });

  it("moves a reserve Ranger into active squad and copies the lead position", () => {
    const doc = rosterSave();
    const lead = Model.pcs(doc)[0];
    setText(child(lead, "position"), "x", "12.5");
    const wolf = Model.rosterPcs(doc)[0];
    const res = Model.addToSquad(doc, wolf);
    expect(res.count).toBe(3);
    expect(res.overCap).toBeFalsy();
    expect(Model.pcs(doc).includes(wolf)).toBeTruthy();
    expect(Model.rosterPcs(doc).length).toBe(0);
    expect(text(child(wolf, "position"), "x")).toBe("12.5");
  });

  it("re-adds a companion who left, updates status to 1 and clears leave/warning flags", () => {
    const doc = rosterSave();
    const kwon = Model.nonPartyCnpcs(doc)[0];
    Model.addToSquad(doc, kwon);
    expect(Model.pcs(doc).includes(kwon)).toBeTruthy();
    expect(Model.getGlobal(doc, "G_CompanionStatus_Kwon")).toBe("1");
    expect(Model.getGlobal(doc, "G_Kwon_LeavePartySequenceTriggered")).toBe(undefined);
    expect(Model.getGlobal(doc, "G_Kwon_AttackWarnings_CoSpr")).toBe(undefined);
  });

  it("moves Rangers to rosterpcs and companions to nonPartyCnpcs with status 2", () => {
    const doc = rosterSave();
    const alpha = Model.pcs(doc)[0];
    const lucia = Model.pcs(doc)[1];
    const r1 = Model.moveToReserve(doc, lucia);
    expect(r1.destination).toBe("nonPartyCnpcs");
    expect(Model.getGlobal(doc, "G_CompanionStatus_Lucia")).toBe("2");
    expect(Model.nonPartyCnpcs(doc).includes(lucia)).toBeTruthy();
    // Can't remove the last remaining active member.
    expect(() => Model.moveToReserve(doc, alpha)).toThrow(/at least one active/);
    Model.addToSquad(doc, Model.rosterPcs(doc)[0]);
    const r2 = Model.moveToReserve(doc, alpha);
    expect(r2.destination).toBe("rosterpcs");
    expect(Model.rosterPcs(doc).includes(alpha)).toBeTruthy();
  });

  // Real saves keep an old <nonPartyCnpcs> copy of a companion after they
  // rejoin the squad (Cordite level 17 in <pcs>, level 15 still at HQ).
  const staleSave = () => Fixtures.doc(
    `<save><version>0.91</version><pcs>${makeRanger("Alpha", "M_01", 19)}${makeComp(5, "BCK_IroncladCordite", 17)}</pcs>` +
    `<rosterpcs></rosterpcs>` +
    `<nonPartyCnpcs>${makeComp(12, "BCK_JodieBell", 16)}${makeComp(5, "BCK_IroncladCordite", 15)}</nonPartyCnpcs>` +
    `<hostInventory></hostInventory><globals>` +
      `<global><k>G_CompanionStatus_Cordite</k><v>1</v></global>` +
      `<global><k>G_CompanionStatus_FirstDriver</k><v>2</v></global>` +
    `</globals></save>`);

  it("treats an HQ copy of a companion who is in the squad as stale", () => {
    const doc = staleSave();
    const [jodie, staleCordite] = Model.nonPartyCnpcs(doc);
    expect(Model.isStaleCnpc(staleCordite)).toBeTruthy();
    expect(Model.isStaleCnpc(jodie)).toBeFalsy();
    expect(Model.hqCnpcs(doc)).toEqual([jodie]);
    const r = Model.companionRoster(doc);
    expect(r.hqCount).toBe(1);
    expect(r.entries.find(e => e.id === "5").state).toBe("active");
    expect(r.entries.find(e => e.id === "12").state).toBe("hq");
  });

  it("swaps companions without leaving duplicates and uses Jodie's FirstDriver status", () => {
    const doc = staleSave();
    const cordite = Model.pcs(doc)[1];
    const jodie = Model.nonPartyCnpcs(doc)[0];
    Model.addToSquad(doc, jodie);
    Model.moveToReserve(doc, cordite);
    const ids = el => el.map(p => text(p, "companionId"));
    expect(ids(Model.pcs(doc))).toEqual(["-1", "12"]);
    expect(ids(Model.nonPartyCnpcs(doc))).toEqual(["5"]);
    expect(Model.nonPartyCnpcs(doc)[0]).toBe(cordite);
    expect(text(cordite, "level")).toBe("17");
    expect(Model.getGlobal(doc, "G_CompanionStatus_Cordite")).toBe("2");
    expect(Model.getGlobal(doc, "G_CompanionStatus_FirstDriver")).toBe("1");
    expect(Model.getGlobal(doc, "G_CompanionStatus_Jodie")).toBe(undefined);
  });

  it("allows going over the 6-member cap and reports overCap", () => {
    const six = Array.from({ length: 6 }, (_, i) => makeRanger("R" + (i + 1), "M_0" + (i + 1))).join("");
    const doc = Fixtures.doc(`<save><version>0.91</version><pcs>${six}</pcs><rosterpcs>${makeRanger("Seventh", "F_07")}</rosterpcs><hostInventory></hostInventory><globals></globals></save>`);
    const res = Model.addToSquad(doc, Model.rosterPcs(doc)[0]);
    expect(res.count).toBe(7);
    expect(res.overCap).toBeTruthy();
  });

  it("imports an exported character as a new squad member and rejects duplicate companions", () => {
    const doc = rosterSave();
    const rangerJson = Model.exportCharacter(Model.pcs(doc)[0]);
    const { pc, count } = Model.importAsNewMember(doc, rangerJson);
    expect(count).toBe(3);
    expect(Model.pcs(doc)[2]).toBe(pc);
    const compJson = Model.exportCharacter(Model.nonPartyCnpcs(doc)[0]);
    expect(() => Model.importAsNewMember(doc, compJson)).toThrow(/already in this save/);
  });
});

describe("Pets & followers", () => {
  const petSave = () => Fixtures.doc(`<save><version>0.91</version><pcs>` +
    `<pc><displayName>Coyote</displayName><companionId>-1</companionId><level>10</level><perks></perks><statusEffects></statusEffects><position><x>33</x><y>10</y><z>50</z></position><rotation>73</rotation></pc>` +
    `<pc><displayName>Hawk</displayName><companionId>-1</companionId><level>10</level><perks><perk><perkname>PRK_AnimalWhisperer_SpiritAnimal</perkname></perk></perks><statusEffects><statusEffect><name>EFF_AnimalCompanion_BearCub_SpiritAnimal</name><turnsRemaining>1</turnsRemaining></statusEffect></statusEffects><position><x>32</x><y>10</y><z>53</z></position><rotation>45</rotation></pc>` +
    `</pcs><followers>` +
    `<followerdata><follower>15</follower><pcName>Hawk</pcName><position><x>32</x><y>10</y><z>53</z></position><rotation>45</rotation></followerdata>` +
    `</followers><globals>` +
    `<global><k>G_FollowerStatus_BearCub</k><v>1</v></global>` +
    `<global><k>G_FollowerStatus_MajorTom</k><v>3</v></global>` +
    `<global><k>G_FollowerStatus_Polly</k><v>3</v></global>` +
    `<global><k>o1001_Polly_Dead</k><v>1</v></global>` +
    `<global><k>G_FollowerStatus_Doe</k><v>2</v></global>` +
    `</globals></save>`);

  it("classifies active, dead, kennel and available pets from XML and globals", () => {
    const doc = petSave();
    const roster = Model.followerRoster(doc);
    expect(roster.activeCount).toBe(1);
    expect(roster.deadCount).toBe(2);
    expect(roster.kennelCount).toBe(1);
    const byId = Object.fromEntries(roster.entries.map(e => [e.id, e]));
    expect(byId["15"].state).toBe("active");
    expect(byId["37"].state).toBe("dead");
    expect(byId["20"].state).toBe("dead");
    expect(byId["40"].state).toBe("kennel");
    expect(byId["16"].state).toBe("available");
  });

  it("revives Major Tomcat with followerdata, status=1 and passive effect", () => {
    const doc = petSave();
    const coyote = Model.pcs(doc)[0];
    const hawk = Model.pcs(doc)[1];
    Model.addOrReviveFollower(doc, "37", coyote);
    expect(Model.followers(doc).length).toBe(2);
    expect(Model.getGlobal(doc, "G_FollowerStatus_MajorTom")).toBe("1");
    expect(Model.hasStatusEffect(coyote, "EFF_AnimalCompanion_MajorTomcat")).toBeTruthy();
    // Spirit Animal owner gets the upgraded passive effect.
    Model.addOrReviveFollower(doc, "20", hawk);
    expect(Model.getGlobal(doc, "G_FollowerStatus_Polly")).toBe("1");
    expect(Model.getGlobal(doc, "o1001_Polly_Dead")).toBe(undefined);
    expect(Model.hasStatusEffect(hawk, "EFF_AnimalCompanion_Polly_SpiritAnimal")).toBeTruthy();
  });

  it("reassigns and removes a follower cleanly", () => {
    const doc = petSave();
    const coyote = Model.pcs(doc)[0];
    const hawk = Model.pcs(doc)[1];
    const cub = Model.followers(doc)[0];
    expect(Model.reassignFollower(doc, cub, coyote)).toBeTruthy();
    expect(text(cub, "pcName")).toBe("Coyote");
    expect(Model.hasStatusEffect(hawk, "EFF_AnimalCompanion_BearCub_SpiritAnimal")).toBeFalsy();
    expect(Model.hasStatusEffect(coyote, "EFF_AnimalCompanion_BearCub")).toBeTruthy();
    expect(Model.removeFollower(doc, cub)).toBeTruthy();
    expect(Model.followers(doc).length).toBe(0);
    expect(Model.getGlobal(doc, "G_FollowerStatus_BearCub")).toBe("2");
    expect(Model.hasStatusEffect(coyote, "EFF_AnimalCompanion_BearCub")).toBeFalsy();
  });

  it("lists every follower number and removes then re-adds Vinters (45) cleanly", () => {
    const doc = petSave();
    const coyote = Model.pcs(doc)[0];
    const byId = () => Object.fromEntries(Model.followerRoster(doc).numbered.map(e => [e.id, e]));
    expect(Object.keys(byId()).length).toBe(54);
    expect(Object.values(byId()).every(e => e.name && e.code)).toBeTruthy();
    // Numbers seen in real saves pin the order of the list.
    expect(byId()["37"].code).toBe("MajorTomcat");
    expect(byId()["44"].code).toBe("Di");
    expect(byId()["45"].code).toBe("BearSuit");
    expect(byId()["15"].state).toBe("active");

    const { node } = Model.addOrReviveFollower(doc, "45", coyote);
    const kennel = Fixtures.doc(`<save><animalCompanions><animaldata><follower>45</follower><pcName>Coyote</pcName><id>1</id></animaldata></animalCompanions></save>`);
    doc.documentElement.append(doc.importNode(kennel.querySelector("animalCompanions"), true));
    const kennelOwner = () => text(Model.animalCompanions(doc)[0], "pcName");
    expect(Model.hasStatusEffect(coyote, "EFF_DLC1_AnimalCompanion_BearSuit")).toBeTruthy();
    Model.removeFollower(doc, node);
    expect(Model.getGlobal(doc, "G_FollowerStatus_BearSuit")).toBe("2");
    expect(Model.hasStatusEffect(coyote, "EFF_DLC1_AnimalCompanion_BearSuit")).toBeFalsy();
    expect(kennelOwner()).toBe("");
    Model.addOrReviveFollower(doc, "45", coyote);
    expect(Model.getGlobal(doc, "G_FollowerStatus_BearSuit")).toBe("1");
    expect(kennelOwner()).toBe("Coyote");
  });

  it("names followers in diff labels", () => {
    const a = petSave();
    const b = petSave();
    Model.addOrReviveFollower(b, "37", Model.pcs(b)[0]);
    const labels = Model.diff(a, b).map(c => c.label);
    expect(labels.some(l => l.includes("Major Tomcat"))).toBeTruthy();
  });
});

describe("Attribute and skill point costs", () => {
  beforeEach(() => { d = Fixtures.doc(); });

  it("uses Wasteland 3 tiered skill costs (1,1,1,2,2,3,3,4,5,6 = 28 total)", () => {
    const expected = [1, 1, 1, 2, 2, 3, 3, 4, 5, 6];
    for (let r = 1; r <= 10; r++) expect(Model.skillPointCost(r - 1, r)).toBe(expected[r - 1]);
    expect(Model.skillPointCost(0, 10)).toBe(28);
    expect(Model.skillPointCost(3, 6)).toBe(7); // 2 + 2 + 3
    expect(Model.skillPointCost(10, 7)).toBe(-15); // -(4 + 5 + 6)
    expect(Model.attributePointCost(3, 7)).toBe(4);
    expect(Model.attributePointCost(6, 4)).toBe(-2);
  });

  it("spends available points, refunds on lower, and avoids fake free points", () => {
    const pc = pcAt(0);
    const tracker = new WeakMap();
    setText(pc, "availableSkillPoints", "5");

    // Raise 0 -> 4 costs 1+1+1+2 = 5 -> 0 remaining.
    const r1 = Model.spendAvailablePoints(pc, "availableSkillPoints", Model.skillPointCost(0, 4), { tracker, key: "skill:280" });
    expect(r1).toEqual({ remaining: 0, spent: 5, over: 0, refunded: 0 });
    expect(text(pc, "availableSkillPoints")).toBe("0");

    // Raise 4 -> 6 costs 2+3 = 5 over budget -> stays 0, tracked as unpaid.
    const r2 = Model.spendAvailablePoints(pc, "availableSkillPoints", Model.skillPointCost(4, 6), { tracker, key: "skill:280" });
    expect(r2).toEqual({ remaining: 0, spent: 0, over: 5, refunded: 0 });

    // Lower 6 -> 4 refunds 5, all absorbed by unpaid -> still 0 (no conjured points).
    const r3 = Model.spendAvailablePoints(pc, "availableSkillPoints", Model.skillPointCost(6, 4), { tracker, key: "skill:280" });
    expect(r3).toEqual({ remaining: 0, spent: 0, over: 0, refunded: 0 });

    // Lower 4 -> 2 refunds 2+1 = 3 real points back to availableSkillPoints.
    const r4 = Model.spendAvailablePoints(pc, "availableSkillPoints", Model.skillPointCost(4, 2), { tracker, key: "skill:280" });
    expect(r4).toEqual({ remaining: 3, spent: 0, over: 0, refunded: 3 });
    expect(text(pc, "availableSkillPoints")).toBe("3");
  });

  it("gives a skill point at every Intelligence rank", () => {
    expect([2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => Model.intelligenceSkillPoints(n - 1, n))).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1]);
    expect(Model.intelligenceSkillPoints(8, 10)).toBe(2); // seen in a real save
    expect(Model.intelligenceSkillPoints(10, 1)).toBe(-9);
    expect(Model.intelligenceSkillPoints(6, 5)).toBe(-1);
  });

  it("knows which perks cost a point and which have lost their skill", () => {
    const desc = code => (codeInfo(code) || {}).desc || "";
    expect(["PRK_BigGuns_MoveUp", "PRK_ToasterRepair_ToasterExpert", "PRK_Generic_Healthy"].every(Model.perkCostsPoint)).toBeTruthy();
    expect(["PRK_CyborgTech", "PRK_Toaster_Illuminati", "PRK_RangerHQ_TunedUp", "PRK_Zoltar_Precognition", "BCK_Bookworm", "QRK_None"].some(Model.perkCostsPoint)).toBeFalsy();
    const pc = pcAt(0);
    expect(Model.unmetPerks(pc, desc)).toEqual([]);
    Model.addPerk(pc, "PRK_CyborgTech");
    Model.addPerk(pc, "PRK_ArmorModding_EfficientArmorer"); // no level in its description
    Model.setSkill(pc, "80", 1);
    expect(Model.unmetPerks(pc, desc)).toEqual(["PRK_SniperRifles_MarkTarget", "PRK_ArmorModding_EfficientArmorer"]);
    Model.setSkill(pc, "80", 2);
    Model.setSkill(pc, "560", 1);
    expect(Model.unmetPerks(pc, desc)).toEqual([]);
  });

  it("maps every non-dev perk to a skill lane, General, or Special with level order", () => {
    const moveUp = Model.perkLaneInfo("PRK_BigGuns_MoveUp", "Big Guns 2: Gain +0.5 Combat Speed.");
    expect(moveUp).toEqual({ laneKey: "skill:30", laneLabel: "Big Guns", skillId: "30", reqLevel: 2, cleanDesc: "Gain +0.5 Combat Speed." });
    const wideSpread = Model.perkLaneInfo("PRK_BigGuns_WideSpread", "Big Guns 10: Wider arc.");
    expect(wideSpread.reqLevel).toBe(10);
    expect(wideSpread.skillId).toBe("30");
    const healthy = Model.perkLaneInfo("PRK_Generic_Healthy", "+35 CON");
    expect(healthy.laneKey).toBe("general");
    const cyborg = Model.perkLaneInfo("PRK_CyborgTech", "Allows equipping Cyborg Tech utility items.");
    expect(cyborg.laneKey).toBe("special");
  });
});

describe("Fog of war", () => {
  const addFog = (doc, worldFow, levelFows) => {
    const root = doc.documentElement;
    const wm = root.appendChild(newEl(doc, "worldMap")).appendChild(newEl(doc, "worldmap"));
    wm.appendChild(newEl(doc, "fow", worldFow));
    const levels = root.querySelector("levels");
    levelFows.forEach(([name, fow]) => {
      const level = levels.appendChild(newEl(doc, "level"));
      level.appendChild(newEl(doc, "name", name));
      level.appendChild(newEl(doc, "fow", fow));
    });
  };
  beforeEach(() => {
    d = Fixtures.doc();
    addFog(d, "010;16;", [["ar_a1001_RangerHQ", "12;02;"], ["ar_x3401_ClownMuseum", "14;"]]);
  });

  it("decodes run-length fog strings", () => {
    expect(Model.fogStats("04219;15;0503;113;")).toEqual({ total: 4740, revealed: 18 });
    expect(Model.fogStats("1262144;")).toEqual({ total: 262144, revealed: 262144 });
    expect(Model.fogStats("garbage")).toBe(null);
    expect(Model.fogStats("")).toBe(null);
  });

  it("names areas from their level codes", () => {
    expect(Model.areaName("ar_a1001_RangerHQ")).toBe("Ranger HQ");
    expect(Model.areaName("ar_a3001_GardenOfTheGods")).toBe("Garden Of The Gods");
    expect(Model.areaName("ar_0000_LibertyBuchanan")).toBe("Liberty Buchanan");
  });

  it("lists the world map and only visited areas that have fog data", () => {
    const maps = Model.fogMaps(d);
    expect(maps.map(m => [m.kind, m.name, m.revealed, m.total, m.cleared])).toEqual([
      ["world", "Colorado world map", 6, 16, false],
      ["area", "Ranger HQ", 2, 4, false],
      ["area", "Clown Museum", 4, 4, true],
    ]);
  });

  it("reveals one map without touching the others", () => {
    const [world, hq] = Model.fogMaps(d);
    expect(Model.clearFog(hq)).toBeTruthy();
    expect(text(hq.node)).toBe("14;");
    expect(text(world.node)).toBe("010;16;");
    expect(Model.clearFog(Model.fogMaps(d)[1])).toBeFalsy();
  });

  it("reveals every map at once, keeping each grid's size", () => {
    expect(Model.clearAllFog(d)).toBe(2);
    expect(Model.fogMaps(d).map(m => text(m.node))).toEqual(["116;", "14;", "14;"]);
    expect(Model.clearAllFog(d)).toBe(0);
  });

  it("can reveal only areas", () => {
    expect(Model.clearAllFog(d, "area")).toBe(1);
    expect(Model.fogMaps(d)[0].cleared).toBeFalsy();
  });
});
