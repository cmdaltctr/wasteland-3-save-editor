# Wasteland 3 Save Editor

A browser-based save editor for Wasteland 3. Everything runs locally in your browser and your save files are never uploaded.

> **Disclaimer:** This repository is a fork of [consolelogreece/wasteland-3-save-editor](https://github.com/consolelogreece/wasteland-3-save-editor) (original live site: https://consolelogreece.github.io/wasteland-3-save-editor/). Use at your own risk and always back up your save folder before editing.

## What's added in this fork

- **Party roster & Unique Companions tracker:** Move reserve Rangers (`<rosterpcs>`) and recruited story companions (`<nonPartyCnpcs>`) between the active squad and Ranger HQ, including squads above the normal 6-member cap (with in-game warnings). Includes an **+ Add from HQ** picker (with `.w3char.json` import in its footer) and portraits for story companions, starter duos, and custom Rangers. Unmet or unrecruited companions stay greyed out and locked so saves do not bug or crash.
- **Pets & followers tab:** Manage active animal companions and special followers, revive dead pets (such as Major Tomcat or Polly), reassign pet owners, or add any of the 17 animal companions and 15 special followers. A card lists every follower number the game defines (1 to 54), so any of them can be added or removed. Reviving or adding a pet restores `<followerdata>`, updates `G_FollowerStatus_*` (and clears death flags such as `o1001_Polly_Dead`), and applies the matching passive bonus (or its Spirit Animal upgrade).
- **Duplicate and delete gear:** Copy an equipped item or a modded inventory item, mods included, into the inventory, or delete an equipped item outright. Both can be undone.
- **Wasteland 3 style Attributes & Skills:** Clickable 10-segment bars (slanted steel blue for attributes, orange for skills) with official icons, descriptions, and synced number inputs. Raising or lowering stats deducts and refunds `availableAttributePoints` and `availableSkillPoints` live using Wasteland 3's tiered skill costs (ranks 1 to 3 = 1 pt, 4 to 5 = 2 pts, 6 to 7 = 3 pts, 8 = 4 pts, 9 = 5 pts, 10 = 6 pts; 28 total), with hover cost badges. Each Intelligence rank also gives 1 skill point, as in game since patch 1.3.0. Unlearned skills appear in a searchable clickable card grid.
- **Backgrounds, Quirks & Perks mini-cards:** Separate colour-coded mini-cards with wiki icons, full effect descriptions, and search filters. Click any card to toggle multiple Backgrounds, Quirks, or Perks on or off. Adding a perk spends an unspent perk point if there is one, and removing a perk (or the skill it needs) gives its point back. Perks are arranged in horizontal skill lanes ordered by required skill level, with blue highlighting for the character's learned skills and eligible perks. Switching characters automatically scrolls each inner box to that character's first enabled item.
- **Stuck perk point recovery:** The game keeps a perk, and the point spent on it, when its skill is lowered or removed in an editor. The Skills card now warns about perks whose skill level is no longer met, including ones already in the save when you open it, and can remove them and return their perk points in one click. Removing a whole skill does this automatically. Story and Ranger HQ reward perks are free, so they never cost or return a point.
- **Clear fog of war:** The World & story tab lists the Colorado world map and every area you've visited with how much is revealed. Reveal one map, all areas, or everything at once. Areas you haven't entered yet aren't in the save, so they can't be revealed until you visit them once.

## Running locally

Open `index.html` directly in a browser, or serve the folder locally:

```sh
python3 -m http.server 8000
```

## Rebuilding wiki data

Icons, portraits, and effect descriptions are pre-bundled from the Wasteland wiki and can be refreshed with:

```sh
npm run images
npm run portraits
npm run descriptions
```

## Tests

Open `tests/index.html` in a browser to run the unit suite directly, or run the full unit and Playwright end-to-end suite:

```sh
npm install
npx playwright install chromium
npm test
```

## Licence

Licensed under the MIT License; see [LICENSE](LICENSE). This project is a fork of [consolelogreece/wasteland-3-save-editor](https://github.com/consolelogreece/wasteland-3-save-editor); the original upstream MIT licence and other third-party notices are preserved in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
