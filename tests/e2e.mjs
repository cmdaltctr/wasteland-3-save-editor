// End-to-end tests: drive the real page the way a person would.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function downloadedBytes(file) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "w3se-")), file.suggestedFilename());
  await file.saveAs(out);
  return fs.readFileSync(out);
}

function check(cond, msg) { if (!cond) throw new Error(msg); }
function equal(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

async function fixtureBytes(page, xml) {
  if (!(await page.evaluate(() => typeof Fixtures !== "undefined"))) await page.addScriptTag({ url: "/tests/fixtures/sampleSave.js" });
  return Buffer.from(await page.evaluate(x => Array.from(Fixtures.saveBytes(x || undefined)), xml || null));
}

async function open(page, bytes, name = "Quicksave1.xml") {
  // Each open gets a fresh document; wait for that rather than for markup a
  // previous open may have left behind.
  await page.evaluate(() => { window.lastDoc = App.save ? App.save.doc : null; });
  await page.setInputFiles("#fileInput", { name, mimeType: "application/octet-stream", buffer: bytes });
  await page.waitForFunction(() => App.save && App.save.doc !== window.lastDoc && document.querySelector("#view-simple .overview"));
}

async function openFixture(page, xml) { await open(page, await fixtureBytes(page, xml)); }

// Click Download, confirm in the review dialog and return the parsed XML.
async function download(page) {
  await page.click("#downloadBtn");
  await page.waitForSelector(".modal");
  const review = await page.textContent(".modal-body");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click(".modal-actions .btn.primary")]);
  const bytes = await downloadedBytes(file);
  const xml = await page.evaluate(b => SaveFile.serialize(SaveFile.read(new Uint8Array(b).buffer).doc, false), Array.from(bytes));
  return { bytes, xml, review, name: file.suggestedFilename() };
}

const value = (xml, tag) => (new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml) || [])[1];
const changeCount = page => page.evaluate(() => { Changes.compute(); return Changes.count(); });

export function endToEnd({ savePath }) {
  const tests = [];
  const test = (name, fn) => tests.push([name, fn]);

  test("shows where saves are kept for each platform", async page => {
    const box = page.locator("#dropzone [data-save-paths]");
    await box.locator("button:text-is('Windows')").click();
    check((await box.locator("code").textContent()) === "%USERPROFILE%\\Documents\\My Games\\Wasteland3\\Save Games\\", "windows path");
    await box.locator("button:has-text('Mac')").click();
    check((await box.locator("code").textContent()).startsWith("~/Library/Application Support/Wasteland3"), "mac path");
    await box.locator("button:has-text('Linux')").click();
    check((await box.locator("code").textContent()).startsWith("~/.config/Wasteland3"), "linux path");
    check(await box.locator("button:has-text('Copy')").isVisible(), "copy button");
  });

  test("says the editor is used at your own risk", async page => {
    check(/own risk/.test(await page.textContent("#dropzone .caution")), "warning on the open screen");
    check(/own risk/.test(await page.textContent(".site-footer")), "warning in the footer");
  });

  test("warns when a skill is raised and offers skill points instead", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Squad')");
    const skills = page.locator("section[data-section='Skills']");
    check(!(await skills.locator(".caution").count()), "no warning before any change");
    check(!(await page.locator("text=Combat Shooting is a hidden skill").count()), "no separate Combat Shooting box");
    const box = skills.locator(".row input").first();
    const before = await box.inputValue();
    await box.fill(String(+before + 2));
    check(/raised from/.test(await skills.locator(".caution").textContent()), "warning appears while typing");
    equal(await page.evaluate(() => document.activeElement.tagName), "INPUT", "focus stays in the box");
    await skills.locator(".caution button").click();
    equal(await skills.locator(".row input").first().inputValue(), before, "old level put back");
    check(!(await skills.locator(".caution").count()), "warning gone");
    equal(await page.evaluate(() => document.activeElement.closest("[data-focus]").dataset.focus), "skillpoints", "cursor in unspent skill points");
  });

  test("warns when a perk is added and can swap it for a perk point", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Squad')");
    const perks = page.locator("section[data-section='Background, quirk & perks']");
    const points = +(await page.inputValue("[data-focus=perkpoints] input"));
    await perks.locator("input[placeholder^='Find a perk']").fill("rally");
    await perks.locator("[role=option]").first().click();
    await perks.locator("button:has-text('Add perk')").click();
    check(/was added here, not in game/.test(await perks.locator(".caution").textContent()), "warning after adding");
    await perks.locator(".caution button").click();
    equal(+(await page.inputValue("[data-focus=perkpoints] input")), points + 1, "one perk point given");
    check(!(await page.locator("section[data-section='Background, quirk & perks'] .caution").count()), "warning gone");
  });

  test("perk warning comes back after undo, and survives a raw XML edit", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Squad')");
    const perks = () => page.locator("section[data-section='Background, quirk & perks']");
    await perks().locator("input[placeholder^='Find a perk']").fill("rally");
    await perks().locator("[role=option]").first().click();
    await perks().locator("button:has-text('Add perk')").click();
    await perks().locator(".caution button").click();
    check(!(await perks().locator(".caution").count()), "gone after swapping for a point");
    await page.click("#undoBtn");
    check(/was added here, not in game/.test(await perks().locator(".caution").textContent()), "back after undo");
    await page.selectOption("#viewSelect", "raw");
    await page.waitForFunction(() => (document.querySelector(".raw-fallback") || {}).value?.includes("PRK_"));
    await page.$eval(".raw-fallback", t => { t.value = t.value.replace("<difficulty>3</difficulty>", "<difficulty>2</difficulty>"); t.dispatchEvent(new Event("input")); });
    await page.selectOption("#viewSelect", "simple");
    check(/was added here, not in game/.test(await perks().locator(".caution").textContent()), "still there after the raw edit");
  });

  test("no false 'not downloaded' warning after undoing everything", async page => {
    await openFixture(page);
    await page.fill("[data-focus=money] input", "1");
    await page.locator("[data-focus=money] input").blur();
    await page.click("#undoBtn");
    let asked = false;
    page.on("dialog", d => { asked = true; d.dismiss(); });
    await open(page, await fixtureBytes(page));
    check(!asked, "didn't ask about unsaved changes");
  });

  test("two boxes for the same story flag stay in step", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('World')");
    await page.fill(".card:has(h3:text('Story flags')) input[type=search]", "G_Fame");
    await page.fill("[data-focus='flag:G_Fame'] input", "300");
    await page.focus("[data-focus=G_Fame] input");
    await page.locator("[data-focus=G_Fame] input").blur();
    equal(await page.inputValue("[data-focus=G_Fame] input"), "300", "overview box shows the new value after leaving it");
    equal(await page.evaluate(() => Model.getGlobal(App.save.doc, "G_Fame")), "300", "save has it");
  });

  test("says how to put the save back, and keeps saying it", async page => {
    await openFixture(page);
    await page.fill("[data-focus=money] input", "1");
    await download(page);
    await page.waitForTimeout(3500);
    check(/over the original/.test(await page.textContent("#nextStep")), "next step still shown");
  });

  test("Compare keeps the open save as it was when picked", async page => {
    await openFixture(page);
    await page.click("#tabs [data-tab=compare]");
    await page.click(".compare-slots button:has-text('Use the open save') >> nth=0");
    await page.click("#tabs [data-tab=edit]");
    await page.fill("[data-focus=money] input", "200");
    await page.click("#tabs [data-tab=compare]");
    await page.click(".compare-slots button:has-text('Use the open save') >> nth=1");
    await page.click("#tab-compare .row-actions .btn.primary:has-text('Compare')");
    await page.waitForFunction(() => /Money/.test(document.querySelector("#tab-compare").textContent));
  });

  test("warns when Level is raised", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Squad')");
    const basics = page.locator("section[data-section='Basics']");
    const level = basics.locator("label.field:has-text('Level') input").first();
    await level.fill(String(+(await level.inputValue()) + 1));
    check(/Level raised from/.test(await basics.locator(".caution").textContent()), "level warning");
  });

  test("links in warnings jump to the right place", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Squad')");
    await page.click("section[data-section='Skills'] .hint .link-btn");
    await page.waitForSelector("section[data-section='Basics'].section-flash");
    equal(await page.evaluate(() => document.activeElement.closest("[data-focus]").dataset.focus), "skillpoints", "cursor in unspent skill points");
    await page.selectOption("#viewSelect", "tree");
    await page.click("#view-tree .caution .link-btn");
    await page.waitForSelector("#view-simple:not([hidden]) .overview");
    equal(await page.inputValue("#viewSelect"), "simple", "view picker follows");
  });

  test("asks for the .xml file when a folder is dropped", async page => {
    await page.evaluate(() => {
      const folder = { isDirectory: true, name: "Quicksave1" };
      const e = new Event("drop", { cancelable: true });
      Object.defineProperty(e, "dataTransfer", { value: { items: [{ webkitGetAsEntry: () => folder }], files: [] } });
      dispatchEvent(e);
    });
    await page.waitForSelector("#banner:not([hidden])");
    check(/drag the .xml file inside it/.test(await page.textContent("#banner")), "explains what to drop");
  });

  test("shows a readable location name", async page => {
    await openFixture(page);
    equal(await page.textContent(".overview .stat strong"), "Ranger HQ", "location");
  });

  test("rejects a file that isn't a save", async page => {
    await page.setInputFiles("#fileInput", { name: "notes.xml", mimeType: "text/plain", buffer: Buffer.from("hello") });
    await page.waitForSelector("#banner:not([hidden])");
    check((await page.textContent("#banner")).includes("doesn't look like a Wasteland 3 save"), "error message");
  });

  test("downloads an unchanged save with identical XML", async page => {
    await openFixture(page);
    const original = await page.evaluate(() => Fixtures.XML);
    const out = await download(page);
    equal(out.xml, original, "xml");
    equal(out.name, "Quicksave1.xml", "file name");
    check(out.review.includes("Nothing has changed"), "review says nothing changed");
  });

  test("edits money, counts the change and lists it before download", async page => {
    await openFixture(page);
    await page.fill("[data-focus=money] input", "123456");
    await page.waitForFunction(() => document.getElementById("changeBadge").textContent === "1 change");
    const out = await download(page);
    equal(value(out.xml, "money"), "123456", "money");
    check(out.review.includes("5657") && out.review.includes("123456"), "review shows old and new values");
    check(!/\bnull\b/.test(out.review), "no stray null in the review");
  });

  test("undo and redo with buttons and keyboard", async page => {
    await openFixture(page);
    await page.fill("[data-focus=money] input", "1");
    await page.click("#undoBtn");
    equal(await page.inputValue("[data-focus=money] input"), "5657", "after undo");
    await page.click("#redoBtn");
    equal(await page.inputValue("[data-focus=money] input"), "1", "after redo");
    await page.click("h1");
    await page.keyboard.press("Control+z");
    equal(await page.inputValue("[data-focus=money] input"), "5657", "after Ctrl+Z");
    equal(await changeCount(page), 0, "changes after undo");
  });

  test("adds an item by searching for it", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Inventory')");
    await page.fill(".add-row input.qty", "7");
    await page.fill("#inventory-picker input", "med hypo");
    await page.keyboard.press("Enter");
    equal(await changeCount(page), 0, "picking alone doesn't change the save");
    await page.click("#inventory-picker button:has-text('Add to inventory')");
    const out = await download(page);
    check(/<templateName>ITM_Consumable_Healing_MedHypo<\/templateName><slot>0<\/slot><ammoLoaded>0<\/ammoLoaded><quantity>7<\/quantity><uid>[0-9a-f-]{36}<\/uid>/.test(out.xml), "new item in xml");
  });

  test("inventory tabs show one compartment at a time", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Inventory')");
    const count = async c => +(await page.textContent(`.inv-tabs button[data-category='${c}'] .count`));
    const all = await count("");
    check(all > 0, "the All tab counts every item");
    let sum = 0;
    for (const c of ["Weapons", "Armor", "Ammo", "Consumables", "Mods", "Junk", "Misc"]) sum += await count(c);
    equal(sum, all, "compartment counts add up to All");
    await page.click(".inv-tabs button[data-category='Weapons']");
    equal(await page.getAttribute(".inv-tabs button.active", "data-category"), "Weapons", "active tab");
    const shown = await page.$$eval(".inv-tabs ~ div .rows > .row", rows => rows.length);
    check(shown > 0 && shown <= await count("Weapons"), "only weapons are listed");
  });

  test("toggles a mutation and adds a perk with its ability", async page => {
    await openFixture(page);
    await page.click(".toggle:has-text('Third Eye')");
    await page.fill(".card:has(h3:text('Background, quirk & perks')) .picker input", "rally");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const out = await download(page);
    check(out.xml.includes("<statusEffect><name>EFF_Radiation_ThirdEye</name><turnsRemaining>1</turnsRemaining></statusEffect>"), "mutation");
    check(out.xml.includes("<perkname>PRK_Leadership_Rally</perkname>"), "perk");
    check(out.xml.includes("<ability>ABL_Leadership_Rally</ability>"), "ability");
  });

  test("equips a helmet from the inventory", async page => {
    await openFixture(page);
    const tabs = await page.locator(".subtabs button").allTextContents();
    check(tabs.indexOf("Equipment") === tabs.indexOf("Inventory") + 1 && tabs.indexOf("Kodiak") === tabs.indexOf("Equipment") + 1, "Equipment tab sits between Inventory and Kodiak");
    await page.click(".subtabs button[data-key='view-equipment']");
    await page.click(".row:has(.slot-label:text('Helmet')) button:has-text('Equip')");
    await page.fill(".modal .picker input", "helmet");
    await page.keyboard.press("Enter");
    const out = await download(page);
    check(/<item><templateName>ITM_Equip_Armor_Helmet_Light_Tier6-1_RangerHelmet<\/templateName><slot>28<\/slot>/.test(out.xml), "helmet equipped in slot 28");
  });

  test("equips something that isn't in the inventory yet", async page => {
    await openFixture(page);
    await page.click(".subtabs button[data-key='view-equipment']");
    await page.click(".row:has(.slot-label:text('Primary weapon')) button:has-text('Change')");
    await page.fill(".modal .picker input", "ITM_Equip_Weapon_SniperRifle_Tier1-1_SlagSniper");
    await page.keyboard.press("Enter");
    const out = await download(page);
    check(/<item><templateName>ITM_Equip_Weapon_SniperRifle_Tier1-1_SlagSniper<\/templateName><slot>1<\/slot>/.test(out.xml), "new weapon equipped");
    check(/<item><templateName>ITM_Equip_Weapon_SniperRifle_Tier6-1_SR2000Argent<\/templateName><slot>0<\/slot>/.test(out.xml), "old weapon moved to inventory");
  });

  test("adds and removes weapon mods", async page => {
    await openFixture(page);
    await page.click(".subtabs button[data-key='view-equipment']");
    check((await page.textContent(".row:has(.slot-label:text('Primary weapon')) .mod-mini-card")).includes("Mod · Barrel"), "installed mod shown as mini-card");
    const mods = ".row:has(.slot-label:text('Primary weapon')) button:has-text('Mods')";
    await page.click(mods);
    await page.fill(".modal .picker input", "ITM_WeaponMod_Ranged_Scope_Tier1-1");
    await page.keyboard.press("Enter");
    await page.click(mods);
    await page.click(".modal .row:has-text('ITM_WeaponMod_Ranged_Barrel_Tier2-3') button[title=Remove]");
    const out = await download(page);
    check(out.xml.includes("<mods><mod>ITM_WeaponMod_Ranged_Scope_Tier1-1</mod></mods>"), "scope added, barrel removed");
    check(/<hostInventory>[\s\S]*<item><templateName>ITM_WeaponMod_Ranged_Barrel_Tier2-3<\/templateName><slot>0<\/slot>/.test(out.xml), "removed barrel returned to inventory");
  });

  test("fits a mod from inventory and returns replaced mod to inventory", async page => {
    await openFixture(page);
    await page.click(".subtabs button[data-key='view-equipment']");
    const mods = ".row:has(.slot-label:text('Primary weapon')) button:has-text('Mods')";
    await page.click(mods);
    await page.click(".modal .row:has-text('ITM_WeaponMod_Ranged_Barrel_Tier2-3') button[title=Remove]");
    await page.click(mods);
    await page.fill(".modal .picker input", "ITM_WeaponMod_Ranged_Barrel_Tier1-1");
    await page.keyboard.press("Enter");
    await page.click(mods);
    await page.fill(".modal .picker input", "ITM_WeaponMod_Ranged_Barrel_Tier2-3");
    check((await page.textContent(".modal .picker-list li.active")).includes("In inventory (1)"), "owned mod listed first");
    await page.keyboard.press("Enter");
    const out = await download(page);
    check(out.xml.includes("<mods><mod>ITM_WeaponMod_Ranged_Barrel_Tier2-3</mod></mods>"), "owned barrel fitted");
    const invXml = out.xml.slice(out.xml.indexOf("<hostInventory>"), out.xml.indexOf("</hostInventory>"));
    check(!invXml.includes("ITM_WeaponMod_Ranged_Barrel_Tier2-3"), "fitted mod consumed from inventory");
    check(invXml.includes("ITM_WeaponMod_Ranged_Barrel_Tier1-1"), "replaced mod returned to inventory");
  });

  test("duplicates equipped and modded items into the inventory", async page => {
    await openFixture(page);
    await page.click(".subtabs button[data-key='view-equipment']");
    const row = label => `.row:has(.slot-label:text('${label}'))`;
    equal(await page.locator(`${row("Helmet")} button[title^=Duplicate]`).count(), 0, "buttons on an empty slot");
    const weapon = "<templateName>ITM_Equip_Weapon_SniperRifle_Tier6-1_SR2000Argent</templateName>";
    const barrel = "<mods><mod>ITM_WeaponMod_Ranged_Barrel_Tier2-3</mod></mods>";
    const inventoryOf = xml => xml.slice(xml.indexOf("<hostInventory>"), xml.indexOf("</hostInventory>"));
    const copies = xml => inventoryOf(xml).split(weapon).length - 1;
    const duplicate = `${row("Primary weapon")} button[title='Duplicate to inventory']`;

    await page.click(duplicate);
    let out = await download(page);
    equal(copies(out.xml), 1, "copies after duplicating");
    check(inventoryOf(out.xml).includes(barrel), "copy keeps the mod");
    check(out.xml.includes(`${weapon}<slot>1</slot>`), "original still equipped");
    await page.click("#toast button:has-text('Undo')");
    out = await download(page);
    equal(copies(out.xml), 0, "copies after undo");

    await page.click(duplicate);
    await page.click(".subtabs button[data-key='view-inventory']");
    const card = "[data-section='Modded items (1)'] button[title=Duplicate]";
    await page.click(card);
    out = await download(page);
    equal(copies(out.xml), 2, "copies after duplicating in Modded items");
    equal(inventoryOf(out.xml).split(barrel).length - 1, 2, "modded copies");
    await page.click("#toast button:has-text('Undo')");
    out = await download(page);
    equal(copies(out.xml), 1, "copies after second undo");
  });

  test("deletes an equipped item without moving it to the inventory", async page => {
    await openFixture(page);
    await page.click(".subtabs button[data-key='view-equipment']");
    const row = label => `.row:has(.slot-label:text('${label}'))`;
    equal(await page.locator(`${row("Helmet")} button[title=Delete]`).count(), 0, "delete button on an empty slot");
    const weapon = "ITM_Equip_Weapon_SniperRifle_Tier6-1_SR2000Argent</templateName><slot>1</slot>";
    const itemsIn = xml => xml.slice(xml.indexOf("<hostInventory>"), xml.indexOf("</hostInventory>")).split("<item>").length;
    const before = await download(page);
    check(before.xml.includes(weapon), "weapon equipped at the start");

    await page.click(`${row("Primary weapon")} button[title=Delete]`);
    let out = await download(page);
    check(!out.xml.includes(weapon), "weapon gone from the slot");
    equal(itemsIn(out.xml), itemsIn(before.xml), "inventory size");
    equal(await page.locator(`${row("Primary weapon")} button:has-text('Unequip')`).count(), 0, "slot shows as empty");

    await page.click("#toast button:has-text('Undo')");
    out = await download(page);
    check(out.xml.includes(weapon), "undo puts it back");
  });

  test("lists changes since the last download", async page => {
    await openFixture(page);
    await page.fill("[data-focus=money] input", "1");
    await download(page);
    await page.fill("[data-focus=G_Fame] input", "5");
    await page.waitForFunction(() => document.getElementById("changeBadge").textContent === "1 change since download");
    await page.click("#changeBadge");
    const since = await page.textContent(".modal-body");
    check(since.includes("1 change since your last download") && since.includes("G_Fame") && !since.includes("Money"), "since download list");
    await page.click(".modal-body button:has-text('Since opening')");
    const all = await page.textContent(".modal-body");
    check(all.includes("2 changes since you opened") && all.includes("Money"), "since open list");
  });

  test("adds every missing creepy doll", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Collectibles')");
    await page.click("details:has-text('Creepy dolls') summary");
    await page.click("details:has-text('Creepy dolls') button:has-text('Tick all')");
    const out = await download(page);
    const dolls = await page.evaluate(() => metaData.Items.filter(c => c.startsWith("ITM_CreepyDoll_")).length);
    equal((out.xml.match(/<creepydoll>/g) || []).length, dolls, "doll count");
  });

  test("changes fame, reputation and a story flag", async page => {
    await openFixture(page);
    await page.fill("[data-focus=G_Fame] input", "300");
    await page.click(".subtabs button:has-text('World')");
    await page.fill("[data-focus=G_Reputation_Gippers] input", "50");
    await page.fill(".card:has(h3:text('Story flags')) input[type=search]", "Patriarch");
    await page.fill("[data-focus='flag:a5101_Patriarch_HadFirstConversation'] input", "0");
    const out = await download(page);
    check(out.xml.includes("<k>G_Fame</k><v>300</v>"), "fame");
    check(out.xml.includes("<k>G_Reputation_Gippers</k><v>50</v>"), "reputation");
    check(out.xml.includes("<k>a5101_Patriarch_HadFirstConversation</k><v>0</v>"), "flag");
  });

  test("swaps a Kodiak part", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Kodiak')");
    await page.click(".row:has(.slot-label:text('Armor')) button:has-text('Change')");
    await page.fill(".modal .picker input", "VehicleArmor_AlloyArmorPlating");
    await page.keyboard.press("Enter");
    const out = await download(page);
    check(out.xml.includes("<templateName>ITM_VehicleArmor_AlloyArmorPlating</templateName><slot>18</slot>"), "armor swapped");
  });

  test("highlights changes in the tree view", async page => {
    await openFixture(page);
    await page.fill("[data-focus=money] input", "1");
    await page.selectOption("#viewSelect", "tree");
    await page.waitForSelector("li.changed");
    check((await page.textContent("li.changed")).includes("money"), "money row highlighted");
  });

  test("raw XML edits apply, and invalid XML is held back", async page => {
    await openFixture(page);
    await page.selectOption("#viewSelect", "raw");
    await page.waitForFunction(() => (document.querySelector(".raw-fallback") || {}).value?.includes("<money>5657</money>"));
    await page.$eval(".raw-fallback", t => { t.value = t.value.replace("<money>5657</money>", "<money>77</money>"); t.dispatchEvent(new Event("input")); });
    await page.selectOption("#viewSelect", "simple");
    equal(await page.inputValue("[data-focus=money] input"), "77", "money after raw edit");
    await page.selectOption("#viewSelect", "raw");
    await page.$eval(".raw-fallback", t => { t.value = t.value.replace("<money>77</money>", "<money>77</mony>"); t.dispatchEvent(new Event("input")); });
    await page.selectOption("#viewSelect", "simple");
    check(await page.isVisible("#banner"), "banner about invalid XML");
    equal(await page.inputValue("#viewSelect"), "raw", "stays on raw view");
  });

  test("outfits are unlocked rather than added to the inventory", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Inventory')");
    await page.fill("#inventory-picker input", "hipster outfit");
    const options = await page.locator(".picker-list li").allTextContents();
    check(!options.some(o => o.includes("ITM_Appearance_HipsterOutfit")), "hipster outfit not offered for the inventory");
    await page.click("#tabs [data-tab=codes]");
    await page.fill("#tab-codes input[type=search]", "elf outfit");
    await page.click("#tab-codes .code-row:has(code:text-is('ITM_Appearance_ElfOutfit')) button:has-text('Show in Collectibles')");
    await page.waitForSelector(".outfit-set[data-set=Elf]");
    await page.check(".outfit-set[data-set=Elf] > .row input[type=checkbox]");
    const out = await download(page);
    check(/<appearances>[^<]*Elf_Male_Chest/.test(out.xml), "elf pieces unlocked");
    check(!out.xml.includes("<templateName>ITM_Appearance_ElfOutfit</templateName>"), "no outfit item added");
    check(out.review.includes("Elf Male Chest"), "review lists pieces by name");
    check(!out.review.includes("Scientist_Male_Chest,RangerN"), "review doesn't dump the whole list");
  });

  test("Codes tab adds items without leaving the tab", async page => {
    await openFixture(page);
    await page.click("#tabs [data-tab=codes]");
    await page.fill("#tab-codes input[type=search]", "med hypo");
    await page.click("#tab-codes .code-row:has(code:text-is('ITM_Consumable_Healing_MedHypo')) button:has-text('Add to inventory')");
    equal(await changeCount(page), 1, "changes");
  });

  test("Ctrl+K search jumps to a field", async page => {
    await openFixture(page);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("scrap");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement && document.activeElement.closest("[data-focus=scrap]"));
  });

  test("compares two saves and copies the difference", async page => {
    await openFixture(page);
    const after = await fixtureBytes(page, await page.evaluate(() => Fixtures.XML.replace("<k>G_Fame</k><v>107</v>", "<k>G_Fame</k><v>999</v>")));
    const before = await fixtureBytes(page);
    await page.click("#tabs [data-tab=compare]");
    const inputs = page.locator("#tab-compare input[type=file]");
    await inputs.nth(0).setInputFiles({ name: "before.xml", mimeType: "application/octet-stream", buffer: before });
    await inputs.nth(1).setInputFiles({ name: "after.xml", mimeType: "application/octet-stream", buffer: after });
    await page.click("#tab-compare button:has-text('Compare')");
    check((await page.textContent("#tab-compare")).includes("1 difference"), "one difference");
    await page.click("button:has-text('Select all shown')");
    await page.click("button:has-text('Copy selected changes')");
    await page.click(".modal-actions button:has-text('Copy')");
    equal(await page.evaluate(() => Model.getGlobal(App.save.doc, "G_Fame")), "999", "fame copied");
  });

  test("exports a character and imports it over another", async page => {
    await openFixture(page);
    const [file] = await Promise.all([page.waitForEvent("download"), page.click("button:has-text('Export character')")]);
    const json = await downloadedBytes(file);
    await page.click(".pc-list button:nth-child(2)");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.click("button:has-text('Replace with imported')")]);
    await chooser.setFiles({ name: "c.json", mimeType: "application/json", buffer: json });
    await page.click(".modal-actions button:has-text('Replace')");
    await page.waitForFunction(() => Model.pcs(App.save.doc).map(p => Model.pcName(p)).join() === "Zoë & Co,Zoë & Co");
  });

  test("counts a character imported over themselves as a change", async page => {
    await openFixture(page);
    await page.evaluate(() => {
      const pc = Model.pcs(App.save.doc)[1];
      const json = JSON.parse(Model.exportCharacter(pc));
      json.xml = json.xml.replace(/<level>\d+<\/level>/, "<level>30</level>");
      Model.importCharacter(App.save.doc, JSON.stringify(json), pc);
      App.changed("test");
    });
    check(await changeCount(page) > 0, "the import shows up in the change count");
  });

  test("survives several open, edit and download cycles", async page => {
    let bytes = await fixtureBytes(page);
    for (let i = 1; i <= 4; i++) {
      await open(page, bytes);
      await page.fill("[data-focus=money] input", String(i * 100));
      const out = await download(page);
      equal(value(out.xml, "money"), String(i * 100), "money in cycle " + i);
      bytes = out.bytes;
    }
  });

  test("unapplied raw XML edits can't silently undo other edits", async page => {
    await openFixture(page);
    await page.fill("[data-focus=money] input", "1111");
    await page.selectOption("#viewSelect", "raw");
    await page.waitForFunction(() => (document.querySelector(".raw-fallback") || {}).value?.includes("<money>1111</money>"));
    await page.$eval(".raw-fallback", t => { t.value = t.value.replace("<difficulty>3</difficulty>", "<difficulty>2</difficulty>"); t.dispatchEvent(new Event("input")); });
    await page.click("#undoBtn");
    check(/haven't been applied/.test(await page.textContent(".modal")), "asks what to do with the raw edits");
    await page.click(".modal-actions button:has-text('Keep editing')");
    check((await page.inputValue(".raw-fallback")).includes("<difficulty>2</difficulty>"), "raw text kept");
    equal(await page.evaluate(() => text(App.save.doc.documentElement, "money")), "1111", "nothing undone yet");
    await page.click("#undoBtn");
    await page.click(".modal-actions button:has-text('Throw them away and undo')");
    equal(await page.evaluate(() => text(App.save.doc.documentElement, "money")), "5657", "undo ran");
    equal(await page.evaluate(() => text(App.save.doc.documentElement, "difficulty")), "3", "raw edit dropped");
  });

  test("Quick search applies pending raw edits first", async page => {
    await openFixture(page);
    await page.selectOption("#viewSelect", "raw");
    await page.waitForFunction(() => (document.querySelector(".raw-fallback") || {}).value?.includes("<money>5657</money>"));
    await page.$eval(".raw-fallback", t => { t.value = t.value.replace("<money>5657</money>", "<money>42</money>"); t.dispatchEvent(new Event("input")); });
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".modal .picker input");
    await page.keyboard.type("med hypo");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => [...App.save.doc.querySelectorAll("hostInventory > item")].some(i => text(i, "templateName") === "ITM_Consumable_Healing_MedHypo"));
    await page.selectOption("#viewSelect", "simple");
    equal(await page.evaluate(() => text(App.save.doc.documentElement, "money")), "42", "raw edit kept");
    check(await page.evaluate(() => [...App.save.doc.querySelectorAll("hostInventory > item")].some(i => text(i, "templateName") === "ITM_Consumable_Healing_MedHypo")), "added item kept");
  });

  test("number boxes refuse values the game can't hold", async page => {
    await openFixture(page);
    const money = "[data-focus=money] input";
    await page.fill(money, "-5");
    check(await page.evaluate(() => text(App.save.doc.documentElement, "money")) === "5657", "negative money not written");
    await page.fill(money, "99999999999");
    check(await page.evaluate(() => text(App.save.doc.documentElement, "money")) === "5657", "huge money not written");
    await page.click("h1");
    equal(await page.inputValue(money), "5657", "box restored on leaving it");
    await page.fill(money, "");
    await page.click("h1");
    equal(await page.inputValue(money), "5657", "empty box restored");
  });

  test("Tree duplicates items with new uids and won't duplicate squad members", async page => {
    await openFixture(page);
    await page.selectOption("#viewSelect", "tree");
    await page.fill(".tree-tools input", "ITM_Scrap");
    await page.press(".tree-tools input", "Enter");
    await page.click(".results button.link");
    await page.evaluate(() => { const li = document.querySelector("li.flash"); li.parentElement.closest("li").querySelector(":scope > .node button[title=Duplicate]").click(); });
    const uids = await page.evaluate(() => [...App.save.doc.querySelectorAll("uid")].map(u => u.textContent));
    equal(new Set(uids).size, uids.length, "all uids unique");
    await page.fill(".tree-tools input", "companionId");
    await page.press(".tree-tools input", "Enter");
    await page.click(".results button.link");
    const pcHasDuplicate = await page.evaluate(() => { const li = document.querySelector("li.flash"); return !!li.parentElement.closest("li").querySelector(":scope > .node button[title=Duplicate]"); });
    check(!pcHasDuplicate, "no duplicate button on a squad member");
  });

  test("copies only what was ticked, after showing the list", async page => {
    await openFixture(page);
    const base = await page.evaluate(() => Fixtures.XML);
    const before = await fixtureBytes(page);
    const after = await fixtureBytes(page, base.replace("<k>G_Fame</k><v>107</v>", "<k>G_Fame</k><v>999</v>").replace("<money>5657</money>", "<money>1</money>"));
    await page.click("#tabs [data-tab=compare]");
    const inputs = page.locator("#tab-compare input[type=file]");
    await inputs.nth(0).setInputFiles({ name: "before.xml", mimeType: "application/octet-stream", buffer: before });
    await inputs.nth(1).setInputFiles({ name: "after.xml", mimeType: "application/octet-stream", buffer: after });
    await page.click("#tab-compare button:has-text('Compare')");
    await page.fill("#tab-compare input[type=search]", "fame");
    await page.click("button:has-text('Select all shown')");
    await page.fill("#tab-compare input[type=search]", "");
    await page.click("button:has-text('Copy selected changes')");
    check((await page.textContent(".modal-body")).includes("G_Fame"), "confirm lists the change");
    await page.click(".modal-actions button:has-text('Copy')");
    equal(await page.evaluate(() => Model.getGlobal(App.save.doc, "G_Fame")), "999", "fame copied");
    equal(await page.evaluate(() => text(App.save.doc.documentElement, "money")), "5657", "money not copied");
  });

  test("shows unique companions met vs greyed unmet, and moves reserve characters past 6", async page => {
    const xml = await page.evaluate(() => {
      const ranger = (n, p) =>
        `<pc><displayName>${n}</displayName><isCustomDisplayName>True</isCustomDisplayName><clientUniqueUGCKey>${uuid()}</clientUniqueUGCKey>` +
        `<portraitName>${p}</portraitName><level>10</level><xp>1000</xp><hitpoints>100</hitpoints><companionId>-1</companionId>` +
        `<coordination>4</coordination><luck>4</luck><awareness>4</awareness><strength>4</strength><speed>4</speed><intelligence>4</intelligence><charisma>4</charisma>` +
        `<availableAttributePoints>0</availableAttributePoints><availableSkillPoints>0</availableSkillPoints>` +
        `<equipment></equipment><skills></skills><abilities></abilities><position><x>1</x><y>2</y><z>3</z></position><rotation>10</rotation>` +
        `<perks><perk><perkname>BCK_Bookworm</perkname></perk></perks><perkPoints>0</perkPoints><statusEffects></statusEffects></pc>`;
      const comp = (cid, bck) =>
        `<pc><level>10</level><xp>1000</xp><hitpoints>100</hitpoints><companionId>${cid}</companionId>` +
        `<coordination>4</coordination><luck>4</luck><awareness>4</awareness><strength>4</strength><speed>4</speed><intelligence>4</intelligence><charisma>4</charisma>` +
        `<availableAttributePoints>0</availableAttributePoints><availableSkillPoints>0</availableSkillPoints>` +
        `<equipment></equipment><skills></skills><abilities></abilities><position><x>5</x><y>6</y><z>7</z></position><rotation>20</rotation>` +
        `<perks><perk><perkname>${bck}</perkname></perk></perks><perkPoints>0</perkPoints><statusEffects></statusEffects></pc>`;
      const active = [ranger("R1", "M_01"), ranger("R2", "F_01"), ranger("R3", "M_02"), ranger("R4", "F_02"), ranger("R5", "M_03"), comp(6, "BCK_MarshalKwon")].join("");
      return `<save><version>0.91</version><currentScene>ar_a1001_RangerHQ</currentScene><saveTime>20241208T17:40:01+0</saveTime><difficulty>3</difficulty><money>500</money>` +
        `<pcs>${active}</pcs><rosterpcs>${ranger("Wolf", "F_04")}</rosterpcs><nonPartyCnpcs>${comp(7, "BCK_LuciaWesson")}</nonPartyCnpcs>` +
        `<hostInventory></hostInventory><globals>` +
          `<global><k>G_CompanionStatus_Kwon</k><v>1</v></global>` +
          `<global><k>G_CompanionStatus_Lucia</k><v>2</v></global>` +
          `<global><k>m2001_FirstDriverIntro_ConversationOver</k><v>1</v></global>` +
        `</globals></save>`;
    });
    await openFixture(page, xml);
    const trackerText = await page.textContent(".companions-card summary");
    check(trackerText.includes("3 of 8 met"), "shows 3 of 8 met");
    check(trackerText.includes("1 in squad"), "shows 1 in squad");
    check(trackerText.includes("1 at HQ"), "shows 1 at HQ");
    // Unmet companion (Cordite id 5) is greyed/locked and has no action button.
    check(await page.locator(".comp-card[data-companion='5'].locked").count() === 1, "unmet companion greyed out");
    check(await page.locator(".comp-card[data-companion='5'] button").count() === 0, "no add button on unmet companion");
    // Met-not-recruited companion (Jodie id 12) is also locked.
    check(await page.locator(".comp-card[data-companion='12'][data-state='met'].locked").count() === 1, "met unrecruited companion locked");
    // Add Lucia (at HQ) to active squad -> 7 members, caution banner appears.
    await page.click(".comp-card[data-companion='7'] button:has-text('+ Squad')");
    equal(await page.locator(".pc-list button").count(), 7, "7 active squad members");
    check(/7 members/.test(await page.textContent(".squad-wrap > .caution")), "over-cap caution shown");
    equal(await page.evaluate(() => Model.getGlobal(App.save.doc, "G_CompanionStatus_Lucia")), "1", "Lucia status set to 1");
    // Add reserve Ranger Wolf -> 8 members, then move Lucia back to HQ.
    await page.click(".reserve-row button:has-text('+ Squad')");
    equal(await page.locator(".pc-list button").count(), 8, "8 active squad members");
    await page.click(".comp-card[data-companion='7'] button:has-text('→ HQ')");
    equal(await page.locator(".pc-list button").count(), 7, "7 active squad members after moving Lucia to HQ");
    equal(await page.evaluate(() => Model.getGlobal(App.save.doc, "G_CompanionStatus_Lucia")), "2", "Lucia status set back to 2");
    const out = await download(page);
    check(out.xml.includes("<displayName>Wolf</displayName>"), "Wolf saved in XML");
  });

  test("toggles multiple backgrounds and quirks with descriptions and pictures", async page => {
    await openFixture(page);
    const perks = page.locator("section[data-section='Background, quirk & perks']");
    check((await perks.textContent()).includes("+10%"), "shows background bonus");
    // Filter quirks by description and click to enable two quirks.
    await perks.locator("[data-slot='QRK_'] .trait-filter").fill("cannot wear armor");
    await perks.locator("[data-slot='QRK_'] .trait-card[data-code='QRK_DeathWish']").click();
    await perks.locator("[data-slot='QRK_'] .trait-filter").fill("serial killer");
    await perks.locator("[data-slot='QRK_'] .trait-card[data-code='QRK_SerialKiller']").click();
    // Enable a second background alongside the existing one.
    await perks.locator("[data-slot='BCK_'] .trait-filter").fill("goat killer");
    await perks.locator("[data-slot='BCK_'] .trait-card[data-code='BCK_GoatKiller']").click();
    const out = await download(page);
    check(out.xml.includes("<perkname>QRK_DeathWish</perkname>"), "Death Wish saved");
    check(out.xml.includes("<perkname>QRK_SerialKiller</perkname>"), "Serial Killer saved");
    check(out.xml.includes("<perkname>BCK_GoatKiller</perkname>"), "second background saved");
  });

  test("revives a dead Major Tomcat and manages pets", async page => {
    await openFixture(page);
    await page.evaluate(() => {
      Model.setGlobal(App.save.doc, "G_FollowerStatus_MajorTom", "3");
      SimpleEditor.render();
    });
    await page.click(".subtabs button:has-text('Pets & followers')");
    check(await page.locator(".pet-card[data-pet='37'][data-state='dead']").count() >= 1, "Major Tomcat shown as dead");
    await page.locator(".pet-card[data-pet='37'][data-state='dead']").first().locator("button:has-text('Revive')").click();
    check(await page.locator(".pet-active-row[data-follower='37']").count() === 1, "Major Tomcat now active");
    const out = await download(page);
    check(out.xml.includes("<follower>37</follower>"), "Major Tomcat followerdata saved");
    check(out.xml.includes("<k>G_FollowerStatus_MajorTom</k><v>1</v>"), "Major Tomcat status set to 1");
    check(out.xml.includes("<name>EFF_AnimalCompanion_MajorTomcat</name>"), "Major Tomcat passive bonus added");
  });

  test("adds and removes followers from the numbered list", async page => {
    await openFixture(page);
    await page.click(".subtabs button:has-text('Pets & followers')");
    equal(await page.locator(".follower-num-row").count(), 54, "all follower numbers listed");
    await page.fill("[data-key='filter-followers']", "#44");
    equal(await page.locator(".follower-num-row:visible").count(), 1, "filter by number");
    const di = page.locator(".follower-num-row[data-follower-num='44']");
    await di.locator("button:has-text('Add')").click();
    equal(await di.getAttribute("data-state"), "active", "Di following");
    let out = await download(page);
    check(out.xml.includes("<follower>44</follower>"), "Di saved");
    await di.locator("button:has-text('Remove')").click();
    equal(await di.getAttribute("data-state"), "kennel", "Di dismissed");
    out = await download(page);
    check(!out.xml.includes("<follower>44</follower>"), "Di removed from save");
    check(out.xml.includes("<k>G_FollowerStatus_Di</k><v>2</v>"), "Di marked dismissed");
  });

  test("edits attributes and skills with segmented bars and clickable skill grid", async page => {
    await openFixture(page);
    // Click segment 8 on Strength bar.
    await page.click(".attr-row[data-attr='strength'] .wl-seg[aria-label='Strength 8']");
    equal(await page.inputValue(".attr-row[data-attr='strength'] input"), "8", "strength input synced");
    // Click an unlearned skill card (Mechanics, id 280) to learn it, then raise via bar to 5.
    await page.click("[data-slot='SKL_'] .trait-card[data-skill-id='280']");
    await page.click(".skill-row[data-skill-id='280'] .wl-seg[aria-label='Mechanics 5']");
    equal(await page.inputValue(".skill-row[data-skill-id='280'] input"), "5", "mechanics bar synced");
    // Click + Add from HQ modal when HQ is empty -> explains recruiting once in game.
    await page.click("[data-key='add-from-hq']");
    check((await page.textContent(".modal")).includes("No Rangers or companions are waiting at Ranger HQ"), "empty HQ hint shown");
    await page.click(".modal button:has-text('Close')");
    const out = await download(page);
    check(out.xml.includes("<strength>8</strength>"), "strength saved");
    check(out.xml.includes("<skillId>280</skillId><level>5</level>"), "mechanics saved at level 5");
  });

  test("deducts and refunds attribute and tiered skill points live", async page => {
    await openFixture(page);
    await page.fill("[data-focus=attrpoints] input", "3");
    await page.fill("[data-focus=skillpoints] input", "10");
    // Speed starts at 5 -> raise to 7 (costs 2) -> 1 attribute point left.
    await page.click(".attr-row[data-attr='speed'] .wl-seg[aria-label='Speed 7']");
    equal(await page.textContent("[data-points='attr']"), "1", "attribute badge decremented");
    equal(await page.inputValue("[data-focus=attrpoints] input"), "1", "Basics attribute points synced");
    // Sniper Rifles starts at 7 -> raise to 8 (costs 4) -> 6 skill points left; raise to 9 (costs 5) -> 1 left.
    await page.click(".skill-row[data-skill-id='80'] .wl-seg[aria-label='Sniper Rifles 8']");
    equal(await page.textContent("[data-points='skill']"), "6", "rank 8 cost 4 skill points");
    await page.click(".skill-row[data-skill-id='80'] .wl-seg[aria-label='Sniper Rifles 9']");
    equal(await page.textContent("[data-points='skill']"), "1", "rank 9 cost 5 skill points");
    // Lower back 9 -> 7 refunds 5 + 4 = 9 -> back to 10.
    await page.click(".skill-row[data-skill-id='80'] .wl-seg[aria-label='Sniper Rifles 7']");
    equal(await page.textContent("[data-points='skill']"), "10", "lowering refunded 9 skill points");
    equal(await page.inputValue("[data-focus=skillpoints] input"), "10", "Basics skill points synced");
  });

  test("gives perk points back when a perk or its skill goes, and links Intelligence to skill points", async page => {
    await openFixture(page);
    const perkPoints = () => page.inputValue("[data-focus=perkpoints] input");
    const skillPoints = () => page.inputValue("[data-focus=skillpoints] input");
    const mark = ".perk-node[data-code='PRK_SniperRifles_MarkTarget']";
    const caution = page.locator("section[data-section='Skills'] .caution");
    // Fixture Ranger 1: Sniper Rifles 7, Mark Target (needs 2), Healthy, 0 perk points.
    await page.click(mark);
    equal(await perkPoints(), "1", "removing a perk gives its point back");
    check(!(await page.evaluate(() => Model.hasAbility(Model.pcs(App.save.doc)[0], "ABL_MarkTarget"))), "its ability goes too");
    await page.click(mark);
    equal(await perkPoints(), "0", "adding it again spends the point");
    // A perk added with no points is free, so removing it gives nothing.
    await page.click(".perk-node[data-code='PRK_Generic_Hardened']");
    equal(await perkPoints(), "0", "free when there are no points");
    await page.click(".perk-node[data-code='PRK_Generic_Hardened']");
    equal(await perkPoints(), "0", "no point conjured");
    // Reward perks never cost or refund a point.
    await page.click(".perk-node[data-code='PRK_CyborgTech']");
    await page.click(".perk-node[data-code='PRK_CyborgTech']");
    equal(await perkPoints(), "0", "reward perk refunds nothing");
    // Lowering the skill below the perk's level offers the refund, raising it clears the offer.
    await page.click(".skill-row[data-skill-id='80'] .wl-seg[aria-label='Sniper Rifles 1']");
    check(/1 perk no longer has/.test(await caution.textContent()), "offers the refund");
    equal(await perkPoints(), "0", "nothing removed yet");
    await page.click(".skill-row[data-skill-id='80'] .wl-seg[aria-label='Sniper Rifles 2']");
    equal(await caution.count(), 0, "gone once the level is met");
    await page.click(".skill-row[data-skill-id='80'] .wl-seg[aria-label='Sniper Rifles 1']");
    await caution.locator("button").click();
    equal(await perkPoints(), "1", "refund given");
    check(!(await page.evaluate(() => Model.hasPerk(Model.pcs(App.save.doc)[0], "PRK_SniperRifles_MarkTarget"))), "perk removed");
    await page.click("#undoBtn");
    // Removing the whole skill does it in one step.
    await page.click(".skill-row[data-skill-id='80'] button[title='Remove Sniper Rifles']");
    equal(await perkPoints(), "1", "removing the skill refunds its perk");
    check(await page.evaluate(() => Model.hasPerk(Model.pcs(App.save.doc)[0], "PRK_Generic_Healthy")), "other perks stay");
    // Intelligence 7 -> 8 gives 1 skill point, 9 gives another; back to 7 takes both away.
    await page.fill("[data-focus=skillpoints] input", "5");
    const int = n => page.click(`.attr-row[data-attr='intelligence'] .wl-seg[aria-label='Intelligence ${n}']`);
    await int(8); equal(await skillPoints(), "6", "rank 8 gives a skill point");
    await int(9); equal(await skillPoints(), "7", "rank 9 gives another");
    await int(7); equal(await skillPoints(), "5", "lowering takes them back");
    await page.fill("[data-focus=skillpoints] input", "0");
    await int(5); equal(await skillPoints(), "0", "never below zero");
    await int(7); equal(await skillPoints(), "0", "no point conjured by going down and up");
  });

  test("groups perks into ordered horizontal skill lanes and highlights matching skills", async page => {
    await openFixture(page);
    // Fixture Ranger 1 has Sniper Rifles 7 (skillId 80) and Animal Whisperer 10 (skillId 210).
    const firstLaneSkill = await page.locator(".perk-lane").first().getAttribute("data-skill-id");
    equal(firstLaneSkill, "210", "highest character skill lane appears first");
    check(await page.locator(".perk-lane[data-skill-id='80'].has-skill").count() === 1, "Sniper Rifles lane has blue skill tint");
    // Sniper Rifles perks are ordered by required level: 2, 5, 7, 10.
    const sniperLevels = await page.locator(".perk-lane[data-skill-id='80'] .perk-node").evaluateAll(ns => ns.map(n => n.dataset.reqLevel));
    equal(sniperLevels.join(","), "2,5,7,10", "Sniper Rifles perks ordered by level");
    // Lv 7 is eligible at skill 7, Lv 10 is not eligible yet — still clickable to add!
    check(await page.locator(".perk-lane[data-skill-id='80'] .perk-node[data-req-level='7'].eligible").count() === 1, "Lv 7 eligible");
    check(await page.locator(".perk-lane[data-skill-id='80'] .perk-node[data-req-level='10'].eligible").count() === 0, "Lv 10 not eligible yet");
    await page.click(".perk-lane[data-skill-id='80'] .perk-node[data-req-level='10']");
    check(await page.locator(".perk-lane[data-skill-id='80'] .perk-node[data-req-level='10'].on").count() === 1, "unmet perk still toggleable");
    // Switching to Lucia (background Gunslinger / BCK_LuciaWesson) auto-scrolls Backgrounds box to show her active card.
    await page.click(".pc-list button:has-text('Lucia Wesson')");
    const bckScroll = await page.evaluate(() => {
      const box = document.querySelector("[data-slot='BCK_'] .trait-scroll");
      const on = box.querySelector(".trait-card.on");
      const br = box.getBoundingClientRect(), ir = on.getBoundingClientRect();
      return { scrollTop: box.scrollTop, visible: ir.top >= br.top - 2 && ir.bottom <= br.bottom + 2 };
    });
    check(bckScroll.scrollTop > 0 && bckScroll.visible, "auto-scrolled to Lucia's active background");
  });

  if (savePath) {
    test(`edits ${savePath} without touching anything else`, async page => {
      const bytes = fs.readFileSync(savePath);
      await open(page, bytes, "Real.xml");
      await page.fill("[data-focus=money] input", "4242");
      const out = await download(page);
      const diff = await page.evaluate(xml => {
        const a = new DOMParser().parseFromString(new TextDecoder().decode(App.save.originalXmlBytes), "application/xml");
        const b = new DOMParser().parseFromString(xml, "application/xml");
        return Model.diff(a, b).map(c => c.label);
      }, out.xml);
      equal(JSON.stringify(diff), JSON.stringify(["Money"]), "only money changed");
    });

    test(`round-trips ${savePath} without changes`, async page => {
      const bytes = fs.readFileSync(savePath);
      await open(page, bytes, "Real.xml");
      const original = await page.evaluate(() => new TextDecoder().decode(App.save.originalXmlBytes));
      const out = await download(page);
      check(out.xml === original, "downloaded XML differs from the original");
    });
  }

  return tests;
}
