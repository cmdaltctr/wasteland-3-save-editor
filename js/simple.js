// The form-based editor: overview, squad, inventory, Kodiak, collectibles, world.
"use strict";

const SimpleEditor = (() => {
  const INV_PER_PAGE = 50;
  const FLAGS_PER_PAGE = 50;
  const COLLECTION_PER_PAGE = 50;
  const VIEWS = [
    ["squad", "Squad"],
    ["pets", "Pets & followers"],
    ["inventory", "Inventory"],
    ["equipment", "Equipment"],
    ["kodiak", "Kodiak"],
    ["collectibles", "Collectibles"],
    ["world", "World & story"],
  ];

  let root, selectedPc = 0, selectedPool = "active", view = "squad";
  let invFilter = "", invCategory = "", invPage = 0, addQty = 1;
  let flagFilter = "", flagPage = 0;
  let petOwnerIdx = -1;
  let followerFilter = "";
  let skillFilter = "";
  const traitFilter = { BCK_: "", QRK_: "", PRK_: "" };
  let pendingFocus = null;
  let currentRenderedPc = null;
  let lastScrolledPc = null;
  const openDetails = new Set();
  const collectionState = {};
  let unpaidPoints = new WeakMap();

  const doc = () => App.save.doc;
  const save = () => doc().documentElement;
  const changed = key => App.changed("simple", key);

  function done(message) {
    changed();
    render();
    if (message) toast(message, { undo: true });
  }

  // Fields

  // Only whole numbers in [min, max] are written. Anything else is marked and
  // reverted on blur.
  function numberInput(value, onValue, opts = {}) {
    const min = opts.min ?? Model.INT_MIN, max = opts.max ?? Model.INT_MAX;
    let last = String(value);
    const input = el("input", { type: "number", value, min, max, step: 1, placeholder: opts.placeholder });
    const soft = opts.softMax === undefined ? null
      : el("span.warn", { hidden: !(+value > opts.softMax) }, "game max is " + opts.softMax);
    const error = el("span.warn", { hidden: true });

    const clearError = () => { input.classList.remove("invalid"); error.hidden = true; };
    input.addEventListener("input", () => {
      const v = input.value.trim();
      const n = Number(v);
      const whole = /^-?\d+$/.test(v);
      const ok = whole && n >= min && n <= max;
      input.classList.toggle("invalid", !ok && v !== "");
      error.hidden = ok || v === "";
      error.textContent = !whole ? "whole numbers only" : n < min ? "lowest is " + min : "highest is " + max;
      if (soft) soft.hidden = !(ok && n > opts.softMax);
      if (!ok) return;
      last = String(n);
      if (onValue(last) !== false) changed(input);
    });
    input.addEventListener("blur", () => {
      if (input.value.trim() !== last) { input.value = last; clearError(); }
    });
    input.showValue = v => {
      last = String(v);
      input.value = last;
      clearError();
      if (soft) soft.hidden = !(+v > opts.softMax);
    };
    return { input, notes: [soft, error].filter(Boolean) };
  }

  function field(label, { input, notes }, focus = "") {
    return el("label.field", { dataset: { focus } }, el("span.label", label), input, notes);
  }

  function numField(label, node, tag, opts = {}) {
    const write = v => {
      setText(node, tag, v);
      if (opts.after) opts.after(v);
    };
    return field(label, numberInput(text(node, tag), write, opts), opts.focus);
  }

  // Story flags can appear in more than one place at once (e.g. Fame), so
  // every box for the same flag is kept showing the same value.
  function globalInput(key, value) {
    const made = numberInput(value ?? "", v => {
      const result = Model.setGlobal(doc(), key, v);
      for (const other of document.querySelectorAll(`input[data-global="${CSS.escape(key)}"]`)) {
        if (other !== made.input) other.showValue(v);
      }
      return result;
    }, { placeholder: "not set" });
    made.input.dataset.global = key;
    return made;
  }

  function globalField(label, key) {
    return field(label, globalInput(key, Model.getGlobal(doc(), key)), key);
  }

  function scrapField() {
    const write = v => {
      Model.setScrap(doc(), +v);
      if (view === "inventory") requestAnimationFrame(render);
    };
    return field("Scrap", numberInput(String(Model.getScrap(doc())), write, { min: 0 }), "scrap");
  }
  function showScrapTotal() {
    const box = root.querySelector('[data-focus="scrap"] input');
    if (box && box !== document.activeElement) box.showValue(Model.getScrap(doc()));
  }

  // Layout

  // Re-renders and puts focus back, found by data-key or data-focus.
  function keepFocus(container, redraw) {
    const active = document.activeElement;
    let selector = null;
    if (active && container.contains(active)) {
      const holder = active.closest("[data-focus]");
      if (active.dataset.key) selector = `[data-key="${CSS.escape(active.dataset.key)}"]`;
      else if (holder && holder.dataset.focus) selector = `[data-focus="${CSS.escape(holder.dataset.focus)}"] input`;
    }
    redraw();
    const again = selector && container.querySelector(selector);
    if (again) again.focus({ preventScroll: true });
  }

  function card(title, ...kids) {
    return el("section.card", { dataset: { section: title } }, el("h3", title), ...kids);
  }

  function collapsible(id, title, ...kids) {
    const box = el("details.card", { open: openDetails.has(id) }, el("summary", el("h3", title)), ...kids);
    box.addEventListener("toggle", () => (box.open ? openDetails.add(id) : openDetails.delete(id)));
    return box;
  }

  function chips(codes, onRemove, empty = "None.") {
    if (!codes.length) return el("p.muted", empty);
    return el("div.chips", codes.map(code => el("span.chip", { title: code },
      el("a", { href: wikiUrl(displayName(code)), target: "_blank", rel: "noopener", title: code }, displayName(code)),
      onRemove && el("button", { type: "button", title: "Remove " + displayName(code), onclick: () => onRemove(code) }, "✕"))));
  }

  function smallButton(label, onclick) {
    return el("button.btn.small", { type: "button", onclick }, label);
  }

  function goSection(title, focus) {
    const section = root.querySelector(`[data-section="${CSS.escape(title)}"]`);
    const target = focus && section && section.querySelector(`[data-focus="${CSS.escape(focus)}"]`);
    showSection(section, target);
  }
  const toSection = (label, title, focus) => jumpLink(label, () => goSection(title, focus));
  const toView = (label, name) => jumpLink(label, () => {
    view = name;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // A warning that redraws in place, so typing in a box doesn't lose focus.
  function liveWarning(build) {
    const box = el("div.live-warning");
    const refresh = () => {
      const warning = build();
      box.replaceChildren(...(warning ? [warning] : []));
    };
    refresh();
    return { box, refresh };
  }

  function pagedList(container, items, page, perPage, setPage, renderRows, empty) {
    const nav = () => pager(items.length, page, perPage, setPage);
    const rows = items.length ? renderRows(pageItems(items, page, perPage)) : el("p.muted", empty);
    container.replaceChildren(...[nav(), rows, nav()].filter(Boolean));
  }

  // The character as they were when the save was opened, or null. Comparing
  // with this keeps the warnings right through undo and raw edits.
  function openedPc(pc) {
    const id = Model.pcIdentity(pc), opened = Changes.original();
    if (!id || !opened) return null;
    const all = [...Model.pcs(opened), ...Model.rosterPcs(opened), ...Model.nonPartyCnpcs(opened)];
    const matches = all.filter(p => Model.pcIdentity(p) === id);
    return matches.length === 1 ? matches[0] : null;
  }

  // Render

  function render(container) {
    root = container || root;
    if (!App.save) { root.replaceChildren(); return; }
    const s = save();
    const scene = text(s, "currentScene");

    const overview = el("section.card.overview",
      el("div.stat", el("span.label", "Location"), el("strong", { title: scene }, locationName(scene) || "?")),
      el("div.stat", el("span.label", "Saved"), el("strong", formatSaveTime(text(s, "saveTime")))),
      numField("Money ($)", s, "money", { min: 0, focus: "money" }),
      scrapField(),
      ...Model.PARTY_STATS.map(stat => globalField(stat.label, stat.key)));

    const nav = el("div.subtabs", { role: "tablist" }, VIEWS.map(([name, label]) => el("button", {
      type: "button", role: "tab", "aria-selected": String(view === name), class: view === name ? "active" : "",
      dataset: { key: "view-" + name }, onclick: () => { view = name; render(); },
    }, label)));

    const renderers = {
      squad: renderSquad, pets: renderPets, inventory: renderInventory, equipment: renderEquipmentTab, kodiak: renderKodiak,
      collectibles: renderCollectibles, world: renderWorld,
    };
    currentRenderedPc = null;
    const body = renderers[view]();

    const samePc = view === "squad" && currentRenderedPc && currentRenderedPc === lastScrolledPc;
    const savedScrolls = samePc ? captureTraitScrolls() : null;

    keepFocus(root, () => root.replaceChildren(overview, nav, body));

    if (view === "squad" && currentRenderedPc) {
      if (samePc) restoreTraitScrolls(savedScrolls);
      else {
        lastScrolledPc = currentRenderedPc;
        scrollToActiveTraits();
      }
    } else {
      lastScrolledPc = null;
    }

    if (pendingFocus) {
      const target = root.querySelector(`[data-focus="${CSS.escape(pendingFocus)}"]`);
      pendingFocus = null;
      if (target) requestAnimationFrame(() => flash(target));
    }
  }

  function captureTraitScrolls() {
    const map = new Map();
    if (!root) return map;
    for (const sec of root.querySelectorAll(".trait-section[data-slot]")) {
      const sc = sec.querySelector(".trait-scroll, .perk-lanes-scroll");
      if (sc) map.set("v:" + sec.dataset.slot, sc.scrollTop);
    }
    for (const lane of root.querySelectorAll(".perk-lane[data-lane]")) {
      const tr = lane.querySelector(".perk-track");
      if (tr) map.set("h:" + lane.dataset.lane, tr.scrollLeft);
    }
    return map;
  }

  function restoreTraitScrolls(map) {
    if (!root || !map) return;
    for (const sec of root.querySelectorAll(".trait-section[data-slot]")) {
      const sc = sec.querySelector(".trait-scroll, .perk-lanes-scroll");
      if (sc && map.has("v:" + sec.dataset.slot)) sc.scrollTop = map.get("v:" + sec.dataset.slot);
    }
    for (const lane of root.querySelectorAll(".perk-lane[data-lane]")) {
      const tr = lane.querySelector(".perk-track");
      if (tr && map.has("h:" + lane.dataset.lane)) tr.scrollLeft = map.get("h:" + lane.dataset.lane);
    }
  }

  // Scrolls inner trait containers to the first activated (.on) item without moving the page.
  function scrollToActiveTraits() {
    if (!root) return;
    for (const box of root.querySelectorAll(".trait-scroll")) {
      const firstOn = box.querySelector(".trait-card.on:not([hidden])");
      if (!firstOn) continue;
      const boxRect = box.getBoundingClientRect();
      const itemRect = firstOn.getBoundingClientRect();
      box.scrollTop = Math.max(0, box.scrollTop + itemRect.top - boxRect.top - 8);
    }
    const lanesBox = root.querySelector(".perk-lanes-scroll");
    if (lanesBox) {
      const firstPerk = lanesBox.querySelector(".perk-node.on:not([hidden])");
      const firstLane = firstPerk && firstPerk.closest(".perk-lane");
      if (firstLane) {
        const boxRect = lanesBox.getBoundingClientRect();
        const laneRect = firstLane.getBoundingClientRect();
        lanesBox.scrollTop = Math.max(0, lanesBox.scrollTop + laneRect.top - boxRect.top - 8);
      }
      for (const track of lanesBox.querySelectorAll(".perk-track")) {
        const firstOn = track.querySelector(".perk-node.on:not([hidden])");
        if (!firstOn) continue;
        const trackRect = track.getBoundingClientRect();
        const itemRect = firstOn.getBoundingClientRect();
        track.scrollLeft = Math.max(0, track.scrollLeft + itemRect.left - trackRect.left - 8);
      }
    }
  }

  function formatSaveTime(t) {
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2}):(\d{2})/.exec(t || "");
    return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : t || "?";
  }

  // Squad

  function selectPcNode(pc) {
    const loc = Model.pcLocation(pc);
    const lists = { active: Model.pcs(doc()), roster: Model.rosterPcs(doc()), cnpc: Model.nonPartyCnpcs(doc()) };
    const idx = (lists[loc] || []).indexOf(pc);
    if (idx < 0) return;
    selectedPool = loc;
    selectedPc = idx;
    render();
  }

  function movePcToSquad(pc) {
    const name = Model.pcName(pc);
    try {
      const { count } = Model.addToSquad(doc(), pc);
      selectedPool = "active";
      selectedPc = count - 1;
      done(`Added ${name} to active squad (${count} active)`);
    } catch (e) { banner(e.message); }
  }

  function movePcToReserve(pc) {
    const name = Model.pcName(pc);
    try {
      const { destination } = Model.moveToReserve(doc(), pc);
      const pool = destination === "nonPartyCnpcs" ? "cnpc" : "roster";
      const list = pool === "cnpc" ? Model.nonPartyCnpcs(doc()) : Model.rosterPcs(doc());
      selectedPool = pool;
      selectedPc = Math.max(0, list.indexOf(pc));
      done(`Moved ${name} to Ranger HQ`);
    } catch (e) { banner(e.message); }
  }

  function renderCompanionsCard(roster, activeCount, selected) {
    const id = "companions-tracker";
    const open = !openDetails.has(id + ":closed");
    const countText = `${roster.metCount} of ${roster.total} met · ${roster.activeCount} in squad · ${roster.hqCount} at HQ`;
    const stateLabel = e => {
      if (e.state === "active") return "In squad";
      if (e.state === "hq") return "At Ranger HQ";
      if (e.state === "left") return "Left party";
      if (e.state === "dead") return "Dead";
      if (e.state === "arrested") return "Arrested";
      if (e.state === "met") return "Met · recruit in game";
      return "Not met yet";
    };

    const cards = roster.entries.map(e => {
      const isSelected = e.pc && e.pc === selected;
      const locked = !e.canMove;
      const cls = "comp-card state-" + e.state + (isSelected ? " selected" : "") + (locked ? " locked" : "");
      const body = el("div.comp-info",
        el("strong", e.name),
        el("span.comp-status", stateLabel(e)),
        e.state === "unmet" ? el("span.comp-where", e.where) : null);

      let action = null;
      if (e.state === "active") {
        action = el("button.btn.small", {
          type: "button", disabled: activeCount <= 1,
          title: activeCount <= 1 ? "Keep at least one active member" : `Move ${e.name} to Ranger HQ`,
          onclick: ev => { ev.stopPropagation(); movePcToReserve(e.pc); },
        }, "→ HQ");
      } else if (e.state === "hq" || e.state === "left") {
        action = el("button.btn.small.primary", {
          type: "button",
          title: e.state === "left" ? `Re-add ${e.name} to active squad and clear leave flags` : `Add ${e.name} to active squad`,
          onclick: ev => { ev.stopPropagation(); movePcToSquad(e.pc); },
        }, e.state === "left" ? "Re-add" : "+ Squad");
      }

      const cardEl = el("div." + cls.replace(/ /g, "."), {
        dataset: { companion: e.id, state: e.state },
        tabIndex: e.pc ? 0 : undefined,
        role: e.pc ? "button" : undefined,
        title: locked ? `${e.name} isn't recruited in this save yet (${e.where})` : `Edit ${e.name}`,
        onclick: e.pc ? () => selectPcNode(e.pc) : undefined,
        onkeydown: e.pc ? ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectPcNode(e.pc); } } : undefined,
      },
      portraitEl(e.portrait, e.name, { size: "md", muted: locked }),
      body,
      action);
      return cardEl;
    });

    const box = el("details.card.companions-card", { open },
      el("summary", el("h3", "Unique companions"), el("span.count", " " + countText)),
      el("div.companion-grid", cards),
      el("p.hint", "Only companions already in your save (active or waiting at Ranger HQ) can be moved. Unmet or unrecruited companions stay greyed out so the save won't bug or crash."));
    box.addEventListener("toggle", () => (box.open ? openDetails.delete(id + ":closed") : openDetails.add(id + ":closed")));
    return box;
  }

  function squadState() {
    const d = doc();
    const active = Model.pcs(d);
    const roster = Model.rosterPcs(d);
    const cnpcs = Model.nonPartyCnpcs(d);
    const compRoster = Model.companionRoster(d);
    const pools = { active, roster, cnpc: cnpcs };

    if (!pools[selectedPool] || selectedPc >= pools[selectedPool].length) {
      if (active.length) { selectedPool = "active"; selectedPc = 0; }
      else if (roster.length) { selectedPool = "roster"; selectedPc = 0; }
      else if (cnpcs.length) { selectedPool = "cnpc"; selectedPc = 0; }
      else { selectedPool = "active"; selectedPc = 0; }
    }
    const current = (pools[selectedPool] || [])[selectedPc] || null;
    const compStateByPc = new Map(compRoster.entries.filter(e => e.pc).map(e => [e.pc, e.state]));
    const reserveItems = [
      ...roster.map((pc, i) => ({ pc, pool: "roster", i, kind: "Ranger" })),
      ...cnpcs.map((pc, i) => ({ pc, pool: "cnpc", i, kind: compStateByPc.get(pc) === "left" ? "Left party" : "Companion" }))
        .filter(item => !Model.isStaleCnpc(item.pc)),
    ];
    return { active, roster, cnpcs, compRoster, current, compStateByPc, reserveItems };
  }

  function renderSquadSide({ active, reserveItems, compRoster }, { rosterControls = true } = {}) {
    const list = el("div.pc-list", active.map((pc, i) => el("button", {
      type: "button", class: selectedPool === "active" && i === selectedPc ? "active" : "", dataset: { key: "pc-" + i },
      onclick: () => { selectedPool = "active"; selectedPc = i; render(); },
    },
    portraitEl(Model.pcPortrait(pc), Model.pcName(pc, i), { size: "sm" }),
    el("span.pc-meta",
      el("strong", Model.pcName(pc, i)),
      el("span.muted.pc-level", "Level " + text(pc, "level"))))));

    const reserveSection = el("div.reserve-section",
      el("div.side-head", el("span.label", `At Ranger HQ (${reserveItems.length})`)),
      reserveItems.length
        ? el("div.reserve-list", reserveItems.map(item => {
            const name = Model.pcName(item.pc, item.i);
            const isSel = selectedPool === item.pool && selectedPc === item.i;
            const left = item.kind === "Left party";
            return el("div.reserve-row" + (isSel ? ".active" : ""), { dataset: { key: `res-${item.pool}-${item.i}` } },
              el("button.reserve-pick", {
                type: "button",
                onclick: () => { selectedPool = item.pool; selectedPc = item.i; render(); },
              },
              portraitEl(Model.pcPortrait(item.pc), name, { size: "sm" }),
              el("span.pc-meta",
                el("strong", name),
                el("span.muted.pc-level", `Level ${text(item.pc, "level")} · ${item.kind}`))),
              rosterControls ? el("button.btn.small", {
                type: "button",
                title: left ? `Re-add ${name} to active squad` : `Add ${name} to active squad`,
                onclick: () => movePcToSquad(item.pc),
              }, left ? "Re-add" : "+ Squad") : null);
          }))
        : el("p.hint", "No Rangers or companions waiting at Ranger HQ."));

    return el("div.squad-side",
      el("div.side-head",
        el("span.label", `Active squad (${active.length} / ${Model.GAME_PARTY_CAP})`),
        active.length > Model.GAME_PARTY_CAP ? el("span.pill.warn", "Over cap") : null),
      list,
      rosterControls ? el("button.btn.small.import-new", {
        type: "button",
        dataset: { key: "add-from-hq" },
        onclick: () => openAddFromHqModal(reserveItems, compRoster),
      }, "+ Add from HQ") : null,
      reserveSection);
  }

  function renderSquad() {
    const state = squadState();
    const { active, compRoster, current, compStateByPc } = state;
    currentRenderedPc = current;

    const overCap = active.length > Model.GAME_PARTY_CAP
      ? caution(`Active squad has ${active.length} members (normal cap is ${Model.GAME_PARTY_CAP}).`,
        "Avoid opening Manage Squad in game (it forces you down to 6), and move extra members back to Ranger HQ before Steeltown DLC cutscenes if one stalls.")
      : null;

    const side = renderSquadSide(state, { rosterControls: true });

    return el("div.squad-wrap",
      overCap,
      renderCompanionsCard(compRoster, active.length, current),
      current
        ? el("div.squad", side, renderPc(current, selectedPc, selectedPool, active.length, compStateByPc.get(current)))
        : el("p.muted", "No squad members found in this save."));
  }

  function renderEquipmentTab() {
    const state = squadState();
    const { current, compStateByPc } = state;
    if (!current) return el("p.muted", "No squad members found in this save.");
    const name = Model.pcName(current, selectedPc);
    const portrait = Model.pcPortrait(current);
    const comp = Model.companionInfo(current);
    const inSquad = selectedPool === "active";
    const compState = compStateByPc.get(current);
    const statusText = inSquad ? "Active squad" : compState === "left" ? "Left party" : "At Ranger HQ";
    const statusCls = inSquad ? "pill ok" : compState === "left" ? "pill warn" : "pill";
    const head = el("div.pc-head",
      portraitEl(portrait, name, { size: "md" }),
      el("div.pc-title",
        el("div.pc-name-row",
          el("h2", name),
          el("span." + statusCls.replace(/ /g, "."), statusText)),
        el("span.muted", comp ? `Story companion · ${comp.where}` : `Level ${text(current, "level")} · Ranger`)));
    return el("div.squad",
      renderSquadSide(state, { rosterControls: false }),
      el("div.pc-detail", head, renderEquipment(current)));
  }

  function renderPc(pc, i, pool, activeCount, compState) {
    const name = Model.pcName(pc, i);
    const portrait = Model.pcPortrait(pc);
    const comp = Model.companionInfo(pc);
    const inSquad = pool === "active";
    const statusText = inSquad ? "Active squad" : compState === "left" ? "Left party" : "At Ranger HQ";
    const statusCls = inSquad ? "pill ok" : compState === "left" ? "pill warn" : "pill";

    const moveBtn = inSquad
      ? el("button.btn", {
          type: "button", disabled: activeCount <= 1,
          title: activeCount <= 1 ? "Keep at least one active squad member" : `Move ${name} to Ranger HQ`,
          onclick: () => movePcToReserve(pc),
        }, "Move to HQ")
      : el("button.btn.primary", {
          type: "button",
          onclick: () => movePcToSquad(pc),
        }, compState === "left" ? "Re-add to squad" : "Add to squad");

    const head = el("div.pc-head",
      portraitEl(portrait, name, { size: "lg" }),
      el("div.pc-title",
        el("div.pc-name-row",
          el("h2", name),
          el("span." + statusCls.replace(/ /g, "."), statusText),
          comp && portrait && portrait.url ? el("a.wiki", { href: portrait.url, target: "_blank", rel: "noopener" }, "Wiki ↗") : null),
        el("span.muted", comp ? `Story companion · ${comp.where}` : (text(pc, "portraitName") ? `Ranger · portrait ${text(pc, "portraitName")}` : "Ranger"))),
      el("div.pc-actions",
        moveBtn,
        el("button.btn", { type: "button", onclick: () => exportPc(pc) }, "Export character"),
        inSquad ? el("button.btn", { type: "button", onclick: () => importOver(pc, name) }, "Replace with imported…") : null));

    return el("div.pc-detail",
      head, renderBasics(pc), renderAttributes(pc, name), renderSkills(pc), renderPerks(pc),
      renderMutations(pc), renderAbilities(pc));
  }

  function renderBasics(pc) {
    const opened = openedPc(pc);
    const levelFrom = opened ? +text(opened, "level") : null;
    const warning = liveWarning(() => {
      const level = +text(pc, "level");
      if (levelFrom === null || !(level > levelFrom)) return null;
      const putBack = () => {
        setText(pc, "level", String(levelFrom));
        done(`Put Level back to ${levelFrom}.`);
      };
      return caution(`Level raised from ${levelFrom} to ${level}.`,
        "That doesn't give the attribute, skill and perk points levelling up would. Add them below, then spend them in game. ",
        smallButton("Put the old level back", putBack));
    });

    return card("Basics",
      warning.box,
      el("div.grid",
        numField("Level", pc, "level", { min: 1, after: level => {
          warning.refresh();
          const listed = root.querySelector(".squad-side .active .pc-level");
          if (listed) listed.textContent = listed.textContent.replace(/^Level \d+/, "Level " + level);
        } }),
        numField("XP", pc, "xp", { min: 0 }),
        numField("Hit points", pc, "hitpoints", { min: 1 }),
        numField("Unspent attribute points", pc, "availableAttributePoints", { min: 0, focus: "attrpoints", after: v => {
          const badge = root.querySelector('[data-points="attr"]');
          if (badge) badge.textContent = v;
        } }),
        numField("Unspent skill points", pc, "availableSkillPoints", { min: 0, focus: "skillpoints", after: v => {
          const badge = root.querySelector('[data-points="skill"]');
          if (badge) badge.textContent = v;
        } }),
        numField("Unspent perk points", pc, "perkPoints", { min: 0, focus: "perkpoints" })),
      el("p.hint", "Changing Level doesn't give any points. To change a build properly, give unspent points and spend them in game."));
  }

  // Syncs both the card header badge and the Basics input when points are spent or refunded.
  function syncPointsDisplay(kind, value) {
    const str = String(value);
    const badge = root && root.querySelector(`[data-points="${kind}"]`);
    if (badge) badge.textContent = str;
    const focusKey = { attr: "attrpoints", skill: "skillpoints", perk: "perkpoints" }[kind];
    const box = root && root.querySelector(`[data-focus="${focusKey}"] input`);
    if (box && box !== document.activeElement) box.showValue(str);
  }

  // Adds a perk, spending an unspent perk point if there is one.
  function buyPerk(pc, code) {
    const res = Model.addPerk(pc, code);
    const spent = res.added && Model.perkCostsPoint(code)
      ? Model.spendAvailablePoints(pc, "perkPoints", 1, { tracker: unpaidPoints, key: "perk:" + code }).spent : 0;
    return { ...res, spent };
  }

  // Removes a perk and gives its perk point back, unless it was added here for free.
  function refundPerk(pc, code) {
    const opened = openedPc(pc);
    const owned = !!opened && Model.hasPerk(opened, code);
    // Without an opened copy to compare with, the ability is taken to be the perk's.
    const res = Model.removePerk(pc, code, { withAbility: owned || !opened });
    const refunded = res.removed && Model.perkCostsPoint(code)
      ? Model.spendAvailablePoints(pc, "perkPoints", -1, {
        tracker: unpaidPoints, key: "perk:" + code, maxFree: owned ? 0 : 1,
      }).refunded : 0;
    return { ...res, refunded };
  }
  const refundPerks = (pc, codes) => codes.reduce((n, code) => n + refundPerk(pc, code).refunded, 0);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const perkDesc = code => (codeInfo(code) || {}).desc || "";

  function formatCostPill(pill, cost, remaining) {
    if (!cost) { pill.hidden = true; pill.textContent = ""; pill.className = "cost-pill"; return; }
    const abs = Math.abs(cost);
    const unit = abs === 1 ? "pt" : "pts";
    if (cost > 0) {
      const over = remaining > 0 && cost > remaining ? cost - remaining : 0;
      pill.textContent = over ? `-${abs} ${unit} (${over} over)` : `-${abs} ${unit}`;
      pill.className = "cost-pill " + (over ? "over" : "spend");
    } else {
      pill.textContent = `+${abs} ${unit}`;
      pill.className = "cost-pill refund";
    }
    pill.hidden = false;
  }

  // Clickable 10-segment Wasteland 3 style stat bar (slanted blue for attributes, orange for skills).
  function segmentBar(initial, kind, label, onPick, onHover) {
    let val = Math.max(0, Number(initial) || 0);
    const segs = [];
    const bar = el("div.wl-bar.wl-bar-" + kind, { role: "group", "aria-label": label });
    const paint = hover => {
      for (let i = 0; i < segs.length; i++) {
        const level = i + 1;
        segs[i].classList.toggle("filled", level <= val);
        segs[i].classList.toggle("seg-hover", hover > 0 && level <= hover);
        segs[i].setAttribute("aria-pressed", String(level <= val));
      }
      if (onHover) onHover(hover, val);
    };
    for (let level = 1; level <= 10; level++) {
      const seg = el("button.wl-seg", {
        type: "button",
        title: `Set ${label} to ${level}`,
        "aria-label": `${label} ${level}`,
        onmouseenter: () => paint(level),
        onclick: () => {
          val = level;
          paint(0);
          onPick(level);
        },
      });
      segs.push(seg);
      bar.append(seg);
    }
    bar.addEventListener("mouseleave", () => paint(0));
    paint(0);
    bar.setValue = n => { val = Math.max(0, Number(n) || 0); paint(0); };
    return bar;
  }

  function statIcon(info, fallbackText, cls = "stat-icon") {
    return info && info.img
      ? el("span." + cls, el("img", { src: info.img, alt: "", loading: "lazy", onerror() { this.remove(); } }))
      : el("span." + cls + ".empty", fallbackText);
  }

  function renderAttributes(pc, name) {
    const capitalise = s => s[0].toUpperCase() + s.slice(1);
    const opened = openedPc(pc);
    const applyAttr = (a, nextVal) => {
      const oldVal = parseInt(text(pc, a), 10) || 1;
      const did = setText(pc, a, String(nextVal));
      if (!did) return false;
      const cost = Model.attributePointCost(oldVal, nextVal);
      const maxFree = opened ? Model.attributePointCost(text(opened, a), oldVal) : undefined;
      const res = Model.spendAvailablePoints(pc, "availableAttributePoints", cost, {
        tracker: unpaidPoints, key: "attr:" + a, maxFree,
      });
      syncPointsDisplay("attr", res.remaining);
      if (a === "intelligence") {
        const gain = Model.intelligenceSkillPoints(oldVal, nextVal);
        const skillRes = Model.spendAvailablePoints(pc, "availableSkillPoints", -gain, {
          tracker: unpaidPoints, key: "int",
          maxFree: opened ? Model.intelligenceSkillPoints(oldVal, text(opened, a)) : undefined,
        });
        syncPointsDisplay("skill", skillRes.remaining);
      }
      return true;
    };
    const setAll = () => {
      let n = 0;
      for (const a of Model.ATTRIBUTES) if (applyAttr(a, 10)) n++;
      if (n) done(`Set all of ${name}'s attributes to 10`);
    };
    const pts = text(pc, "availableAttributePoints") || "0";

    const rows = Model.ATTRIBUTES.map(a => {
      const label = capitalise(a);
      const info = codeInfo("ATTR_" + a);
      const cur = text(pc, a);
      const costPill = el("span.cost-pill", { hidden: true });
      let bar;
      const made = numberInput(cur, v => {
        const did = applyAttr(a, v);
        bar.setValue(v);
        return did;
      }, { min: 1, softMax: 10 });
      made.input.setAttribute("aria-label", label);
      bar = segmentBar(cur, "attr", label, level => {
        if (applyAttr(a, level)) {
          made.input.showValue(String(level));
          changed(made.input);
        }
      }, (hover, currentVal) => {
        const rem = parseInt(text(pc, "availableAttributePoints"), 10) || 0;
        formatCostPill(costPill, hover ? Model.attributePointCost(currentVal, hover) : 0, rem);
      });
      return el("div.attr-row", { dataset: { attr: a } },
        statIcon(info, label.slice(0, 2).toUpperCase()),
        el("div.attr-label",
          el("div.stat-name-line", el("strong", label.toUpperCase()), costPill),
          info && info.desc ? el("span.stat-desc", info.desc) : null),
        bar,
        el("div.stat-num", made.input, ...made.notes));
    });

    const head = el("div.stat-card-head",
      el("h3", "Attributes"),
      el("button.points-badge", {
        type: "button",
        title: "Edit unspent attribute points in Basics",
        onclick: () => goSection("Basics", "attrpoints"),
      }, el("span.points-label", "Attribute points remaining:"), " ", el("strong.points-val", { dataset: { points: "attr" } }, pts)));

    return el("section.card.stat-card", { dataset: { section: "Attributes" } },
      head,
      el("p.hint", "Each Intelligence rank also gives 1 skill point, as in game. Lowering it takes that point back."),
      el("div.attr-bars", rows),
      el("div.row-actions", el("button.btn", { type: "button", dataset: { key: "set-all-10" }, onclick: setAll }, "Set all to 10")));
  }

  function openAddFromHqModal(reserveItems, compRoster) {
    const metLocked = compRoster.entries.filter(e => e.state === "met");
    const add = item => {
      dialog.close();
      movePcToSquad(item.pc);
    };

    const body = el("div",
      reserveItems.length
        ? el("div",
            el("p.hint", "Pick a Ranger or companion currently waiting at Ranger HQ to move them into your active squad."),
            el("div.rows", reserveItems.map(item => {
              const name = Model.pcName(item.pc, item.i);
              const left = item.kind === "Left party";
              return el("div.row",
                portraitEl(Model.pcPortrait(item.pc), name, { size: "md" }),
                el("span.grow",
                  el("strong", name),
                  el("span.muted", `Level ${text(item.pc, "level")} · ${item.kind}`)),
                el("button.btn.small.primary", { type: "button", onclick: () => add(item) }, left ? "Re-add to squad" : "+ Add to squad"));
            })))
        : el("div",
            el("p", "No Rangers or companions are waiting at Ranger HQ in this save."),
            el("p.hint", "Wasteland 3 only writes a character's data into the save once you recruit or create them in game at least once (via Sergei Greatski / Manage Squad or their join dialogue). Recruit an extra member in game first, save, and they will appear here ready to add.")),
      metLocked.length
        ? el("div.hq-met-section",
            el("span.label", "Met in story, not recruited yet"),
            el("p.hint", "You have met these companions, so the save has their story flags, but not their character data yet. Recruit them once in game first so the save won't bug or crash."),
            el("div.rows", metLocked.map(e => el("div.row",
              portraitEl(e.portrait, e.name, { size: "sm", muted: true }),
              el("span.grow", el("strong", e.name), el("span.muted", e.where)),
              el("span.pill", "Recruit in game")))))
        : null);

    const dialog = modal("Add squad member from Ranger HQ", body, [
      { label: "Import .w3char.json…", onClick: () => importNewMember() },
      { label: "Close", onClick: () => {} },
    ]);
  }

  function exportPc(pc) {
    const json = Model.exportCharacter(pc);
    const fileName = Model.pcName(pc).replace(/[^\w.-]+/g, "_") || "character";
    saveBlob(new Blob([json], { type: "application/json" }), fileName + ".w3char.json");
    toast("Exported " + Model.pcName(pc));
  }

  function importOver(pc, name) {
    const input = el("input", { type: "file", accept: ".json,application/json" });
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const json = await file.text();
      let check;
      try { check = Model.checkImport(doc(), json, pc); } catch (e) { banner(e.message); return; }

      const replace = () => {
        try {
          Model.importCharacter(doc(), json, pc);
          done(`Replaced ${name} with ${check.name}`);
        } catch (e) { banner(e.message); }
      };
      modal(`Replace ${name} with ${check.name}?`, el("div",
        el("p", `${check.name} takes ${name}'s place in the squad and on the map.`),
        check.warnings.map(w => el("p.notice.warn-box", w)),
        el("p.hint", "Export the current character first if you might want them back. You can also undo afterwards.")),
      [{ label: "Replace", primary: true, onClick: replace }, { label: "Cancel", onClick: () => {} }]);
    };
    input.click();
  }

  function importNewMember() {
    const input = el("input", { type: "file", accept: ".json,application/json" });
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return;
      const json = await file.text();
      let check;
      try { check = Model.checkImport(doc(), json, null); } catch (e) { banner(e.message); return; }

      const add = () => {
        try {
          const { count } = Model.importAsNewMember(doc(), json);
          selectedPool = "active";
          selectedPc = count - 1;
          done(`Added ${check.name} to active squad (${count} active)`);
        } catch (e) { banner(e.message); }
      };
      modal(`Add ${check.name} to squad?`, el("div",
        el("p", `${check.name} will be added to your active squad at your lead Ranger's position.`),
        check.warnings.map(w => el("p.notice.warn-box", w)),
        el("p.hint", "You can move them to Ranger HQ or undo afterwards.")),
      [{ label: "Add to squad", primary: true, onClick: add }, { label: "Cancel", onClick: () => {} }]);
    };
    input.click();
  }

  function renderSkills(pc) {
    const rows = children(child(pc, "skills"), "skill");
    const skillId = row => text(row, "skillId");
    const skillName = row => Model.SKILLS[skillId(row)] || "Unknown skill";
    const opened = openedPc(pc);
    const openedSkill = row => Model.findSkill(opened, skillId(row));
    const levelFrom = row => (openedSkill(row) ? +text(openedSkill(row), "level") : 0);
    const raised = () => (opened ? rows.filter(row => row.parentNode && +text(row, "level") > levelFrom(row)) : []);

    const adjustSkillPoints = (id, oldVal, nextVal, baseLevel) => {
      const cost = Model.skillPointCost(oldVal, nextVal);
      const maxFree = opened ? Model.skillPointCost(baseLevel, oldVal) : undefined;
      const res = Model.spendAvailablePoints(pc, "availableSkillPoints", cost, {
        tracker: unpaidPoints, key: "skill:" + id, maxFree,
      });
      syncPointsDisplay("skill", res.remaining);
      return res;
    };

    const putBack = () => {
      for (const row of raised()) {
        const id = skillId(row);
        const curLevel = parseInt(text(row, "level"), 10) || 0;
        const targetLevel = levelFrom(row);
        adjustSkillPoints(id, curLevel, targetLevel, targetLevel);
        if (openedSkill(row)) setText(row, "level", String(targetLevel));
        else row.remove();
      }
      done("Skill levels put back. Add skill points here and spend them in game.");
      goSection("Basics", "skillpoints");
    };
    const warning = liveWarning(() => {
      const list = raised();
      if (!list.length) return null;
      const lead = list.length === 1
        ? `${skillName(list[0])} raised from ${levelFrom(list[0])} to ${text(list[0], "level")}.`
        : `${list.length} skills raised: ${list.map(skillName).join(", ")}.`;
      return caution(lead, "That won't unlock the crafting recipes or perk slots that come with those levels. ",
        smallButton("Undo and give skill points instead", putBack));
    });

    // Perks from the opened save whose skill is now too low. Perks added here
    // are left to the warning in the perks card.
    const orphanWarning = liveWarning(() => {
      const orphans = Model.unmetPerks(pc, perkDesc).filter(code => !opened || Model.hasPerk(opened, code));
      if (!orphans.length) return null;
      const one = orphans.length === 1;
      const giveBack = () => {
        const points = refundPerks(pc, orphans);
        done(`Removed ${plural(orphans.length, "perk")} and gave back ${plural(points, "perk point")}`);
        goSection("Basics", "perkpoints");
      };
      return caution(`${plural(orphans.length, "perk")} no longer ${one ? "has" : "have"} the skill level ${one ? "it needs" : "they need"}: ${orphans.map(displayName).join(", ")}.`,
        `The game won't give ${one ? "its perk point" : "their perk points"} back by itself. `,
        smallButton(`Remove ${one ? "it" : "them"} and get ${plural(orphans.length, "perk point")} back`, giveBack));
    });

    const learnedRows = rows.map(row => {
      const id = skillId(row);
      const name = skillName(row);
      const info = codeInfo("SKL_" + id);
      const cur = text(row, "level");
      const costPill = el("span.cost-pill", { hidden: true });
      let bar;
      const applySkill = nextVal => {
        const oldVal = parseInt(text(row, "level"), 10) || 0;
        const did = setText(row, "level", String(nextVal));
        if (!did) return false;
        adjustSkillPoints(id, oldVal, nextVal, levelFrom(row));
        syncPerkLaneSkill(id, parseInt(nextVal, 10) || 0);
        warning.refresh();
        orphanWarning.refresh();
        return true;
      };
      const made = numberInput(cur, v => {
        const did = applySkill(v);
        bar.setValue(v);
        return did;
      }, { min: 0, softMax: 10 });
      made.input.setAttribute("aria-label", name + " level");
      bar = segmentBar(cur, "skill", name, level => {
        if (applySkill(level)) {
          made.input.showValue(String(level));
          changed(made.input);
        }
      }, (hover, currentVal) => {
        const rem = parseInt(text(pc, "availableSkillPoints"), 10) || 0;
        formatCostPill(costPill, hover ? Model.skillPointCost(currentVal, hover) : 0, rem);
      });
      const removeSkill = () => {
        const oldVal = parseInt(text(row, "level"), 10) || 0;
        const res = adjustSkillPoints(id, oldVal, 0, levelFrom(row));
        row.remove();
        const lost = Model.unmetPerks(pc, perkDesc).filter(code => Model.perkLaneInfo(code).skillId === id);
        const perkPts = refundPerks(pc, lost);
        const gains = [
          res.refunded ? `+${plural(res.refunded, "skill pt")}` : "",
          perkPts ? `+${plural(perkPts, "perk pt")}` : "",
        ].filter(Boolean).join(", ");
        done(`Removed ${name}${lost.length ? ` and ${plural(lost.length, "perk")}` : ""}${gains ? ` (${gains})` : ""}`);
      };
      return el("div.row.skill-row", { dataset: { skillId: id } },
        el("div.skill-top",
          statIcon(info, name.slice(0, 2).toUpperCase()),
          el("span.grow",
            el("div.stat-name-line", el("strong.skill-title", name.toUpperCase()), costPill),
            info && info.desc ? el("span.stat-desc", info.desc) : el("span.code", "skill id " + id)),
          el("div.stat-num", made.input, ...made.notes),
          el("button.icon", { type: "button", title: "Remove " + name, onclick: removeSkill }, "✕")),
        bar);
    });

    const have = new Set(rows.map(skillId));
    const missing = Object.entries(Model.SKILLS)
      .filter(([id]) => !have.has(id))
      .sort((a, b) => a[1].localeCompare(b[1]));

    let otherSection = null;
    if (missing.length) {
      const filterInput = el("input.trait-filter", {
        type: "search",
        value: skillFilter,
        placeholder: "Filter skills by name or effect…",
        dataset: { key: "filter-SKL_" },
      });
      const grid = el("div.trait-grid");
      const cards = missing.map(([id, name]) => {
        const info = codeInfo("SKL_" + id);
        const desc = info ? info.desc : (id === Model.COMBAT_SHOOTING ? "Hidden skill, normally learned from a skill book" : "");
        const btn = el("button.trait-card", {
          type: "button",
          dataset: { key: "add-skill-" + id, skillId: id },
          title: `Add ${name} at level 1 (costs 1 skill point)`,
          onclick: () => {
            Model.setSkill(pc, id, 1);
            const base = opened && Model.findSkill(opened, id) ? +text(Model.findSkill(opened, id), "level") : 0;
            const res = adjustSkillPoints(id, 0, 1, base);
            done(res.spent ? `Added ${name} (level 1, -1 skill pt)` : `Added ${name} (level 1)`);
          },
        },
        statIcon(info, name.slice(0, 2).toUpperCase(), "trait-icon"),
        el("span.trait-body",
          el("strong", name),
          desc ? el("span.trait-desc", desc) : null));
        btn._search = (name + " " + desc + " " + id).toLowerCase();
        return btn;
      });
      grid.append(...cards);

      const noMatch = el("p.muted.trait-empty", { hidden: true }, "No matching skills.");
      const applyFilter = () => {
        const q = filterInput.value.trim().toLowerCase();
        skillFilter = filterInput.value;
        let shown = 0;
        for (const btn of cards) {
          const hit = !q || btn._search.includes(q);
          btn.hidden = !hit;
          if (hit) shown++;
        }
        noMatch.hidden = shown > 0;
      };
      filterInput.addEventListener("input", applyFilter);
      applyFilter();

      otherSection = el("div.trait-section", { dataset: { slot: "SKL_" } },
        el("div.trait-head",
          el("div.trait-title", el("h4", "Other skills"), el("span.pill", `${missing.length} available`)),
          filterInput),
        el("p.hint", "Click any skill below to learn it at level 1."),
        el("div.trait-scroll", grid, noMatch));
    }

    const pts = text(pc, "availableSkillPoints") || "0";
    const head = el("div.stat-card-head",
      el("h3", "Skills"),
      el("button.points-badge", {
        type: "button",
        title: "Edit unspent skill points in Basics",
        onclick: () => goSection("Basics", "skillpoints"),
      }, el("span.points-label", "Skill points:"), " ", el("strong.points-val", { dataset: { points: "skill" } }, pts)));

    return el("section.card.stat-card", { dataset: { section: "Skills" } },
      head,
      el("p.hint", "Raising a skill here deducts skill points using game costs (ranks 1-3 = 1 pt, 4-5 = 2 pts, 6-7 = 3 pts, 8 = 4 pts, 9 = 5 pts, 10 = 6 pts) and lowering refunds them. Removing a skill also removes its perks and gives their perk points back. Raising a skill here doesn't unlock its recipes or perk slots; give skill points in ",
        toSection("Basics", "Basics", "skillpoints"), " and spend them in game for those."),
      warning.box,
      orphanWarning.box,
      el("div.learned-head", el("span.label", `Learned skills (${rows.length})`)),
      rows.length ? el("div.rows.skill-rows", learnedRows) : el("p.muted", "No skills yet. Click any skill below to learn it."),
      otherSection);
  }

  // Keeps perk lane blue highlighting synced in place when a skill bar is edited.
  function syncPerkLaneSkill(skillId, level) {
    const lane = root && root.querySelector(`.perk-lane[data-skill-id="${CSS.escape(String(skillId))}"]`);
    if (!lane) return;
    lane.classList.toggle("has-skill", level > 0);
    const pill = lane.querySelector(".lane-skill-pill");
    if (pill) {
      pill.textContent = level > 0 ? `Skill Lv ${level}` : "Not learned";
      pill.className = "pill lane-skill-pill" + (level > 0 ? " skill-match" : "");
    }
    for (const node of lane.querySelectorAll(".perk-node")) {
      const req = parseInt(node.dataset.reqLevel, 10) || 0;
      node.classList.toggle("eligible", level > 0 && level >= req);
    }
  }

  function renderPerks(pc) {
    const perkNames = node => children(child(node, "perks"), "perk").map(p => text(p, "perkname"));
    const perks = perkNames(pc);
    const perkSet = new Set(perks);
    const allCodes = metaData["Quirks Perks and Backgrounds"];

    const perkEntry = code => {
      const info = codeInfo(code);
      return { value: code, code, name: displayName(code), desc: info ? info.desc : "", img: info ? info.img : null, sub: "" };
    };

    const toggleTrait = (prefix, code) => {
      const on = perkSet.has(code);
      if (on) {
        const { ability, refunded } = refundPerk(pc, code);
        done(`Removed ${displayName(code)}${ability ? " and its ability" : ""}${refunded ? " (+1 perk pt)" : ""}`);
      } else {
        if (prefix === "QRK_" && perkSet.has("QRK_None")) Model.removePerk(pc, "QRK_None");
        const { added, ability, spent } = buyPerk(pc, code);
        if (!added) return;
        done(`Added ${displayName(code)}${ability ? ` and its ability ${displayName(ability)}` : ""}${spent ? " (-1 perk pt)" : ""}`);
      }
    };

    const activeTraitRows = (codes, prefix, emptyText) => {
      if (!codes.length) return el("p.muted.trait-empty", emptyText);
      return el("div.rows.perk-rows", codes.map(code => {
        const info = codeInfo(code);
        const name = displayName(code);
        return el("div.row",
          wikiThumb(name, info && info.img),
          el("span.grow",
            el("span", el("strong", name), " ", wikiLink(name)),
            info && info.desc ? el("span.desc", info.desc) : el("span.code", code)),
          el("button.icon", { type: "button", title: "Remove " + name, onclick: () => toggleTrait(prefix, code) }, "✕"));
      }));
    };

    const traitGridSection = (label, prefix, codes, activeCodes, placeholder, emptyText, extra = null) => {
      const entries = codes.map(perkEntry);
      const grid = el("div.trait-grid");
      const filterInput = el("input.trait-filter", {
        type: "search",
        value: traitFilter[prefix] || "",
        placeholder,
        dataset: { key: "filter-" + prefix },
      });

      const cards = entries.map(entry => {
        const on = perkSet.has(entry.code);
        const img = entry.img
          ? el("span.trait-icon", el("img", { src: entry.img, alt: "", loading: "lazy", onerror() { this.remove(); } }))
          : el("span.trait-icon.empty", entry.name.slice(0, 2).toUpperCase());
        const btn = el("button.trait-card" + (on ? ".on" : ""), {
          type: "button",
          "aria-pressed": String(on),
          dataset: { key: "trait-" + entry.code, code: entry.code },
          title: entry.code,
          onclick: () => toggleTrait(prefix, entry.code),
        },
        img,
        el("span.trait-body",
          el("strong", entry.name),
          entry.desc ? el("span.trait-desc", entry.desc) : el("span.code", entry.code)));
        btn._search = (entry.name + " " + entry.desc + " " + entry.code).toLowerCase();
        return btn;
      });
      grid.append(...cards);

      const noMatch = el("p.muted.trait-empty", { hidden: true }, "No matches.");
      const applyFilter = () => {
        const q = filterInput.value.trim().toLowerCase();
        traitFilter[prefix] = filterInput.value;
        let shown = 0;
        for (const btn of cards) {
          const hit = !q || btn._search.includes(q);
          btn.hidden = !hit;
          if (hit) shown++;
        }
        noMatch.hidden = shown > 0;
      };
      filterInput.addEventListener("input", applyFilter);
      applyFilter();

      return el("div.trait-section", { dataset: { slot: prefix } },
        el("div.trait-head",
          el("div.trait-title", el("h4", label), el("span.pill" + (activeCodes.length ? ".ok" : ""), `${activeCodes.length} enabled`)),
          filterInput),
        activeTraitRows(activeCodes, prefix, emptyText),
        extra,
        el("div.trait-scroll", grid, noMatch));
    };

    const activeBcks = perks.filter(p => p.startsWith("BCK_"));
    const bckCodes = [...new Set([
      ...allCodes.filter(c => c.startsWith("BCK_") && !Model.isDevCode(c)),
      ...activeBcks,
    ])].sort((a, b) => displayName(a).localeCompare(displayName(b)));

    const activeQrks = perks.filter(p => p.startsWith("QRK_") && p !== "QRK_None");
    const qrkCodes = [...new Set([
      ...allCodes.filter(c => c.startsWith("QRK_") && c !== "QRK_None" && !Model.isDevCode(c)),
      ...activeQrks,
    ])].sort((a, b) => displayName(a).localeCompare(displayName(b)));

    const normal = perks.filter(p => !/^(BCK|QRK)_/.test(p));
    const allPrkCodes = [...new Set([
      ...allCodes.filter(c => c.startsWith("PRK_") && !Model.isDevCode(c)),
      ...normal,
    ])];

    const skillLevels = new Map();
    for (const s of children(child(pc, "skills"), "skill")) {
      skillLevels.set(text(s, "skillId"), parseInt(text(s, "level"), 10) || 0);
    }

    const perkOptions = allCodes
      .filter(c => c.startsWith("PRK_") && !perkSet.has(c) && !Model.isDevCode(c))
      .sort((a, b) => displayName(a).localeCompare(displayName(b)))
      .map(perkEntry);
    const picker = codePicker({
      entries: perkOptions,
      placeholder: "Find a perk by name or effect, e.g. rally, crit, armor…",
      thumbs: true,
      addLabel: "Add perk",
      onPick: code => {
        const { added, ability, spent } = buyPerk(pc, code);
        if (!added) return;
        done(`Added ${displayName(code)}${ability ? ` and its ability ${displayName(ability)}` : ""}${spent ? " (-1 perk pt)" : ""}`);
      },
    });

    // Group perks into horizontal skill lanes ordered by required skill level.
    const laneMap = new Map();
    for (const code of allPrkCodes) {
      const entry = perkEntry(code);
      const lane = Model.perkLaneInfo(code, entry.desc);
      if (!laneMap.has(lane.laneKey)) {
        laneMap.set(lane.laneKey, {
          key: lane.laneKey,
          label: lane.laneLabel,
          skillId: lane.skillId,
          items: [],
        });
      }
      laneMap.get(lane.laneKey).items.push({ ...entry, ...lane });
    }
    const lanes = [...laneMap.values()];
    for (const lane of lanes) {
      lane.charLevel = lane.skillId ? (skillLevels.get(lane.skillId) || 0) : 0;
      lane.items.sort((a, b) => (a.reqLevel - b.reqLevel) || a.name.localeCompare(b.name));
    }
    const laneRank = l => {
      if (l.skillId && l.charLevel > 0) return 0;
      if (l.key === "general") return 1;
      if (l.skillId) return 2;
      return 3;
    };
    lanes.sort((a, b) => (laneRank(a) - laneRank(b)) || (b.charLevel - a.charLevel) || a.label.localeCompare(b.label));

    const perkFilterInput = el("input.trait-filter", {
      type: "search",
      value: traitFilter.PRK_ || "",
      placeholder: "Filter perks by skill, name or effect…",
      dataset: { key: "filter-PRK_" },
    });

    const laneRefs = [];
    const lanesBox = el("div.perk-lanes");
    for (const lane of lanes) {
      const hasSkill = lane.skillId ? lane.charLevel > 0 : lane.key === "general";
      const enabledInLane = lane.items.filter(it => perkSet.has(it.code)).length;
      const skillInfo = lane.skillId ? codeInfo("SKL_" + lane.skillId) : null;

      const track = el("div.perk-track");
      const nodeItems = [];
      lane.items.forEach((item, idx) => {
        const on = perkSet.has(item.code);
        const eligible = lane.skillId ? (lane.charLevel > 0 && lane.charLevel >= item.reqLevel) : lane.key === "general";
        const img = item.img
          ? el("span.trait-icon.perk-node-icon", el("img", { src: item.img, alt: "", loading: "lazy", onerror() { this.remove(); } }))
          : el("span.trait-icon.perk-node-icon.empty", item.name.slice(0, 2).toUpperCase());

        const cls = ["perk-node", "trait-card", on ? "on" : "", eligible ? "eligible" : ""].filter(Boolean).join(".");
        const btn = el("button." + cls, {
          type: "button",
          "aria-pressed": String(on),
          dataset: { key: "trait-" + item.code, code: item.code, reqLevel: String(item.reqLevel) },
          title: item.code,
          onclick: () => toggleTrait("PRK_", item.code),
        },
        el("div.perk-node-top",
          img,
          el("div.perk-node-head",
            el("strong", item.name),
            item.reqLevel > 0 ? el("span.req-badge", `Lv ${item.reqLevel}`) : null)),
        item.cleanDesc ? el("span.trait-desc", item.cleanDesc) : el("span.code", item.code));

        const searchStr = (lane.label + " " + item.name + " " + item.desc + " " + item.code).toLowerCase();
        const arrow = idx > 0 && lane.skillId ? el("span.perk-arrow", { "aria-hidden": "true" }, "→") : null;
        if (arrow) track.append(arrow);
        track.append(btn);
        nodeItems.push({ btn, arrow, searchStr });
      });

      const statusPill = lane.skillId
        ? el("span.pill.lane-skill-pill" + (lane.charLevel > 0 ? ".skill-match" : ""), lane.charLevel > 0 ? `Skill Lv ${lane.charLevel}` : "Not learned")
        : el("span.pill" + (lane.key === "general" ? ".skill-match" : ""), lane.key === "general" ? "Any build" : "Special");

      const laneEl = el("div.perk-lane" + (hasSkill ? ".has-skill" : ""), {
        dataset: { lane: lane.key, ...(lane.skillId ? { skillId: lane.skillId } : {}) },
      },
      el("div.perk-lane-head",
        skillInfo ? statIcon(skillInfo, lane.label.slice(0, 2).toUpperCase(), "lane-icon") : null,
        el("strong.lane-title", lane.label.toUpperCase()),
        statusPill,
        enabledInLane > 0 ? el("span.pill.ok", `${enabledInLane} enabled`) : null),
      track);

      lanesBox.append(laneEl);
      laneRefs.push({ laneEl, nodeItems });
    }

    const noPerkMatch = el("p.muted.trait-empty", { hidden: true }, "No matching perks.");
    const applyPerkFilter = () => {
      const q = perkFilterInput.value.trim().toLowerCase();
      traitFilter.PRK_ = perkFilterInput.value;
      let totalShown = 0;
      for (const { laneEl, nodeItems } of laneRefs) {
        let shownInLane = 0;
        for (const item of nodeItems) {
          const hit = !q || item.searchStr.includes(q);
          item.btn.hidden = !hit;
          if (item.arrow) item.arrow.hidden = !hit || shownInLane === 0;
          if (hit) shownInLane++;
        }
        laneEl.hidden = shownInLane === 0;
        totalShown += shownInLane;
      }
      noPerkMatch.hidden = totalShown > 0;
    };
    perkFilterInput.addEventListener("input", applyPerkFilter);
    applyPerkFilter();

    const perkSection = el("div.trait-section", { dataset: { slot: "PRK_" } },
      el("div.trait-head",
        el("div.trait-title", el("h4", "Perks"), el("span.pill" + (normal.length ? ".ok" : ""), `${normal.length} enabled`)),
        perkFilterInput),
      activeTraitRows(normal, "PRK_", "No perks yet."),
      picker,
      el("div.perk-legend",
        el("span.legend-item", el("span.swatch.blue"), "Matching character skill / level met"),
        el("span.legend-item", el("span.swatch.green"), "Enabled"),
        el("span.muted", "Any perk can still be clicked even without the skill.")),
      el("div.perk-lanes-scroll", lanesBox, noPerkMatch));

    const opened = openedPc(pc);
    const openedPerks = new Set(opened ? perkNames(opened) : []);
    const added = opened ? normal.filter(c => !openedPerks.has(c) && Model.perkCostsPoint(c)) : [];
    const one = added.length === 1;
    const swapForPoints = () => {
      for (const code of added) {
        Model.removePerk(pc, code);
        const free = unpaidPoints.get(pc);
        if (free) free.delete("perk:" + code);
      }
      setText(pc, "perkPoints", String(Math.min(Model.INT_MAX, +text(pc, "perkPoints") + added.length)));
      done(`Removed ${one ? displayName(added[0]) : added.length + " perks"} and gave ${added.length} perk point${one ? "" : "s"}`);
      goSection("Basics", "perkpoints");
    };
    const warning = added.length ? caution(
      one ? `${displayName(added[0])} was added here, not in game.` : `${added.length} perks were added here, not in game.`,
      "Skill levels aren't checked, and a perk is free if there was no unspent perk point. ",
      smallButton(one ? "Swap it for a perk point" : `Swap them for ${added.length} perk points`, swapForPoints)) : null;

    return card("Background, quirk & perks",
      el("p.hint", "Click any background, quirk or perk to turn it on or off. You can enable more than one background or quirk; the in-game sheet only shows one name, but all effects apply. Adding a perk skips its skill requirement and spends an unspent perk point, or is free if there are none. Removing one gives its point back. Story and Ranger HQ reward perks never cost a point. (To pick perks in game instead, give perk points in ",
        toSection("Basics", "Basics", "perkpoints"), ")."),
      warning,
      traitGridSection("Backgrounds", "BCK_", bckCodes, activeBcks, "Filter backgrounds by name or bonus…", "No background selected."),
      traitGridSection("Quirks", "QRK_", qrkCodes, activeQrks, "Filter quirks by name, bonus or drawback…", "No quirk selected."),
      perkSection);
  }

  function renderMutations(pc) {
    const effects = Model.statusEffects(pc).map(s => text(s, "name"));
    const mutationCodes = new Set(Model.MUTATIONS.map(m => m.code));
    const toggles = el("div.toggles", Model.MUTATIONS.map(m => {
      const on = effects.includes(m.code);
      const toggle = () => {
        if (on) Model.removeStatusEffect(pc, m.code);
        else Model.addStatusEffect(pc, m.code);
        done();
      };
      return el("button.toggle", {
        type: "button", class: (on ? "on " : "") + (m.good ? "good" : "bad"), "aria-pressed": String(on),
        dataset: { key: "mut-" + m.code }, onclick: toggle,
      }, el("strong", m.name), el("span", m.effect));
    }));

    const others = effects.filter(c => !mutationCodes.has(c));
    const picker = codePicker({
      entries: metaData["Status Effects"].filter(c => !effects.includes(c) && !Model.isDevCode(c)),
      placeholder: "Find another status effect, e.g. spirit animal…",
      thumbs: true,
      addLabel: "Add effect",
      onPick: code => { Model.addStatusEffect(pc, code); done("Added " + displayName(code)); },
    });

    return card("Mutations & status effects",
      el("p.hint", "Click to add or remove. Green are good, red are bad."),
      toggles,
      el("span.label", "Other status effects"),
      chips(others, code => { Model.removeStatusEffect(pc, code); done(); }),
      picker,
      el("p.hint", "Animal companion bonuses also live here. Manage or revive pets in ", toView("Pets & followers", "pets"), "."));
  }

  // Pets & followers

  function renderPets() {
    const d = doc();
    const activePcs = Model.pcs(d);
    const roster = Model.followerRoster(d);

    // Default to the first active Ranger with a display name (safest <pcName> match).
    if (petOwnerIdx < 0 || petOwnerIdx >= activePcs.length) {
      const rangerIdx = activePcs.findIndex(pc => text(pc, "displayName") !== "");
      petOwnerIdx = rangerIdx >= 0 ? rangerIdx : 0;
    }
    const chosenOwner = activePcs[petOwnerIdx] || null;

    const ownerSelect = el("select", {
      dataset: { key: "pet-owner" },
      onchange() { petOwnerIdx = +this.value; },
    }, activePcs.map((pc, i) => el("option", { value: String(i), selected: i === petOwnerIdx }, Model.pcName(pc, i))));

    const addPet = (entry, verb = "Added") => {
      if (!chosenOwner) return banner("You need at least one active squad member to assign a pet to.");
      try {
        const { ownerName } = Model.addOrReviveFollower(d, entry.id, chosenOwner);
        done(`${verb} ${entry.name} (following ${ownerName})`);
      } catch (e) { banner(e.message); }
    };
    const removePet = item => {
      Model.removeFollower(d, item.node);
      done(`Removed ${item.name}`);
    };

    const ownerBar = card("Assign pets to a squad member",
      activePcs.length
        ? el("div.pet-owner-bar",
            el("label.inline", el("span.label", "Owner for added or revived pets"), ownerSelect))
        : el("p.muted", "No active squad members in this save."),
      el("p.hint", "Adding or reviving a pet attaches it to the chosen squad member, clears dead status flags, and adds its passive bonus. If a revived pet doesn't appear on the current map straight away, travel to another area or reload and it will spawn beside its owner."));

    const activeCard = card(`Active pets & followers (${roster.activeCount})`,
      roster.active.length
        ? el("div.rows", roster.active.map((item, idx) => {
            const ownerIdx = item.ownerPc ? activePcs.indexOf(item.ownerPc) : -1;
            const reassign = activePcs.length > 1
              ? el("select", {
                  title: "Change owner",
                  dataset: { key: `pet-reassign-${item.id}-${idx}` },
                  onchange() {
                    const next = activePcs[+this.value];
                    if (next && Model.reassignFollower(d, item.node, next)) {
                      done(`Assigned ${item.name} to ${Model.pcName(next)}`);
                    }
                  },
                },
                ownerIdx < 0 ? el("option", { value: "", selected: true, disabled: true }, item.ownerName || "Unknown owner") : null,
                ...activePcs.map((pc, i) => el("option", { value: String(i), selected: i === ownerIdx }, Model.pcName(pc, i))))
              : null;
            return el("div.row.pet-active-row", { dataset: { follower: item.id } },
              portraitEl(item.portrait, item.name, { size: "md" }),
              el("span.grow",
                el("span.pet-title-row",
                  el("strong", item.name),
                  el("span.muted", "#" + item.id),
                  el("span.pill.ok", `Following ${item.ownerPc ? Model.pcName(item.ownerPc) : (item.ownerName || "unknown")}`)),
                item.bonus ? el("span.desc", item.bonus) : null),
              reassign,
              el("button.btn.small", { type: "button", onclick: () => removePet(item) }, "Remove"));
          }))
        : el("p.muted", "No pets or followers are currently following your squad."));

    const deadEntries = roster.entries.filter(e => e.state === "dead");
    const deadCard = deadEntries.length
      ? card(`Dead pets (${deadEntries.length})`,
          el("p.hint", "These pets are marked dead in your save. Click Revive & add to bring them back beside the selected squad member."),
          el("div.pet-grid", deadEntries.map(entry => el("div.pet-card.state-dead", { dataset: { pet: entry.id, state: "dead" } },
            portraitEl(entry.portrait, entry.name, { size: "md", muted: true }),
            el("div.pet-info",
              el("div.pet-title-row", el("strong", entry.name), el("span.pill.err", "Dead")),
              entry.bonus ? el("span.desc", entry.bonus) : null,
              entry.where ? el("span.comp-where", entry.where) : null),
            el("button.btn.small.primary", {
              type: "button", disabled: !chosenOwner,
              onclick: () => addPet(entry, "Revived"),
            }, "Revive & add")))))
      : null;

    const renderCatalogue = (title, items) => card(title,
      el("div.pet-grid", items.map(entry => {
        const isDead = entry.state === "dead";
        const isActive = entry.state === "active";
        const isKennel = entry.state === "kennel";
        const badge = isActive
          ? el("span.pill.ok", `Following ${entry.activeItems[0].ownerPc ? Model.pcName(entry.activeItems[0].ownerPc) : entry.activeItems[0].ownerName}`)
          : isDead ? el("span.pill.err", "Dead")
          : isKennel ? el("span.pill.warn", entry.kind === "pet" ? "At Kennel" : "Dismissed")
          : el("span.pill", entry.kind === "pet" ? "Not tamed" : "Not following");

        let btn;
        if (isActive) {
          btn = el("button.btn.small", { type: "button", onclick: () => removePet(entry.activeItems[0]) }, "Remove");
        } else if (isDead) {
          btn = el("button.btn.small.primary", { type: "button", disabled: !chosenOwner, onclick: () => addPet(entry, "Revived") }, "Revive & add");
        } else if (isKennel) {
          btn = el("button.btn.small.primary", { type: "button", disabled: !chosenOwner, onclick: () => addPet(entry, "Added") }, "+ Add");
        } else {
          btn = el("button.btn.small", { type: "button", disabled: !chosenOwner, onclick: () => addPet(entry, "Added") }, "+ Add");
        }

        return el("div.pet-card.state-" + entry.state, { dataset: { pet: entry.id, state: entry.state } },
          portraitEl(entry.portrait, entry.name, { size: "md", muted: isDead }),
          el("div.pet-info",
            el("div.pet-title-row", el("strong", entry.name), badge),
            entry.bonus ? el("span.desc", entry.bonus) : null,
            entry.where ? el("span.comp-where", entry.where) : null),
          btn);
      })));

    const numberedCard = () => {
      const rows = roster.numbered.map(entry => {
        const active = entry.activeItems[0];
        const row = el("div.row.follower-num-row", { dataset: { followerNum: entry.id, state: entry.state } },
          el("strong.follower-num", "#" + entry.id),
          portraitEl(entry.portrait, entry.name, { size: "md" }),
          el("span.grow",
            el("span.pet-title-row",
              el("strong", entry.name),
              active ? el("span.pill.ok", `Following ${active.ownerPc ? Model.pcName(active.ownerPc) : (active.ownerName || "unknown")}`)
                : entry.state === "dead" ? el("span.pill.err", "Dead")
                : entry.state === "kennel" ? el("span.pill.warn", entry.kind === "pet" ? "At Kennel" : "Dismissed") : null),
            el("span.code", entry.code)),
          active
            ? el("button.btn.small", { type: "button", onclick: () => removePet(active) }, "Remove")
            : el("button.btn.small", {
                type: "button", disabled: !chosenOwner,
                onclick: () => addPet(entry, entry.state === "dead" ? "Revived" : "Added"),
              }, entry.state === "dead" ? "Revive & add" : "+ Add"));
        return { row, hay: `#${entry.id} ${entry.name} ${entry.code}`.toLowerCase() };
      });
      const none = el("p.muted", "No followers match.");
      const filterInput = el("input.trait-filter", {
        type: "search", value: followerFilter, placeholder: "Filter by number or name…",
        "aria-label": "Filter followers by number or name", dataset: { key: "filter-followers" },
      });
      const applyFilter = () => {
        followerFilter = filterInput.value;
        const q = followerFilter.trim().toLowerCase();
        let shown = 0;
        for (const { row, hay } of rows) { row.hidden = !hay.includes(q); if (!row.hidden) shown++; }
        none.hidden = shown > 0;
      };
      filterInput.addEventListener("input", applyFilter);
      applyFilter();
      return card(`All followers by number (${rows.length})`,
        el("p.hint", "Every follower number the game defines. New ones follow the squad member chosen at the top of this page. Story characters and unusual variants may not appear or may affect quests, so keep a backup save."),
        filterInput,
        el("div.rows.follower-num-list", rows.map(r => r.row), none));
    };

    const animals = roster.entries.filter(e => e.kind === "pet");
    const specials = roster.entries.filter(e => e.kind === "follower");

    return el("div.pets-wrap",
      ownerBar,
      activeCard,
      deadCard,
      renderCatalogue(`Animal companions (${animals.length})`, animals),
      renderCatalogue(`Special followers (${specials.length})`, specials),
      numberedCard());
  }

  function renderAbilities(pc) {
    const list = Model.abilities(pc).map(a => a.textContent);
    const aimedShot = code => code.startsWith("ABL_PrecisionStrike_");
    const shown = list.filter(c => !aimedShot(c));
    const aimedShots = list.length - shown.length;
    return collapsible("abilities", `Abilities (${shown.length})`,
      el("p.hint", "Most abilities come from perks and gear.",
        aimedShots ? ` The ${aimedShots} aimed-shot targets (head, legs, CPU and so on) every character gets aren't listed.` : ""),
      chips(shown, code => { Model.removeAbility(pc, code); done(); }),
      codePicker({
        entries: metaData.Abilities.filter(c => !list.includes(c) && !Model.isDevCode(c)),
        placeholder: "Find an ability…",
        thumbs: true,
        addLabel: "Add ability",
        onPick: code => { Model.addAbility(pc, code); done(); },
      }));
  }

  // Mini-card for a mod fitted on `item`. Its ✕ asks first, then moves the mod to the inventory.
  function modMiniCard(item, modCode) {
    const name = displayName(modCode);
    const itemName = displayName(text(item, "templateName"));
    const info = Model.modInfo(modCode);
    const confirmRemove = () => modal("Remove mod?",
      el("p", "Take ", el("strong", name), " off ", el("strong", itemName), "? It goes back to the inventory."),
      [{ label: "Remove", primary: true, onClick: () => { Model.removeMod(item, modCode); done(`Removed ${name} to inventory`); } },
        { label: "Cancel", onClick: () => {} }]);
    return el("div.mod-mini-card", { title: modCode },
      wikiThumb(name),
      el("span.mod-mini-body",
        el("span.mod-mini-top",
          el("span.mod-tag", info ? `Mod · ${info.slot}` : "Mod"),
          el("strong", name)),
        el("span.code", modCode)),
      el("button.icon.mod-remove", { type: "button", title: `Remove ${name}`, "aria-label": `Remove ${name} from ${itemName}`, onclick: confirmRemove }, "✕"));
  }

  function itemLine(item) {
    const code = text(item, "templateName");
    return [
      wikiThumb(displayName(code)),
      el("span.grow",
        el("span", el("strong", displayName(code)), " ", wikiLink(displayName(code))),
        el("span.code", code)),
    ];
  }

  // Opens a dialog with a code picker; pick(value) returns true to close it.
  function pickerDialog(title, hint, pickerOpts, pick) {
    const dialog = modal(title, el("div",
      el("p.hint", hint),
      codePicker({ ...pickerOpts, onPick: value => { if (pick(value)) { dialog.close(); render(); } } })));
  }

  // "Mods…" button for weapons and armour; null for items that take no mods.
  // The dialog closes after each change so the Undo in the toast stays right.
  function modsButton(item) {
    const code = text(item, "templateName");
    const options = Model.modOptions(code);
    if (!options.length) return null;
    const open = () => {
      const remove = m => () => {
        Model.removeMod(item, m);
        dialog.close();
        done(`Removed ${displayName(m)} to inventory`);
      };
      const current = Model.itemMods(item).map(m => el("div.row",
        wikiThumb(displayName(m)),
        el("span.grow", el("strong", displayName(m)), el("span.code", m)),
        el("button.icon", { type: "button", title: "Remove", onclick: remove(m) }, "✕")));
      const ownedByCode = new Map();
      for (const invItem of children(child(save(), "hostInventory"), "item")) {
        const mc = text(invItem, "templateName");
        if (!Model.modFits(code, mc)) continue;
        const qty = parseInt(text(invItem, "quantity"), 10) || 1;
        const entry = ownedByCode.get(mc);
        if (entry) entry.qty += qty;
        else ownedByCode.set(mc, { item: invItem, qty });
      }
      const entries = [
        ...[...ownedByCode].map(([mc, { item: invItem, qty }]) => ({
          value: { item: invItem, code: mc }, code: mc, name: displayName(mc),
          sub: `In inventory (${qty})`, rank: 0,
        })),
        ...options.map(mc => ({ value: { code: mc }, code: mc, rank: 1 })),
      ];
      const picker = codePicker({
        entries, placeholder: "Search mods…", thumbs: true,
        onPick: pick => {
          let old;
          try {
            old = pick.item ? Model.addModFromInventory(item, pick.item) : Model.addMod(item, pick.code);
          } catch (e) { toast(e.message); return; }
          dialog.close();
          const name = displayName(pick.code);
          done(old ? `Replaced ${displayName(old)} with ${name} (${displayName(old)} moved to inventory)`
            : pick.item ? `Fitted ${name} from inventory` : `Added ${name}`);
        },
      });
      const dialog = modal("Mods: " + displayName(code), el("div",
        current.length ? el("div.rows", current) : el("p.muted", "No mods."),
        el("p.hint", "Your own mods are listed first. Anything else is created new. Removed or replaced mods go back to the inventory. Not every gun has every slot, so check it in game."),
        picker));
    };
    return el("button.btn", { type: "button", dataset: { key: "mods-" + text(item, "uid") }, onclick: open }, "Mods…");
  }

  // "⧉" for an owned item: the copy, mods included, goes to the inventory.
  function duplicateButton(item, title, copy) {
    const run = () => { copy(); done(`Copied ${displayName(text(item, "templateName"))} to inventory`); };
    return el("button.icon", { type: "button", title, "aria-label": title, dataset: { key: "dup-" + text(item, "uid") }, onclick: run }, "⧉");
  }
  const equippedDuplicateButton = item => duplicateButton(item, "Duplicate to inventory", () => Model.duplicateToInventory(doc(), item));

  // "✕" for an equipped item: deletes it and its mods; nothing goes to the inventory.
  function equippedDeleteButton(item) {
    const name = displayName(text(item, "templateName"));
    const run = () => { item.remove(); done("Deleted " + name); };
    return el("button.icon", { type: "button", title: "Delete", "aria-label": "Delete " + name, dataset: { key: "del-" + text(item, "uid") }, onclick: run }, "✕");
  }

  function renderEquipment(pc) {
    const gearRows = Model.GEAR_SLOTS.map(def => {
      const item = Model.equipped(pc, def.slot);
      const choose = () => {
        const inventory = children(child(save(), "hostInventory"), "item");
        const owned = inventory.filter(i => def.accepts.test(text(i, "templateName")));
        const entries = [
          ...owned.map(i => ({
            value: { item: i }, code: text(i, "templateName"), name: displayName(text(i, "templateName")),
            sub: `In inventory (${text(i, "quantity")})`, rank: 0,
          })),
          ...metaData.Items
            .filter(c => def.accepts.test(c) && !Model.isDevCode(c))
            .map(c => ({ value: { code: c }, code: c, rank: 1 })),
        ];
        pickerDialog("Equip: " + def.label,
          "Your own items are listed first. Anything else is created new. What's in the slot now goes to the inventory.",
          { entries, placeholder: "Search by name or code", thumbs: true },
          pick => {
            try {
              const equipped = pick.item ? Model.equip(pc, def.slot, pick.item) : Model.equipNew(pc, def.slot, pick.code);
              changed();
              toast("Equipped " + displayName(text(equipped, "templateName")), { undo: true });
              return true;
            } catch (e) { toast(e.message); return false; }
          });
      };
      const unequip = () => { Model.unequip(pc, def.slot); done("Moved to inventory"); };
      const mods = item ? Model.itemMods(item) : [];
      return el("div.row" + (mods.length ? ".has-mods" : ""),
        el("div.row-main",
          el("span.slot-label", def.label),
          ...(item ? itemLine(item) : [el("span.thumb-empty"), el("span.grow.muted", "Empty")]),
          el("div.row-btns",
            el("button.btn", { type: "button", dataset: { key: "equip-" + def.slot }, onclick: choose }, item ? "Change…" : "Equip…"),
            item ? modsButton(item) : null,
            item ? el("button.btn", { type: "button", dataset: { key: "unequip-" + def.slot }, onclick: unequip }, "Unequip") : null,
            item ? equippedDuplicateButton(item) : null,
            item ? equippedDeleteButton(item) : null)),
        mods.length ? el("div.mod-cards.mod-cards-indented", mods.map(m => modMiniCard(item, m))) : null);
    });

    const gearSlots = new Set(Model.GEAR_SLOTS.map(d => String(d.slot)));
    const cosmetics = children(child(pc, "equipment"), "item")
      .filter(i => !gearSlots.has(text(i, "slot")))
      .sort((a, b) => +text(a, "slot") - +text(b, "slot"));
    const cosmeticRows = cosmetics.map(item => {
      const slot = text(item, "slot");
      const options = Model.outfitOptions(pc, item);
      const swap = () => pickerDialog("Outfit: " + Model.slotLabel(slot),
        "Only pieces for the same body part and body type are listed.",
        { entries: options, placeholder: "Search outfits…" },
        code => {
          setText(item, "templateName", code);
          changed();
          toast("Changed to " + displayName(code), { undo: true });
          return true;
        });
      // Only quick slots hold inventory items; the rest is appearance.
      const owned = Model.QUICK_SLOTS.includes(+slot) && Model.isInventoryCode(text(item, "templateName"));
      return el("div.row",
        el("span.slot-label", Model.slotLabel(slot)),
        ...itemLine(item),
        owned ? equippedDuplicateButton(item) : null,
        owned ? equippedDeleteButton(item) : null,
        options ? el("button.btn", { type: "button", dataset: { key: "outfit-" + slot }, onclick: swap }, "Change…") : null);
    });

    return card("Equipment",
      el("div.rows", gearRows),
      collapsible("cosmetics", `Outfit, appearance & quick slots (${cosmetics.length})`,
        el("div.rows", cosmeticRows),
        el("p.hint", "Head, hair, face and quick slots can only be changed in game.")));
  }

  // Inventory

  let inventoryCodeList = null;
  // Collectibles and outfits are left out: the game doesn't keep them in the inventory.
  function inventoryCodes() {
    inventoryCodeList ??= metaData.Items.filter(c => Model.isInventoryCode(c) && !Model.isDevCode(c));
    return inventoryCodeList;
  }

  // One icon per compartment, keyed by category ("" is everything).
  const INV_TAB_ICONS = {
    "": '<path fill-rule="evenodd" d="M9 3h6v2.2A6 6 0 0 1 19 11v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-8a6 6 0 0 1 4-5.8V3zm2 1.5V5h2v-.5h-2zM8 14v4h8v-4H8z"/>',
    Weapons: '<path d="M3 7h17l1 1v3h-7.5l-1 2H10l-1.2 6H4.5l2-8H3V7z"/>',
    Armor: '<path d="M8 3l4 2.5L16 3l4 2.5-1.5 4V20a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V9.5L4 5.5 8 3z"/>',
    Ammo: '<path d="M12 2c2.2 1.8 3.5 4.5 3.5 7.5V16h-7V9.5C8.5 6.5 9.8 3.8 12 2zM8 17.5h8V22H8v-4.5z"/>',
    Consumables: '<path fill-rule="evenodd" d="M6 4h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v4.5a6 6 0 0 0 12 0V6H6zm6 5a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z"/>',
    Mods: '<circle cx="12" cy="12" r="5.5" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="3.534"/>',
    Junk: '<path d="M9 3h6l-1.5 3.5h-3L9 3zm1.2 5h3.6c3.2 2.5 5.2 5.5 5.2 8.5 0 3-2.5 4.5-7 4.5s-7-1.5-7-4.5c0-3 2-6 5.2-8.5z"/>',
    Misc: '<path d="M21 7.5A4.5 4.5 0 1 1 16.5 3v3.2l2 1.3H21z"/><path d="M14 10l-8.5 8.5" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/>',
  };

  function renderInventory() {
    const items = children(child(save(), "hostInventory"), "item");

    const qty = el("input.qty", { type: "number", value: addQty, min: 1, step: 1, "aria-label": "Quantity to add" });
    qty.oninput = () => (addQty = +Model.clampInt(qty.value || 1, 1));
    const presets = [1, 10, 100].map(n => smallButton("×" + n, () => { addQty = n; qty.value = n; }));
    const picker = codePicker({
      entries: inventoryCodes(), placeholder: "Find an item, e.g. medic pack, sniper rifle…",
      thumbs: true, addLabel: "Add to inventory", onPick: code => addItem(code),
    });
    picker.id = "inventory-picker";

    const counts = { "": items.length };
    for (const i of items) {
      const c = Model.itemCategory(text(i, "templateName"));
      counts[c] = (counts[c] || 0) + 1;
    }
    const tabs = el("div.inv-tabs", { role: "tablist", "aria-label": "Compartment" },
      ["", ...Model.ITEM_CATEGORIES.map(c => c[0]), "Misc"].map(c => {
        const icon = el("span.inv-tab-icon", { "aria-hidden": "true" });
        icon.innerHTML = `<svg viewBox="0 0 24 24">${INV_TAB_ICONS[c]}</svg>`;
        return el("button", {
          type: "button", role: "tab", dataset: { category: c }, class: counts[c] ? "" : "empty",
          onclick: () => { invCategory = c; invPage = 0; draw(); },
        }, icon, el("span", c || "All"), el("span.count", counts[c] || 0));
      }));
    const filter = el("input", { type: "search", placeholder: `Filter ${items.length} items…`, value: invFilter });
    const listWrap = el("div");

    const draw = () => {
      for (const tab of tabs.children) {
        const on = tab.dataset.category === invCategory;
        tab.classList.toggle("active", on);
        tab.setAttribute("aria-selected", on);
      }
      const f = invFilter.toLowerCase();
      const shown = items.filter(i => {
        const code = text(i, "templateName");
        if (invCategory && Model.itemCategory(code) !== invCategory) return false;
        return !f || code.toLowerCase().includes(f) || displayName(code).toLowerCase().includes(f);
      });
      invPage = Math.min(invPage, lastPage(shown.length, INV_PER_PAGE));
      const setPage = n => { invPage = n; draw(); listWrap.scrollIntoView({ block: "start" }); };
      pagedList(listWrap, shown, invPage, INV_PER_PAGE, setPage, itemRows, "No matching items.");
    };
    filter.oninput = () => { invFilter = filter.value; invPage = 0; draw(); };
    draw();

    return el("div",
      card("Add items",
        el("div.add-row", el("label.qty-wrap", el("span.label", "Qty"), qty), ...presets),
        picker,
        el("p.hint", "Outfits, tapes, dolls, Kodiak parts and recipes are under ", toView("Collectibles", "collectibles"), ".")),
      moddedItemsCard(items),
      card("Items", tabs, el("div.filters", filter), listWrap));
  }

  function addItem(code, qty = addQty) {
    if (!Model.isInventoryCode(code)) { showCollectible(code); return; }
    const added = Model.isStackable(code) ? qty : Math.min(qty, Model.MAX_COPIES);
    Model.addInventoryItem(doc(), code, qty);
    App.changed("inventory");
    const unknown = metaData.Items.includes(code) ? "" : " (not a known code, so check it's right)";
    const capped = added < qty ? ` (${Model.MAX_COPIES} at most at a time, as it doesn't stack)` : "";
    toast(`Added ${added} × ${displayName(code)}${capped}${unknown}`, { undo: true });
  }

  function itemRows(items) {
    return el("div.rows", items.map(item => {
      const code = text(item, "templateName");
      const notInInventory = !Model.isInventoryCode(code) && el("span.warn-chip", {
        title: "This is a collectible or outfit, which the game doesn't keep in the inventory. Delete it and tick it under Collectibles instead.",
      }, "Not shown in game");
      const duplicate = () => { Model.duplicateItem(item); done(); };
      const remove = () => { item.remove(); done("Deleted " + displayName(code)); };
      const qty = text(item, "quantity");
      const split = () => {
        const made = Model.splitStack(item);
        const left = parseInt(text(item, "quantity"), 10) - 1;
        done(`Split into ${made} separate items` + (left > 0 ? `. ${left} more still to split` : ""));
      };
      const afterQty = code === "ITM_Scrap" ? showScrapTotal : undefined;
      const quantity = Model.isStackable(code) ? numField("Qty", item, "quantity", { min: 1, after: afterQty })
        : qty === "1" ? el("span.field.muted", { title: "Doesn't stack. Each one is a separate item." }, "×1")
        : el("button.btn.small", { type: "button", title: "This doesn't stack in game, so only one would show.", onclick: split }, `Split ×${qty} into separate items`);
      const mods = Model.itemMods(item);
      return el("div.row" + (mods.length ? ".has-mods" : ""),
        el("div.row-main",
          ...itemLine(item),
          notInInventory,
          quantity,
          modsButton(item),
          el("button.icon", { type: "button", title: "Duplicate", onclick: duplicate }, "⧉"),
          el("button.icon", { type: "button", title: "Delete", onclick: remove }, "✕")),
        mods.length ? el("div.mod-cards", mods.map(m => modMiniCard(item, m))) : null);
    }));
  }

  // Weapons and armour in the shared inventory (not equipped) that have mods fitted.
  function moddedItemsCard(items) {
    const modded = items.filter(i => Model.itemMods(i).length);
    const rows = modded.map(item => el("div.row.has-mods",
      el("div.row-main", ...itemLine(item), modsButton(item),
        duplicateButton(item, "Duplicate", () => Model.duplicateItem(item))),
      el("div.mod-cards", Model.itemMods(item).map(m => modMiniCard(item, m)))));
    return card(`Modded items (${modded.length})`,
      el("p.hint", "Weapons and armour in the inventory that have mods. Equipped gear is on each character's Equipment tab."),
      rows.length ? el("div.rows", rows) : el("p.muted", "No unequipped items have mods."));
  }

  // Kodiak

  function renderKodiak() {
    const cars = Model.cars(doc());
    if (!cars.length) return el("p.muted", "No vehicles in this save.");
    return el("div", cars.map((car, i) => {
      const parts = children(child(car, "equipment"), "item").sort((a, b) => +text(a, "slot") - +text(b, "slot"));
      const partRows = parts.map(part => {
        const slot = text(part, "slot");
        const def = Model.vehicleSlot(slot);
        const swap = () => pickerDialog("Kodiak: " + def.label, "Pick a replacement part.",
          { entries: metaData.Items.filter(c => def.accepts.test(c) && !Model.isDevCode(c)), placeholder: "Search parts…", thumbs: true },
          code => {
            try { Model.setVehiclePart(part, code); } catch (e) { toast(e.message); return false; }
            changed();
            toast("Fitted " + displayName(code), { undo: true });
            return true;
          });
        return el("div.row",
          el("span.slot-label", def.label),
          ...itemLine(part),
          el("button.btn", { type: "button", dataset: { key: `kodiak-${i}-${slot}` }, onclick: swap }, "Change…"));
      });
      return card(Model.carName(car, i),
        el("div.grid", numField("Hit points", car, "hp", { min: 1 }), numField("Paint colour", car, "tintColor", { min: 0 })),
        el("div.rows", partRows),
        i === 0 ? el("p.hint", "The save's list of unlocked Kodiak parts is under ", toView("Collectibles", "collectibles"), ".") : null);
    }));
  }

  // Collectibles: a checklist per collection. Ticking adds, unticking removes.

  const stateFor = key => (collectionState[key] ??= { filter: "", show: "all", page: 0, open: new Set() });

  function renderCollectibles() {
    return el("div",
      el("p.hint", "Outfits are worn from the barracks at Ranger HQ."),
      Model.COLLECTIONS.map(def => (def.key === "appearances" ? outfitChecklist(def) : checklist(def))));
  }

  function collectionCard(def, count, body) {
    const id = "col-" + def.key;
    const onToggle = e => (e.target.open ? openDetails.add(id) : openDetails.delete(id));
    return el("details.card", { open: openDetails.has(id), dataset: { focus: id }, ontoggle: onToggle },
      el("summary", el("h3", def.label), count), body);
  }

  function filterBar(state, placeholder, redraw, extra) {
    const search = el("input", { type: "search", placeholder, value: state.filter });
    search.oninput = () => { state.filter = search.value; state.page = 0; redraw(); };
    const showOptions = [["all", "All"], ["have", "Ticked"], ["missing", "Not ticked"]];
    const show = el("select", { "aria-label": "Show" },
      showOptions.map(([value, label]) => el("option", { value, selected: state.show === value }, label)));
    show.onchange = () => { state.show = show.value; state.page = 0; redraw(); };
    return el("div.filters", search, show, extra);
  }

  const matchesWords = (filter, haystack) => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    return words.every(w => haystack.toLowerCase().includes(w));
  };

  function checkbox(checked, key, onChange) {
    const box = el("input", { type: "checkbox", checked, dataset: { key } });
    box.onchange = () => onChange(box.checked, box);
    return box;
  }

  function checklist(def) {
    const state = stateFor(def.key);
    const all = [...new Set([...def.all(), ...Model.getCollection(doc(), def)])];
    const count = el("span.count");
    const listWrap = el("div");
    const tickAll = def.noAddAll ? null : el("button.btn", { type: "button" });
    const tickShown = el("button.btn", { type: "button", hidden: true });
    let shown = [];

    const toggle = (code, on, box) => {
      if (on) Model.addToCollection(doc(), def, code);
      else Model.removeFromCollection(doc(), def, code);
      changed(box);
      redraw();
    };
    const rows = codes => {
      const have = new Set(Model.getCollection(doc(), def));
      return el("div.rows", codes.map(code => el("label.row.check-row", { dataset: { code } },
        checkbox(have.has(code), "col-" + code, (on, box) => toggle(code, on, box)),
        wikiThumb(displayName(code)),
        el("span.grow", el("strong", displayName(code)), el("span.code", code)))));
    };

    function redraw() {
      const have = new Set(Model.getCollection(doc(), def));
      count.textContent = ` ${have.size} of ${all.length}`;
      if (tickAll) {
        tickAll.textContent = `Tick all ${all.length}`;
        tickAll.disabled = have.size === all.length;
      }
      shown = all.filter(code => {
        if (state.show === "have" && !have.has(code)) return false;
        if (state.show === "missing" && have.has(code)) return false;
        return matchesWords(state.filter, displayName(code) + " " + code);
      });
      const untickedShown = shown.filter(c => !have.has(c)).length;
      tickShown.hidden = !state.filter.trim() || !untickedShown;
      tickShown.textContent = `Tick the ${untickedShown} shown`;
      state.page = Math.min(state.page, lastPage(shown.length, COLLECTION_PER_PAGE));
      const setPage = n => { state.page = n; redraw(); };
      keepFocus(listWrap, () => pagedList(listWrap, shown, state.page, COLLECTION_PER_PAGE, setPage, rows, "Nothing matches."));
    }

    const tick = codes => {
      const n = Model.addToCollection(doc(), def, codes);
      changed();
      redraw();
      toast(`Ticked ${n} ${def.label.toLowerCase()}`, { undo: true });
    };
    if (tickAll) tickAll.onclick = () => tick(all);
    tickShown.onclick = () => tick(shown);
    redraw();

    return collectionCard(def, count, el("div",
      def.note ? el("p.hint", def.note) : null,
      filterBar(state, `Filter ${def.label.toLowerCase()}…`, redraw, [tickShown, tickAll].filter(Boolean)),
      listWrap));
  }

  function outfitChecklist(def) {
    const state = stateFor(def.key);
    const sets = Model.outfitSets(doc());
    const count = el("span.count");
    const listWrap = el("div");

    const setPieces = (pieces, on, box) => {
      if (on) Model.addToCollection(doc(), def, pieces);
      else for (const piece of pieces) Model.removeFromCollection(doc(), def, piece);
      changed(box);
      redraw();
    };
    const setRow = (set, have) => {
      const owned = set.pieces.filter(p => have.has(p)).length;
      const box = checkbox(owned === set.pieces.length, "set-" + set.key, (on, b) => setPieces(set.pieces, on, b));
      box.indeterminate = owned > 0 && owned < set.pieces.length;
      const isOpen = state.open.has(set.key);
      const toggleOpen = () => {
        if (isOpen) state.open.delete(set.key);
        else state.open.add(set.key);
        redraw();
      };
      const pieces = isOpen && el("div.pieces", set.pieces.map(code => el("label.check-row.piece",
        checkbox(have.has(code), "piece-" + code, (on, b) => setPieces([code], on, b)),
        el("span", prettyCode(code)),
        el("span.code", code))));
      const plural = set.pieces.length === 1 ? "" : "s";
      return el("div.outfit-set", { dataset: { set: set.key } },
        el("div.row",
          el("label.check-row.grow", box, el("strong", set.name), el("span.muted", ` ${owned} of ${set.pieces.length} piece${plural}`)),
          el("button.btn.small", { type: "button", "aria-expanded": String(isOpen), dataset: { key: "open-" + set.key }, onclick: toggleOpen },
            isOpen ? "Hide pieces" : "Pieces")),
        pieces || null);
    };

    function redraw() {
      const have = new Set(Model.getCollection(doc(), def));
      const ownedSets = sets.filter(set => set.pieces.some(p => have.has(p))).length;
      count.textContent = ` ${ownedSets} of ${sets.length} outfits`;
      const shown = sets.filter(set => {
        const owned = set.pieces.filter(p => have.has(p)).length;
        if (state.show === "have" && !owned) return false;
        if (state.show === "missing" && owned === set.pieces.length) return false;
        return matchesWords(state.filter, `${set.name} ${set.key} ${set.pieces.join(" ")}`);
      });
      state.page = Math.min(state.page, lastPage(shown.length, COLLECTION_PER_PAGE));
      const setPage = n => { state.page = n; redraw(); };
      const rows = page => el("div.rows", page.map(set => setRow(set, have)));
      keepFocus(listWrap, () => pagedList(listWrap, shown, state.page, COLLECTION_PER_PAGE, setPage, rows, "Nothing matches."));
    }
    redraw();

    return collectionCard(def, count, el("div",
      filterBar(state, "Filter outfits, e.g. elf, ranger…", redraw),
      el("p.hint", "Outfits are grouped by the start of their code, so a few sets include pieces only NPCs wear."),
      listWrap));
  }

  function showCollectible(code) {
    const showIn = (key, filter, openSet) => {
      const state = stateFor(key);
      state.filter = filter;
      state.show = "all";
      state.page = 0;
      if (openSet) state.open.add(openSet);
      goto({ view: "collectibles", open: "col-" + key, focus: "col-" + key });
    };

    if (Model.isOutfitItem(code)) {
      const set = Model.outfitSetForItem(code);
      showIn("appearances", set || displayName(code).replace(/ Outfit$| Suit$/i, ""), set);
      if (!set) toast(`${displayName(code)}'s pieces aren't known, so it may not be listed.`);
      return;
    }
    const def = Model.collectionFor(code);
    if (def) { showIn(def.key, code); return; }
    if (Model.collection("appearances").all().includes(code)) {
      const set = Model.outfitSetKey(code);
      showIn("appearances", set, set);
    }
  }

  // World

  function renderWorld() {
    return el("div", renderFog(), renderReputation(), renderStoryFlags(), renderHostility());
  }

  function renderFog() {
    const maps = Model.fogMaps(doc());
    const pct = m => Math.floor((m.revealed / m.total) * 100) + "% revealed";
    const row = m => el("div.row", { dataset: { focus: "fog:" + m.code } },
      el("span.grow", el("span", m.name), el("span.muted", m.cleared ? "Fully revealed" : pct(m))),
      m.cleared ? el("span.muted", "✓") : smallButton("Reveal", () => { Model.clearFog(m); done("Revealed " + m.name); }));
    const revealAll = (kind, label) => {
      const n = Model.clearAllFog(doc(), kind);
      if (n) done(`Revealed ${n} ${label}${n === 1 ? "" : "s"}`);
      else toast("Nothing left to reveal");
    };
    const world = maps.filter(m => m.kind === "world");
    const areas = maps.filter(m => m.kind === "area");
    const fogged = maps.filter(m => !m.cleared).length;
    return card("Map fog of war",
      maps.length ? el("div.rows", world.map(row)) : el("p.muted", "This save has no map data yet."),
      areas.length ? collapsible("fog-areas", `Visited areas (${areas.length})`,
        el("div.add-row", smallButton("Reveal all areas", () => revealAll("area", "area"))),
        el("div.rows", areas.map(row))) : null,
      maps.length ? el("div.add-row", el("button.btn", { type: "button", disabled: !fogged, onclick: () => revealAll(null, "map") }, "Reveal everything")) : null,
      el("p.hint", "Clears the darkened, unexplored parts of the map. Areas you haven't entered yet aren't in the save, so they can't be revealed until you visit them once. This doesn't add map markers for undiscovered locations."));
  }

  function renderReputation() {
    const reps = Model.reputations(doc());
    return card("Faction reputation",
      reps.length ? el("div.grid", reps.map(r => globalField(r.label, r.k))) : el("p.muted", "No faction reputation in this save yet."),
      el("p.hint", "Only factions the save has a value for are listed."));
  }

  function renderStoryFlags() {
    const all = Model.listGlobals(doc());
    const filter = el("input", { type: "search", placeholder: `Search ${all.length} story flags, e.g. Lucia, CompanionStatus, Fame…`, value: flagFilter });
    const listWrap = el("div");
    const rows = flags => el("div.rows", flags.map(flag => {
      const { input, notes } = globalInput(flag.k, text(flag.node, "v"));
      input.setAttribute("aria-label", flag.k);
      const remove = () => { flag.node.remove(); done("Deleted " + flag.k); };
      return el("div.row", { dataset: { focus: "flag:" + flag.k } },
        el("span.grow.code-strong", flag.k), input, notes,
        el("button.icon", { type: "button", title: "Delete flag", onclick: remove }, "✕"));
    }));
    const draw = () => {
      const f = flagFilter.toLowerCase();
      const shown = f ? all.filter(g => g.k.toLowerCase().includes(f)) : all;
      flagPage = Math.min(flagPage, lastPage(shown.length, FLAGS_PER_PAGE));
      pagedList(listWrap, shown, flagPage, FLAGS_PER_PAGE, n => { flagPage = n; draw(); }, rows, "No matching flags.");
    };
    filter.oninput = () => { flagFilter = filter.value; flagPage = 0; draw(); };
    draw();

    const newKey = el("input", { type: "text", placeholder: "Flag name", spellcheck: false });
    const newValue = el("input", { type: "number", placeholder: "Value", value: "1", step: 1 });
    const addFlag = () => {
      const k = newKey.value.trim();
      const v = newValue.value.trim();
      if (!/^\w+$/.test(k)) return toast("Flag names are letters, numbers and underscores");
      if (!/^-?\d+$/.test(v) || +v < Model.INT_MIN || +v > Model.INT_MAX) return toast("Flag values are whole numbers");
      if (Model.getGlobal(doc(), k) !== undefined) return toast(k + " already exists; change it in the list");
      Model.setGlobal(doc(), k, String(+v));
      flagFilter = k;
      done();
    };

    return card("Story flags",
      caution("Changing story flags can break quests.", "They track quest steps, choices and who's alive. Change one at a time."),
      filter,
      listWrap,
      el("div.add-row", newKey, newValue, el("button.btn", { type: "button", onclick: addFlag }, "Add flag")));
  }

  function renderHostility() {
    const overrides = children(child(save(), "factions"), "hateOverride");
    return collapsible("hate", `Faction hostility overrides (${overrides.length})`,
      el("p.hint", "Pairs of factions forced to be hostile or friendly. The save only has their numbers."),
      el("div.rows", overrides.map(override => {
        const box = el("input", { type: "checkbox", checked: text(override, "hate") === "True" });
        box.onchange = () => { setText(override, "hate", box.checked ? "True" : "False"); changed(box); };
        const pair = `Faction ${text(override, "factionA")} and faction ${text(override, "factionB")}`;
        return el("label.row", el("span.grow", pair), box, el("span", "hostile"));
      })));
  }

  // Navigation

  function goto(target) {
    if (target.view) view = target.view;
    if (target.pool !== undefined) selectedPool = target.pool;
    else if (target.pc !== undefined) selectedPool = "active";
    if (target.pc !== undefined) selectedPc = target.pc;
    if (target.flag !== undefined) { flagFilter = target.flag; flagPage = 0; }
    if (target.inventoryFilter !== undefined) { invFilter = target.inventoryFilter; invCategory = ""; invPage = 0; }
    if (target.open) openDetails.add(target.open);
    pendingFocus = target.focus || null;
    render();
  }

  function reset() {
    selectedPc = 0;
    selectedPool = "active";
    view = "squad";
    petOwnerIdx = -1;
    skillFilter = "";
    invFilter = ""; invCategory = ""; invPage = 0;
    flagFilter = ""; flagPage = 0;
    traitFilter.BCK_ = ""; traitFilter.QRK_ = ""; traitFilter.PRK_ = "";
    openDetails.clear();
    lastScrolledPc = null;
    unpaidPoints = new WeakMap();
    for (const key in collectionState) delete collectionState[key];
  }

  return { render, goto, reset, addItem, showCollectible, selectedPcIndex: () => selectedPc };
})();

// Buttons offered next to codes in the Codes tab and search.
const CodeActions = (() => {
  function needSave() {
    if (App.save) return false;
    toast("Open a save first");
    return true;
  }

  function pickCharacter(anchor, title, apply) {
    if (needSave()) return;
    const pcs = Model.pcs(App.save.doc);
    popupMenu(anchor, [{ header: title }, ...pcs.map((pc, i) => ({ label: Model.pcName(pc, i), onClick: () => apply(pc) }))]);
  }

  // add(pc) returns true if it changed anything.
  function giveTo(label, title, add, message) {
    return smallButton(label, e => pickCharacter(e.currentTarget, title, pc => {
      if (!add(pc)) { toast(Model.pcName(pc) + " already has it"); return; }
      App.changed("codes");
      toast(message(pc), { undo: true });
    }));
  }

  function smallButton(label, onclick) {
    return el("button.btn.small", { type: "button", onclick }, label);
  }

  function forCode(category, code) {
    const name = displayName(code);
    const gave = pc => `Gave ${name} to ${Model.pcName(pc)}`;
    const showInCollectibles = smallButton("Show in Collectibles", () => { if (!needSave()) Main.goCollectible(code); });

    switch (category) {
      case "Items":
        if (!Model.isInventoryCode(code)) return showInCollectibles;
        return smallButton("Add to inventory", () => { if (!needSave()) SimpleEditor.addItem(code, 1); });
      case "Outfits":
        return showInCollectibles;
      case "Status Effects":
        return giveTo("Give to…", "Give " + name + " to", pc => Model.addStatusEffect(pc, code), gave);
      case "Abilities":
        return giveTo("Give to…", "Give " + name + " to", pc => Model.addAbility(pc, code), gave);
      case "Quirks Perks and Backgrounds": {
        const prefix = code.slice(0, 4);
        if (prefix === "PRK_") return giveTo("Give to…", "Give " + name + " to", pc => Model.addPerk(pc, code).added, gave);
        return giveTo("Set for…", "Set " + name + " for", pc => Model.setSinglePerk(pc, prefix, code), pc => `${name} → ${Model.pcName(pc)}`);
      }
      default:
        return null;
    }
  }

  return { forCode };
})();
