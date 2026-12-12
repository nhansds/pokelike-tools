(() => {
  const VERSION = "0.5.49";
  const OPTIONS = {
    tickMs: 500,
    stuckMs: 25000,
    battleStuckMs: 90000,
    healBelow: 0.7,
    maxAutoRuns: 30, // stop after this many defeats in a row so a bad setup cannot loop forever
    // Trainer matchup thresholds on the team strength score (1 = even). Tune these after a few fights.
    avoidBelow: 0.6,
    cautionBelow: 0.9,
    favoredAbove: 1.6,
    targetKey: "pokelikeBotTargetBadges",
    defaultTargetBadges: Infinity // no badge limit: play through the Elite Four and the Champion
  };

  const LEARN_KEY = "pokelikeBotLearning"; // set to "0" to use the fixed rules instead of learned decisions
  const brain = () => (localStorage.getItem(LEARN_KEY) === "0" ? null : window.__pokelikeBrain || null);
  const PLAY_AGAIN_RE = /play again|try again|retry|new run|restart/i;
  const AUTO_KEY = "pokelikeBotAutoRestart"; // set to "0" to stop the bot from starting new runs itself
  const NEW_RUN_RE = /new (run|game|adventure)|start (run|game|adventure)|^\s*(play|start|begin|adventure|story)\b/i;
  const AVOID_TITLE_RE = /continue|ranked|endless|weekly|challenge|daily|soul|spire|pokechain|advent|league|tower|monotype|settings|patch|credits|account|sign|login|pokedex|hall|shop|profile|achiev/i;
  const AVOID_TRAINER_RE = /back|cancel|home|menu/i;
  const TOWER_STARTER_KEY = "pokelikeBotTowerStarter"; // tower starter; default Aerodactyl
  const STARTER_KEY = "pokelikeBotStarter"; // change later via localStorage; default is for testing
  // Region to play: "johto" (Gold/Silver, the default now) or "kanto". Change with
  // localStorage.setItem("pokelikeBotRegion", "kanto").
  const REGION_KEY = "pokelikeBotRegion";
  const MODE_KEY = "pokelikeBotMode"; // "tower" or "story": set by itself from the last run the bot saw
  const TOWER_STAGE_KEY = "pokelikeBotTowerStage"; // which tower to enter after a tower run ends (default Kanto)
  const region = () => (localStorage.getItem(REGION_KEY) || "johto").toLowerCase();
  const STARTERS_BY_REGION = { kanto: ["Charmander", "Squirtle"], johto: ["Chikorita", "Cyndaquil", "Totodile"] };
  const defaultStarters = () => STARTERS_BY_REGION[region()] || STARTERS_BY_REGION.kanto; // one picked at random per run
  const REGION_BTN_RE = { johto: /johto|gen(eration)?\s*(2|ii)\b|gold|silver|crystal/i, kanto: /kanto|gen(eration)?\s*(1|i)\b|red|blue|yellow/i };
  let starterPick = null;
  let regionClickedOn = null;
  // Screens where the human decides; the bot just waits and resumes when the screen changes.
  const HUMAN_SCREENS = new Set(["catch-screen", "item-screen"]);
  const AUTO_CATCH_KEY = "pokelikeBotAutoCatch"; // set to "0" to choose catches yourself
  const SKIP_BTN_RE = /\b(skip|no thanks|keep (my|current)|cancel|don.?t|leave|decline|pass)\b/i;
  const NEXT_BTN_RE = /^\s*(continue|next|ok|okay|done|close|skip|leave|confirm|take|keep|no thanks|got it)\b/i;

  const norm = s => String(s || "").replace(/\s+/g, " ").trim();
  const visible = el => {
    if (!el || !(el instanceof Element)) return false;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) !== 0 && r.width > 3 && r.height > 3;
  };

  function targetBadges() {
    const n = Number(localStorage.getItem(OPTIONS.targetKey));
    return Number.isFinite(n) && n > 0 ? n : OPTIONS.defaultTargetBadges;
  }

  // Refuse to run anywhere that could touch ranked play or other players.
  function unsafeReason() {
    try {
      if (typeof state !== "object" || !state) return null;
      if (typeof pk === "object" && pk && (pk.active || pk.server)) return "run verification (pk) is active";
      for (const k of Object.keys(state)) {
        if (/ranked/i.test(k) && state[k]) return `state.${k} is set (ranked)`;
      }
      if (typeof rankedEmbedded === "function" && rankedEmbedded()) return "ranked page is open";
      if (typeof slIsActive === "function" && slIsActive()) return "Soul Link (multiplayer) is active";
      if (/ranked/i.test(location.href)) return "ranked URL";
    } catch (_) {}
    return null;
  }

  function screenId() { return window._currentScreenId || "unknown"; }

  function clickEl(el) {
    const r = el.getBoundingClientRect();
    const opts = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
    el.dispatchEvent(new PointerEvent("pointerup", opts));
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    el.dispatchEvent(new MouseEvent("click", opts));
  }

  // Visible clickable things inside the current screen (buttons, [onclick], pointer cursor), outermost only.
  function clickablesIn(root) {
    if (!root) return [];
    const all = [...root.querySelectorAll("button,a,[role='button'],[onclick],div,span,li,img")].filter(visible);
    const hits = all.filter(el => el.matches("button,a,[role='button'],[onclick]") || getComputedStyle(el).cursor === "pointer");
    return hits.filter(el => !hits.some(o => o !== el && o.contains(el)));
  }

  // Continue button anywhere on the page (pop-ups and overlays live outside the screen containers).
  function findContinueAnywhere() {
    const btns = clickablesIn(document.body).filter(el => /^\s*continue\b/i.test(norm(el.innerText)) || /continue/i.test(el.id));
    return btns.sort((a, b) => Number(getComputedStyle(b).zIndex || 0) - Number(getComputedStyle(a).zIndex || 0))[0] || null;
  }

  function haystack(el) {
    const parts = [el.innerText, el.getAttribute("alt"), el.getAttribute("title"), el.getAttribute("aria-label"), el.getAttribute("src")];
    el.querySelectorAll("img,[alt],[title],[aria-label]").forEach(c => parts.push(c.getAttribute("alt"), c.getAttribute("title"), c.getAttribute("aria-label"), c.getAttribute("src")));
    return norm(parts.filter(Boolean).join(" "));
  }

  // Any visible clickable on the page (pop-ups included) whose text or id matches; topmost first.
  function findButtonAnywhere(re) {
    // Real buttons first (a clickable wrapper around the button would swallow it otherwise), then other clickables.
    const btns = [...document.querySelectorAll("button,a,[role='button']")].filter(visible).filter(el => re.test(norm(el.innerText)) || re.test(el.id));
    if (btns.length) return btns.sort((a, b) => Number(getComputedStyle(b).zIndex || 0) - Number(getComputedStyle(a).zIndex || 0))[0];
    const hits = clickablesIn(document.body).filter(el => re.test(norm(el.innerText)) || re.test(el.id));
    return hits.sort((a, b) => Number(getComputedStyle(b).zIndex || 0) - Number(getComputedStyle(a).zIndex || 0))[0] || null;
  }

  function describe(el) {
    return { tag: el.tagName, id: el.id, cls: String(el.className).slice(0, 60), text: norm(el.innerText).slice(0, 60) };
  }

  function hpRatio() {
    const team = ((typeof state === "object" && state && state.team) || []).filter(m => m && m.maxHp);
    if (!team.length) return 1;
    return Math.min(...team.map(m => m.currentHp / m.maxHp));
  }

  // ---- TM (move tier upgrade) helpers ----
  const tierOf = m => (m && m.moveTier != null ? m.moveTier : 1);
  const livingTeam = () => (state.team || []).filter(m => m && m.currentHp > 0);
  const lowestTier = () => Math.min(...livingTeam().map(tierOf), 9);
  // The game only offers the TM while a team member's tier is below 2.
  function tmWouldHelp() { return livingTeam().some(m => tierOf(m) < 2); }
  function anyFainted() { return (state.team || []).some(m => m && m.currentHp <= 0); }
  function tmTarget() {
    // Upgrade the highest-level Pokemon that can still improve: it will do the most fighting. Ties go to the lowest tier.
    return livingTeam().filter(m => tierOf(m) < 2).sort((a, b) => b.level - a.level || tierOf(a) - tierOf(b))[0] || null;
  }

  // ---- Items ----
  const ITEM_AUTO_KEY = "pokelikeBotAutoItems"; // "0" = leave item screens and the bag to you
  const normName = x => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  function itemPools() {
    const pools = [];
    try { if (typeof ITEM_POOL !== "undefined") pools.push(...ITEM_POOL); } catch (_) {}
    try { if (typeof USABLE_ITEM_POOL !== "undefined") pools.push(...USABLE_ITEM_POOL); } catch (_) {}
    return pools;
  }
  function itemIdByName(name) {
    const n = normName(name);
    const hit = itemPools().find(i => normName(i.name) === n || normName(i.id) === n);
    if (hit) return hit.id;
    try { const t = itemPools().find(i => typeof tItemName === "function" && normName(tItemName(i.id, i.name)) === n); if (t) return t.id; } catch (_) {}
    return null;
  }
  // One row per team member, in the shape the brain's scoreItem wants.
  // Foes that items should be judged against: the next gym's team (weight 1) and the two gyms after it.
  function itemFoes() {
    const out = [];
    try {
      const boss = bossNode();
      const next = (boss && nodeFoes(boss, window.__pokelikeBrain)) || nextGym()?.team || [];
      next.forEach(f => out.push({ ...f, w: 1 }));
      const gyms = gymList().concat(eliteList());
      const start = Math.min(gymStart(), Math.max(gyms.length - 1, 0));
      gyms.slice(start + 1, start + 3).forEach((g, k) => (g.team || []).forEach(f => out.push({ ...f, w: 0.5 / (1 + k) })));
    } catch (_) {}
    return out.filter(f => f && (f.types || []).length);
  }
  // How a Pokemon lines up against those foes, for items whose value depends on it:
  // seShare = share of foes its move hits super-effectively (Expert Belt), seTaken = share that hit it
  // super-effectively (Red Card), slower = share that outspeed it (Quick Claw, King's Rock), scarfFlip =
  // share it outspeeds only with +50% Speed (Choice Scarf).
  function itemMatchup(m, mv, foes) {
    if (!foes.length || !m) return {};
    const eff = (t, types) => (types || []).reduce((x, d) => x * typeMult(t, d), 1);
    const spd = statAt(m.baseStats?.speed || 65, m.level || 5);
    let W = 0, se = 0, taken = 0, slower = 0, flip = 0;
    for (const f of foes) {
      const w = f.w || 1; W += w;
      if (mv && eff(mv.type, f.types) > 1) se += w;
      if ((f.types || []).some(t => eff(t, m.types) > 1)) taken += w;
      const fs = statAt(f.baseStats?.speed || 65, f.level || m.level || 5);
      if (fs >= spd) { slower += w; if (fs < spd * 1.5) flip += w; }
    }
    return { seShare: se / W, seTaken: taken / W, slower: slower / W, scarfFlip: flip / W };
  }
  function holderRows() {
    const team = (state.team || []).filter(Boolean);
    const leadIdx = team.findIndex(m => m.currentHp > 0);
    let plan = null;
    try { plan = gymPlan(); } catch (_) {}
    const foes = itemFoes();
    const syn = itemSynergies();
    return team.map((m, idx) => {
      let mv = null;
      try { mv = getMoveForPokemon(m); } catch (_) {}
      let canEvolve = false;
      try { canEvolve = typeof canEverEvolve === "function" ? !!canEverEvolve(m) : false; } catch (_) {}
      // What Metronome really does for this Pokemon: the move it would switch to, against the move it uses now.
      let metronomeOff = null;
      try {
        const withM = moveHolding(m, { id: "metronome" });
        if (mv && withM && Number(mv.power) > 0) metronomeOff = 1.2 * Number(withM.power || 0) / Number(mv.power);
      } catch (_) {}
      const carry = (() => { try { return carryScore({ id: m.speciesId, name: m.name, baseStats: statsOf(m.speciesId) }); } catch (_) { return 0; } })();
      let gymW = plan ? plan.rows[idx].weight : undefined;
      // Tower: everything goes to the one carry; the rest of the team is backup.
      const tc = isTower() ? towerCarry() : null;
      if (tc && gymW != null) gymW *= m === tc ? 2 : 0.5;
      return {
        ...itemMatchup(m, mv, foes),
        // Items mostly belong on the carry: the weight leans toward fast, hard-hitting Pokemon.
        weightRaw: gymW, weight: gymW != null ? gymW * Math.max(0.6, Math.min(1.6, 1 + 0.25 * carry)) : undefined,
        carry,
        metronomeOff, idx, lead: idx === leadIdx, name: m.nickname || m.name, level: m.level || 5, types: m.types || [],
        moveType: mv?.type || (m.types || [])[0], special: !!mv?.isSpecial, dual: (m.types || []).length > 1,
        canEvolve, canTm: m.currentHp > 0 && tierOf(m) < 2, heldId: m.heldItem?.id || null,
        fainted: !(m.currentHp > 0), hpFrac: m.maxHp ? Math.max(0, m.currentHp) / m.maxHp : 1,
        tmTiers: plan ? plan.rows[idx].tmTiers : undefined, syn
      };
    });
  }
  // Rows an item is rated on. Tower: a Rare Candy is always used on the carry, so it is rated on the carry too
  // (rated on a fresh low-level catch, +3 levels looks like a lot, then it goes to the carry anyway).
  function itemRowsFor(id, rows) {
    if (!isTower() || id !== "rare_candy") return rows;
    const tc = towerCarry(), team = (state.team || []).filter(Boolean);
    const c = rows.filter(h => team[h.idx] === tc);
    return c.length ? c : rows;
  }
  function itemContext() {
    const b = window.__pokelikeBrain;
    try { return b ? { pBoss: decisionContext(b).pBoss } : {}; } catch (_) { return {}; }
  }
  function bagFull() { try { return typeof bagIsFull === "function" && !!bagIsFull(); } catch (_) { return false; } }

  // ---- Type matchup: avoid trainers whose specialty types hit our team hard ----
  function typeMult(atk, def) {
    try {
      const v = TYPE_CHART?.[atk]?.[def];
      // An "immune" target still takes damage: the game swaps the move for Struggle (typeless, power 50; a Ghost
      // move took Hoothoot from 38 to 8 HP), so an immunity only counts as a strong resistance.
      return v === undefined ? 1 : v === 0 ? 0.25 : v;
    } catch (_) { return 1; }
  }
  // Best multiplier an attacker with these types can get against a (possibly dual-typed) defender.
  function effOn(atkTypes, defTypes) {
    if (!atkTypes?.length || !defTypes?.length) return 1;
    return Math.max(...atkTypes.map(a => defTypes.reduce((acc, d) => acc * typeMult(a, d), 1)));
  }
  // The game keys trainers by their sprite name ("teamRocket", "policeman", ...); the map node stores it.
  function trainerKey(node) { return (node && node.trainerSprite) || "aceTrainer"; }
  function trainerTypes(node) {
    try {
      if (typeof trainerSpecialtyTypes !== "function") return null;
      const t = trainerSpecialtyTypes(trainerKey(node)); // returns a Set, or null for "various"
      const arr = t ? Array.from(t).map(String).filter(Boolean) : [];
      // The label is lower case; the type chart uses "Fire", "Water", ...
      return arr.length ? arr.map(x => x.charAt(0).toUpperCase() + x.slice(1).toLowerCase()) : null;
    } catch (_) { return null; }
  }
  // Team size the game gives story-mode trainers: 1 on the first map, 2 on maps 2-3, then 3.
  function trainerTeamSize() {
    if (state.isEndlessMode) return null;
    const m = state.currentMap || 0;
    return m === 0 ? 1 : m <= 2 ? 2 : 3;
  }
  // The Pokemon this trainer can field at this level, read from the game's own trainer list (no randomness
  // is used, so nothing about the run changes): each species in the trainer's pool that can appear at
  // this level, evolved the way the game evolves it. Returns [{ name, types, baseStats, level }] or null.
  function trainerCandidates(node, lvl) {
    try {
      const key = trainerKey(node);
      const cfg = (typeof TRAINER_BATTLE_CONFIG !== "undefined" && TRAINER_BATTLE_CONFIG[key])
        || (typeof KALOS_TRAINER_CONFIG !== "undefined" && KALOS_TRAINER_CONFIG[key])
        || (typeof TRAINER_BATTLE_CONFIG !== "undefined" && TRAINER_BATTLE_CONFIG.aceTrainer);
      if (!cfg) return null;
      const anyGen = state.gen2Mode || state.gen3Mode || state.gen4Mode || state.gen5Mode || state.gen6Mode;
      // Only the classic (Kanto) pool is certain; other regions use pools we can't name reliably.
      let pool = state.gen2Mode && Array.isArray(cfg.gen2Pool) ? cfg.gen2Pool : !anyGen ? cfg.pool : null;
      // No pool (gentleman, ace trainer...): the game picks from all species, so use a spread of them.
      if ((!Array.isArray(pool) || !pool.length) && !anyGen) return anySpecies(lvl);
      if (!Array.isArray(pool) || !pool.length) return null;
      let ids = [...new Set(pool)];
      if (typeof minLevelForSpecies === "function") {
        const ok = ids.filter(id => minLevelForSpecies(id) <= lvl);
        if (ok.length) ids = ok;
      }
      if (typeof resolveEvoForLevel === "function") ids = [...new Set(ids.map(id => { try { const r = resolveEvoForLevel(id, lvl); return typeof r === "number" ? r : id; } catch (_) { return id; } }))];
      const out = [];
      for (const id of ids) {
        let e = null;
        try { e = typeof getStaticPokedexEntry === "function" ? getStaticPokedexEntry(id) : null; } catch (_) {}
        if (!e && window.__POKEDEX__) e = window.__POKEDEX__[id];
        if (e && e.baseStats && Array.isArray(e.types)) out.push({ name: e.name, types: e.types, baseStats: e.baseStats, speciesId: id, level: lvl, moveTier: mapMoveTier() });
      }
      return out.length ? out : null;
    } catch (_) { return null; }
  }
  // Move tier enemies get on this map (the game's own function; its name has a non-Latin letter, so find it).
  let moveTierFn;
  function mapMoveTier() {
    try {
      if (moveTierFn === undefined) moveTierFn = window[Object.keys(window).find(k => /^getMove.ierForMap$/.test(k))] || null;
      const v = moveTierFn ? Number(moveTierFn(state.currentMap || 0)) : NaN;
      return Number.isFinite(v) ? v : 0;
    } catch (_) { return 0; }
  }
  // Trainers without a fixed pool can bring almost anything: an even spread of every species that can appear
  // at this level (evolved for the level), at most 24, standing for "a random Pokemon".
  // The same for every trainer at a level (the Pokedex doesn't change): kept per level and map move tier.
  const anySpeciesCache = new Map();
  function anySpecies(lvl) {
    const ck = `${lvl}|${mapMoveTier()}`;
    if (anySpeciesCache.has(ck)) { const c = anySpeciesCache.get(ck); return c && Object.assign(c.map(x => ({ ...x })), { anyone: true }); }
    const r = anySpeciesUncached(lvl);
    if (anySpeciesCache.size > 400) anySpeciesCache.clear();
    anySpeciesCache.set(ck, r);
    return r && Object.assign(r.map(x => ({ ...x })), { anyone: true });
  }
  function anySpeciesUncached(lvl) {
    try {
      const dex = window.__POKEDEX__;
      if (!dex) return null;
      let ids = Object.keys(dex).map(Number).filter(id => id > 0 && id <= 493);
      if (typeof minLevelForSpecies === "function") ids = ids.filter(id => { try { return minLevelForSpecies(id) <= lvl; } catch (_) { return true; } });
      if (typeof resolveEvoForLevel === "function") ids = [...new Set(ids.map(id => { try { const r = resolveEvoForLevel(id, lvl); return typeof r === "number" ? r : id; } catch (_) { return id; } }))];
      ids.sort((a, z) => a - z);
      const step = Math.max(1, ids.length / 24);
      const out = [];
      for (let k = 0; k < ids.length && out.length < 24; k += step) {
        const id = ids[Math.floor(k)], e = dex[id];
        if (e && e.baseStats && Array.isArray(e.types)) out.push({ name: e.name, types: e.types, baseStats: e.baseStats, speciesId: id, level: lvl, moveTier: mapMoveTier() });
      }
      if (!out.length) return null;
      out.anyone = true;
      return out;
    } catch (_) { return null; }
  }
  function enemyLevelFor(node) {
    for (const fn of ["trainerFightLevel", "getLevelForNode"]) {
      try { const v = Number(window[fn]?.(node)); if (Number.isFinite(v) && v > 0) return v; } catch (_) {}
    }
    return null;
  }
  // Our best offensive pull against the enemy types: the Pokemon's actual move (type + power) when the game exposes it,
  // otherwise its own types.
  function ourOffense(m, enemyTypes) {
    try {
      const mv = typeof getMoveForPokemon === "function" ? getMoveForPokemon(m) : null;
      if (mv && typeof mv.type === "string") {
        const stab = (m.types || []).includes(mv.type) ? 1.5 : 1;
        const power = Number(mv.power) > 0 ? Number(mv.power) / 60 : 1;
        return enemyTypes.reduce((acc, d) => acc * typeMult(mv.type, d), 1) * stab * power;
      }
    } catch (_) {}
    return effOn(m.types, enemyTypes);
  }
  // Rough strength score for the whole team vs this trainer: > 1 means we are favored, < 1 means they are.
  // Level counts quadratically (a damage dealt ~ level and damage taken ~ 1/level), type and move multiply on top.
  function teamStrength(types, enemyLevel) {
    const team = (state.team || []).filter(m => m && m.currentHp > 0 && m.types?.length);
    if (!team.length || !types) return { strength: 1 };
    const parts = team.map(m => {
      const lv = enemyLevel ? Math.max(m.level, 1) / enemyLevel : 1;
      const theirs = Math.max(effOn(types, m.types), 0.25);
      const ours = Math.max(ourOffense(m, types), 0.25);
      return (lv * lv) * (ours / theirs);
    });
    return { strength: parts.reduce((a, b) => a + b, 0) / parts.length, enemyLevel };
  }
  let warnedNoTypes = false;
  let elitePrepDone = null;
  let towerRun = false, lastTowerTag = null, lastTeam = null;
  const towerMenuClicks = {}; // key -> time, so the menu walker doesn't click the same thing over and over

  function towerStage() { return localStorage.getItem(TOWER_STAGE_KEY) || "Kanto"; }

  // Walk the menus back into a Normal tower run: Resume Tower, Normal, the stage, Enter Tower, or the
  // Battle Tower button. Never Hardcore. Returns a note when it clicked something, else null.
  function towerMenuStep() {
    const ok = el => el && visible(el) && !el.disabled && !/hardcore/i.test(el.id + " " + el.className + " " + norm(el.innerText));
    const fresh = key => !towerMenuClicks[key] || Date.now() - towerMenuClicks[key] > 2500;
    const press = (key, el, what) => { towerMenuClicks[key] = Date.now(); clickEl(el); return what; };
    const byId = id => { const el = document.getElementById(id); return ok(el) ? el : null; };
    let el;
    if ((el = byId("btn-continue-endless")) && fresh("resume")) return press("resume", el, "tower: Resume Tower");
    const menuOpen = [...document.querySelectorAll(".tower-section")].some(visible);
    if ((el = byId("btn-tower-normal")) && !/\bactive\b/.test(el.className) && fresh("normal")) return press("normal", el, "tower: Normal");
    if (menuOpen && fresh("stage")) {
      const re = new RegExp(`^\\s*${towerStage().replace(/[^a-z0-9 ]/gi, "")}\\b`, "i");
      const card = clickablesIn(document.body).filter(ok)
        .filter(c => re.test(norm(c.innerText)) && !/^btn-tower-/.test(c.id))
        .sort((a, b) => norm(a.innerText).length - norm(b.innerText).length)[0];
      if (card) return press("stage", card, `tower: stage ${towerStage()}`);
    }
    if ((el = byId("btn-endless-run")) && fresh("enter")) return press("enter", el, "tower: Enter Tower");
    const towerBtn = [...document.querySelectorAll(".history-battle-tower-btn")].find(ok)
      || clickablesIn(document.body).filter(ok).find(c => /^\s*battle\s*tower\s*$/i.test(norm(c.innerText)) && c.matches("button,a,[role='button']"));
    if (towerBtn && fresh("tower")) return press("tower", towerBtn, "tower: Battle Tower");
    return null;
  }
  const REROLL_MAX_PER_CARD = 3, REROLL_MAX_PER_NODE = 6; // safety caps in case rerolls are unlimited
  let chosenArranged = null; // node whose team order was already decided
  // The map element for a node: any element with an attribute equal to the node's id (data-id, data-node,
  // id="n3_1", id="node-n3_1"...), preferring the smallest visible one.
  function nodeElement(node) {
    const id = String(node.id);
    const hits = [];
    for (const el of document.querySelectorAll("#map-screen *")) {
      for (const a of el.attributes) {
        const v = a.value;
        if (v === id || v === `node-${id}` || v === `map-node-${id}` || v === `node_${id}`) { hits.push(el); break; }
      }
    }
    const vis = hits.filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    vis.sort((a, b) => b.querySelectorAll("*").length - a.querySelectorAll("*").length); // the node itself, not a child label
    return vis[0] || null;
  }
  function nodeElementDebug() {
    const root = document.getElementById("map-screen") || document.body;
    const els = [...root.querySelectorAll("svg *, [class*='node' i], [class*='hit' i]")].filter(el => getComputedStyle(el).cursor === "pointer").slice(0, 10);
    return els.map(el => `<${el.tagName.toLowerCase()} ${[...el.attributes].map(a => `${a.name}="${a.value.slice(0, 40)}"`).join(" ")}>`);
  }
  let lastArrange = null;    // { nodeId, text }: what the bot did with the order before this node (for the fight log)

  // ---- Learned decisions ----
  // Game objects -> plain rows the brain understands.
  // Older log entries have no base stats: look the species up in the game's Pokedex by name (read-only).
  function withBaseStats(fights) {
    let byName = null;
    try {
      const dex = window.__POKEDEX__;
      if (dex && typeof dex === "object") {
        byName = {};
        for (const e of Object.values(dex)) if (e && e.name && e.baseStats) byName[String(e.name).toLowerCase()] = e.baseStats;
      }
    } catch (_) {}
    if (!byName || !Array.isArray(fights)) return fights;
    const fill = r => (r && !r.baseStats && r.name && byName[String(r.name).toLowerCase()] ? { ...r, baseStats: byName[String(r.name).toLowerCase()] } : r);
    return fights.map(f => ({ ...f, mine: (f.mine || []).map(fill), enemy: (f.enemy || []).map(fill) }));
  }
  function rowOf(m) {
    let move = null;
    try { const mv = getMoveForPokemon(m); if (mv && typeof mv.type === "string") move = { type: mv.type, power: Number(mv.power) || 0, isSpecial: typeof mv.isSpecial === "boolean" ? mv.isSpecial : undefined }; } catch (_) {}
    return { level: m.level, types: m.types || [], hpFrac: m.maxHp ? Math.max(0, m.currentHp) / m.maxHp : 1, move, baseStats: m.baseStats || null };
  }
  const teamRows = () => (state.team || []).filter(Boolean).map(rowOf);
  function guessFight(types, level, count, boss) {
    if (!level) return null;
    const enemy = Array.from({ length: count }, () => ({ level, types: types || [], hpFrac: 1, move: null }));
    return window.__pokelikeBrain.features({ mine: teamRows(), enemy, boss }, typeMult);
  }
  function bossNode() { return Object.values(state.map?.nodes || {}).find(n => n.type === "boss") || null; }
  function decisionContext(b) {
    const team = (state.team || []).filter(Boolean);
    const alive = team.filter(m => m.currentHp > 0);
    const boss = bossNode();
    const bossFoes = boss ? nodeFoes(boss, b) : null;
    const bossX = bossFoes ? foesFight(bossFoes, true) : null;
    const bossHealedX = bossFoes ? foesFight(bossFoes, true, true) : null;
    let sim = null, simHealed = null;
    try { sim = simulateGym(bossFoes, false); simHealed = simulateGym(bossFoes, true); } catch (e) { console.warn("[Pokelike Bot] gym simulation failed", e); }
    return {
      avgLevel: alive.length ? alive.reduce((s, m) => s + m.level, 0) / alive.length : 5,
      // Weighted by level squared: the strong Pokemon carry the fights, so their HP is what matters.
      hpMean: team.length ? team.reduce((s, m) => s + (m.level || 1) ** 2 * (m.maxHp ? Math.max(0, m.currentHp) / m.maxHp : 1), 0) / team.reduce((s, m) => s + (m.level || 1) ** 2, 0) : 1,
      canTm: tmWouldHelp(),
      carryTm: isTower() && (() => { const c = towerCarry(); return !!c && c.currentHp > 0 && tierOf(c) < 2; })(),
      teamSize: team.length,
      teamRoom: (state.maxTeamSize || 6) - team.length,
      // Use the more careful of the learned model and the fight simulation.
      pBoss: Math.min(bossX ? b.predictWin(bossX) : 0.5, sim ? sim.p : 1),
      pBossHealed: bossHealedX ? Math.min(b.predictWin(bossHealedX), simHealed ? simHealed.p : 1) : (simHealed ? simHealed.p : null),
      sim,
      fainted: team.filter(m => !(m.currentHp > 0)).length
    };
  }
  // ---- Lead choice: who should fight first ----
  // Strength of one Pokemon against a list of foes [{ types, level }]: its move (power x STAB x effectiveness
  // x attack stat) times how long it lasts (level squared vs the foes' level, divided by how hard their types hit it).
  function strengthVs(m, foes, mv) {
    if (!m) return 0;
    if (mv === undefined) { try { mv = getMoveForPokemon(m); } catch (_) { mv = null; } }
    const list = foes && foes.length ? foes : [{ types: [], level: m.level }];
    const lvFoe = list.reduce((a, f) => a + (f.level || m.level || 1), 0) / list.length;
    let dmg = 0.05;
    if (mv && Number(mv.power) > 0) {
      const st = m.baseStats || {};
      const stat = (mv.isSpecial ? st.special : st.atk) || st.atk || st.special || 60;
      const stab = (m.types || []).includes(mv.type) ? 1.5 : 1;
      const eff = list.reduce((a, f) => a + (f.types || []).reduce((x, d) => x * typeMult(mv.type, d), 1), 0) / list.length;
      dmg = Number(mv.power) * stab * eff * (stat / 60);
    }
    const hurt = list.reduce((a, f) => a + (f.types && f.types.length
      ? Math.max(...f.types.map(t => (m.types || []).reduce((x, d) => x * typeMult(t, d), 1))) : 1), 0) / list.length;
    const lv = (Math.max(m.level || 1, 1) / Math.max(lvFoe, 1)) ** 2;
    return dmg * lv / Math.max(hurt, 0.25);
  }
  // The foes a map node will throw at us, or null for nodes without a fight.
  const RIVAL_TYPES = new Set(["silver", "evilteam", "magma", "aqua", "rival_n"]);
  // Rival Silver (Johto), read from the game's own data the way its doSilverNode builds the fight (read-only):
  // encounter 1-4 on maps 2, 4, 6 and 8 (index 1, 3, 5, 7), his listed team at the game's enemy level, and his
  // last Pokemon swapped for the starter line that counters ours, evolved for that level. It is a boss-style
  // fight (losing ends the run) at the map's move tier, +4 levels on a win, and the whole team is healed
  // (fainted ones too) afterwards.
  function dexById(id) {
    try { const d = window.__POKEDEX__; return d ? d[id] || Object.values(d).find(e => e && e.speciesId === id) || null : null; } catch (_) { return null; }
  }
  // The game's function name has a non-ASCII "T": looked up once (scanning every page global on each call took
  // over half the bot's time).
  let moveTierFnName;
  function mapMoveTier() {
    try {
      if (moveTierFnName === undefined || (moveTierFnName && typeof window[moveTierFnName] !== "function")) moveTierFnName = Object.getOwnPropertyNames(window).find(k => /^getMove.ierForMap$/.test(k)) || null;
      const fn = moveTierFnName;
      const v = fn ? Number(window[fn](state.currentMap)) : NaN;
      if (Number.isFinite(v)) return v;
    } catch (_) {}
    return nextGym()?.moveTier ?? 1;
  }
  function silverFoes() {
    try {
      if (typeof SILVER_ENCOUNTERS === "undefined" || !Array.isArray(SILVER_ENCOUNTERS) || !SILVER_ENCOUNTERS.length) return null;
      const byMap = { 1: 0, 3: 1, 5: 2, 7: 3 };
      const idx = Math.min(byMap[state.currentMap] ?? (state.silverBeaten || 0), SILVER_ENCOUNTERS.length - 1);
      const enc = SILVER_ENCOUNTERS[idx];
      if (!enc || !Array.isArray(enc.team) || !enc.team.length) return null;
      const tier = mapMoveTier();
      const lv = l => { try { const v = typeof slEnemyLevel === "function" ? Number(slEnemyLevel(l)) : l; return v > 0 ? v : l; } catch (_) { return l; } };
      const row = (m, level) => {
        const d = (!m.baseStats || !m.types) ? dexById(m.speciesId) : null;
        return { name: m.name || d?.name, types: m.types || d?.types || [], level, baseStats: m.baseStats || d?.baseStats || null, speciesId: m.speciesId, moveTier: tier };
      };
      const foes = enc.team.map(m => row(m, lv(m.level)));
      const line = typeof silverCounterLine === "function" ? silverCounterLine(state.starterSpeciesId) : null;
      if (Array.isArray(line) && line.length) {
        const last = foes.length - 1, level = foes[last].level;
        let evoId = line[0].speciesId;
        try { if (typeof resolveEvoForLevel === "function") evoId = resolveEvoForLevel(line[0].speciesId, level); } catch (_) {}
        foes[last] = row(line.find(x => x.speciesId === evoId) || line[0], level);
      }
      foes.label = `Silver #${idx + 1}`;
      return foes;
    } catch (_) { return null; }
  }
  function nodeFoes(n, b) {
    if (!n) return null;
    if (n.type === "boss") {
      const gym = nextGym();
      const lvl = enemyLevelFor(n);
      if (gym && gym.elite) return gym.team.map(f => ({ ...f }));
      if (gym && gym.team.length) {
        // The gym fields its own listed levels (Brock 12/14, Misty 18/20, ...). The map's level for this node
        // is the wild/trainer level, far below the gym's early on, so it must not scale the gym team down.
        const top = Math.max(...gym.team.map(f => f.level || 1));
        return gym.team.map(f => ({ types: f.types, level: Math.max(1, f.level || lvl || top), baseStats: f.baseStats, speciesId: f.speciesId, name: f.name, moveTier: gym.moveTier }));
      }
      return lvl ? Array.from({ length: b ? b.foesFor("boss") : 2 }, () => ({ types: [], level: lvl })) : null;
    }
    if (n.type === "legendary") {
      // A legendary fight (e.g. Mewtwo): one Pokemon with ~600 base stats, a few levels above the map's
      // wild Pokemon. Losing it ends the run like any other fight. Its species is unknown, so no types.
      // Seen: Mewtwo L47 vs a Lv48-72 team, Entei L60 vs a Lv52-68 team (Flamethrower at 120 power): about our
      // our average level or a bit below, with a top-tier move. The map's own level can be far lower, so take the higher guess.
      const lvl = enemyLevelFor(n) || Math.round(((state.team || []).reduce((s, m) => s + (m.level || 5), 0) / Math.max(1, (state.team || []).length)) * 0.7);
      const alive = (state.team || []).filter(m => m && m.currentHp > 0);
      const avg = alive.length ? alive.reduce((x, m) => x + (m.level || 5), 0) / alive.length : 0;
      return [{ types: [], level: Math.max(lvl + 3, Math.round(avg) - 2), moveTier: 2, baseStats: { hp: 100, atk: 110, def: 90, speed: 115, special: 135, spdef: 90 }, name: "legendary" }];
    }
    if (n.type === "silver") { const f = silverFoes(); if (f) return f; }
    if (RIVAL_TYPES.has(n.type)) {
      // Rival / villain-team fights: a full trainer team a little above the map's level, types unknown.
      const lvl = enemyLevelFor(n) || Math.round(((state.team || []).reduce((s, m) => s + (m.level || 5), 0) / Math.max(1, (state.team || []).length)) * 0.85);
      const count = (trainerTeamSize() || 2) + 1;
      const foes = Array.from({ length: count }, () => ({ types: [], level: lvl + 2 }));
      foes.count = count;
      return foes;
    }
    if (n.type === "trainer" || n.type === "battle") {
      const lvl = enemyLevelFor(n);
      if (!lvl) return null;
      if (n.type === "trainer") {
        const count = trainerTeamSize() || (b ? b.foesFor("trainer") : 2);
        // Every species the trainer could bring, each counted once; the fight model averages over them.
        const cands = trainerCandidates(n, lvl);
        if (cands) { cands.count = count; return cands; }
        const types = trainerTypes(n) || [];
        const foes = Array.from({ length: count }, () => ({ types, level: lvl }));
        foes.count = count;
        return foes;
      }
      return [{ types: [], level: lvl }];
    }
    return null;
  }
  // Best team slot to lead against these foes. Prefers healthy Pokemon; returns { idx, gain } where gain is
  // how much stronger that lead is than the current one.
  function bestLead(foes, healed) {
    const team = (state.team || []).filter(Boolean);
    const alive = team.map((m, i) => ({ m, i })).filter(x => healed || x.m.currentHp > 0);
    if (!alive.length) return { idx: 0, gain: 1 };
    const hp = m => (healed ? 1 : m.maxHp ? m.currentHp / m.maxHp : 1);
    const healthy = alive.filter(x => hp(x.m) >= 0.4);
    const pool = healthy.length ? healthy : alive;
    const score = x => strengthVs(x.m, foes) * (0.4 + 0.6 * hp(x.m));
    const best = pool.reduce((a, x) => (score(x) > score(a) ? x : a), pool[0]);
    const cur = alive[0];
    return { idx: best.i, gain: score(best) / Math.max(score(cur), 1e-6), name: best.m.name, cur: cur.m.name };
  }
  // Team rows with the given slot moved to the front (to predict a fight with that lead).
  function teamRowsLed(idx) {
    const rows = teamRows();
    if (!(idx > 0) || idx >= rows.length) return rows;
    const r = rows.slice(); const [x] = r.splice(idx, 1); r.unshift(x); return r;
  }
  // healed = predict as if the whole team were at full HP (what a Pokemon Center would give us).
  function foesFight(foes, boss, healed) {
    if (!foes || !foes.length) return null;
    const lead = bestLead(foes, healed);
    let mine = teamRowsLed(lead.idx);
    if (healed) mine = mine.map(r => ({ ...r, hpFrac: 1 }));
    return window.__pokelikeBrain.features({ mine, enemy: foes.map(f => ({ ...f, hpFrac: 1, move: null })), boss, count: foes.count }, typeMult);
  }

  // ---- Gym fight simulation ----
  // Plays the fight out: our living Pokemon (best lead first, then team order) against the gym's team one by one,
  // with real stats, levels, types, current HP and each side's move (the game's own move picker for theirs).
  // Simplified damage formula with held items (simItem), no crits/status. Returns a win chance from how much HP each side has left.
  const statAt = (base, lv) => Math.floor(((base || 50) * lv) / 50) + 5;          // same as the game's getEffectiveStat
  const hpAt = (base, lv) => Math.floor(((base || 50) * lv) / 50) + lv + 10;       // same as the game's calcHp
  function simMove(m) {
    try { const mv = getMoveForPokemon(m); if (mv && Number(mv.power) > 0) return mv; } catch (_) {}
    return { type: (m.types || ["Normal"])[0], power: 50, isSpecial: false };
  }
  function foeMove(f) {
    try {
      if (typeof getBestMove === "function" && f.baseStats) {
        const mv = getBestMove(f.types || ["Normal"], f.baseStats, f.speciesId, f.moveTier || 0, f.heldItem || null);
        if (mv && Number(mv.power) > 0) return mv;
      }
    } catch (_) {}
    return { type: (f.types || ["Normal"])[0], power: 55 + 20 * (f.moveTier || 0), isSpecial: false };
  }
  // Held item effects in the simulation (both sides): damage dealt x off, damage taken / def, from the brain's
  // item table (Metronome's type switch is already in the move, so it counts +20%). Our items include their
  // pairings with relics and passives.
  function simItem(m, mv, syn) {
    const id = m.heldItem?.id, b = window.__pokelikeBrain;
    if (!id || !b || typeof b.heldEffect !== "function") return { off: 1, def: 1 };
    try {
      const e = b.heldEffect(id, { moveType: mv && mv.type, types: m.types || [], special: !!(mv && mv.isSpecial), dual: (m.types || []).length > 1, syn });
      return { off: id === "metronome" ? 1.2 : e.off || 1, def: e.def || 1 };
    } catch (_) { return { off: 1, def: 1 }; }
  }
  function hitDamage(att, def, mv) {
    const A = statAt(mv.isSpecial ? (att.bs.special) : att.bs.atk, att.level);
    const D = statAt(mv.isSpecial ? (def.bs.spdef || def.bs.special) : def.bs.def, def.level);
    const eff = (def.types || []).reduce((x, d) => x * typeMult(mv.type, d), 1);
    const stab = (att.types || []).includes(mv.type) ? 1.5 : 1;
    return ((((2 * att.level) / 5 + 2) * Number(mv.power) * A / Math.max(D, 1)) / 50 + 2) * stab * eff * (att.it ? att.it.off : 1) / (def.it ? def.it.def : 1)
      * (att.tr ? att.tr.off * att.foe.foeOff : 1) / (def.tr ? def.tr.def : 1);
  }
  // Typical stats for a foe we only know by types and level (trainers, wild Pokemon).
  const DEFAULT_BS = { hp: 60, atk: 70, def: 65, speed: 65, special: 65, spdef: 65 };
  // Whole battle order (team indices, first = lead; fainted members last). With real foe stats (gyms, Elite
  // Four) every order of the healthy members is simulated and the best kept; otherwise members are ranked
  // by how well they do against these foes, healthy ones first.
  function permutations(a) {
    if (a.length <= 1) return [a.slice()];
    const out = [];
    a.forEach((x, i) => { for (const p of permutations(a.slice(0, i).concat(a.slice(i + 1)))) out.push([x, ...p]); });
    return out;
  }
  function bestOrder(foes, healed, keepCarryAlive) {
    const team = (state.team || []).filter(Boolean);
    if (!team.length || !foes || !foes.length) return null;
    const alive = team.map((m, i) => i).filter(i => healed || team[i].currentHp > 0);
    const down = team.map((m, i) => i).filter(i => !alive.includes(i));
    const hp = m => (healed ? 1 : m.maxHp ? Math.max(0, m.currentHp) / m.maxHp : 1);
    const score = i => strengthVs(team[i], foes) * (0.4 + 0.6 * hp(team[i]));
    const greedy = alive.slice().sort((a, z) => score(z) - score(a));
    const carry = isTower() ? towerCarry() : null;
    let carryLead = carry ? team.indexOf(carry) : -1;
    if (carryLead >= 0 && !alive.includes(carryLead)) carryLead = -1;
    if (foes.every(f => f.baseStats) && alive.length) {
      const keyOf = sim => (sim.wonShare != null ? sim.wonShare : sim.won ? 1 : 0) * 10 + sim.margin;
      const all = [];
      const perms = permutations(alive);
      const limit = Math.max(2, Math.floor(6000 / perms.length)); // keep it to a few thousand simulated fights
      for (const p of perms) {
        const sim = simulateGym(foes, healed, p.concat(down), limit, true);
        if (sim) all.push({ key: keyOf(sim), order: p.concat(down), lead: p[0], sim });
      }
      // Pick from scored orders: the best, unless the tower carry should lead (or stay safe).
      const choose = list => {
        let best = null, bestCarry = null, safeCarry = null;
        for (const c of list) {
          if (!best || c.key > best.key + 1e-9) best = c;
          if (carryLead >= 0 && c.lead === carryLead && (!bestCarry || c.key > bestCarry.key + 1e-9)) bestCarry = c;
          if (keepCarryAlive && carryLead >= 0 && (c.sim.alive?.[carryLead] ?? 0) >= 0.5 && (!safeCarry || c.key > safeCarry.key + 1e-9)) safeCarry = c;
        }
        // Tower: the carry leads. The bot's own simulation leaves out most relics, passives and item effects, all
        // built around the carry, so it underrates it; only a clear predicted loss with the carry in front, while
        // another lead clearly wins, moves it back.
        if (bestCarry && best) {
          const w = x => (x.sim.wonShare != null ? x.sim.wonShare : x.sim.won ? 1 : 0);
          if (!(w(bestCarry) < 0.4 && w(best) - w(bestCarry) > 0.4)) best = bestCarry;
          // Trainers and wild fights (not bosses): a fainted carry misses the levels, so if it would go down while
          // leading and another order wins just as often with it still standing, use that one.
          if (safeCarry && best === bestCarry && (bestCarry.sim.alive?.[carryLead] ?? 1) < 0.5 && w(safeCarry) >= w(bestCarry) - 0.02) best = safeCarry;
        }
        return best;
      };
      let best = choose(all);
      // The game's own engine on the most promising orders (it is exact but slower): the top 3, the best two with
      // the carry in front, and the safest one for the carry.
      if (best && gameSimReady()) {
        const byKey = all.slice().sort((a, z) => z.key - a.key);
        const pickSet = new Map();
        const add = c => { if (c) pickSet.set(c.order.join(","), c); };
        byKey.slice(0, 3).forEach(add);
        byKey.filter(c => c.lead === carryLead).slice(0, 2).forEach(add);
        add(byKey.find(c => carryLead >= 0 && (c.sim.alive?.[carryLead] ?? 0) >= 0.5));
        add(best);
        const rescored = [];
        for (const c of pickSet.values()) {
          const g = gameSim(foes, healed, c.order);
          if (!g) { rescored.length = 0; break; }
          rescored.push({ ...c, sim: { ...g, botP: c.sim.p }, key: keyOf(g) });
        }
        if (rescored.length) best = choose(rescored);
      }
      if (best) return { order: best.order, sim: best.sim, simulated: true };
    }
    if (carryLead >= 0) { greedy.splice(greedy.indexOf(carryLead), 1); greedy.unshift(carryLead); }
    const order = greedy.concat(down);
    return { order, sim: null, simulated: false, quality: orderQuality(order, score) };
  }
  // Elite Four: the fights come back to back with no heal, so an order is judged on the whole run that is
  // left (this fight, then each later one with the HP that is left over), not just on this fight.
  // Later fights reuse the same order, minus whoever fainted. Score: fights won in a row, then HP left.
  function gauntletOrder(fights) {
    const team = (state.team || []).filter(Boolean);
    if (!fights.length || team.length < 2 || !fights.every(f => f.every(x => x.baseStats))) return null;
    const alive = team.map((m, i) => i).filter(i => team[i].currentHp > 0);
    const down = team.map((m, i) => i).filter(i => !alive.includes(i));
    const run = order => {
      let hp = team.map(m => Math.max(0, m.currentHp || 0)), wins = 0, first = null;
      for (const foes of fights) {
        const sim = simOnce(foes, false, order, hp);
        if (!first) first = sim;
        if (!sim || !sim.won) return { key: wins * 10 + (sim ? sim.p : 0), first, wins };
        wins++; hp = sim.hpLeft;
      }
      const left = hp.reduce((t, h, i) => t + h / (team[i].maxHp || 1), 0) / team.length;
      return { key: wins * 10 + 1 + left, first, wins };
    };
    let best = null;
    for (const p of permutations(alive)) {
      const order = p.concat(down), r = run(order);
      if (!best || r.key > best.key + 1e-9) best = { ...r, order };
    }
    return best;
  }
  // Later slots matter less: the lead fights most, the next one only if the lead falls, and so on.
  function orderQuality(order, score) { return order.reduce((q, i, k) => q + score(i) / Math.pow(2, k), 0); }
  // Rearrange the team to this order with the game's own swap (lead <-> slot n), as dragging would.
  function applyOrder(order) {
    if (typeof swapPartyLeadWith !== "function") return false;
    const want = order.map(i => state.team[i]);
    let moved = false;
    for (let p = want.length - 1; p >= 1; p--) {
      if (state.team[p] === want[p]) continue;
      const at = state.team.indexOf(want[p]);
      if (at > 0) swapPartyLeadWith(at); // bring it to the front...
      swapPartyLeadWith(p);              // ...then into its slot
      moved = true;
    }
    return moved;
  }
  // ---- Held items: give each Pokemon the item that does the most against these foes ----
  // The game's own move picker says which move a Pokemon would use holding each item (Metronome switches a
  // dual type to its other type, type boosters make it use that type when it can), then the item's damage
  // and bulk effect apply on top. Every way of sharing the held items among the living team is tried,
  // weighting the lead most. Lucky Egg and Mega Stones stay where they are.
  const FIXED_ITEM = id => /mega|lucky_egg|_stone$/.test(String(id || ""));
  function moveHolding(m, item) {
    try {
      if (typeof getBestMove === "function") {
        const shift = typeof moveTypeShiftOf === "function" ? moveTypeShiftOf(m) : undefined;
        const mv = getBestMove(m.types || ["Normal"], m.baseStats, m.speciesId, tierOf(m), item || null, shift);
        if (mv && Number(mv.power) > 0) return mv;
      }
    } catch (_) {}
    try { return getMoveForPokemon(m); } catch (_) { return null; }
  }
  // Held items paired with our relics and passives (traits), as a multiplier on what the item gives:
  //   Scope Lens   + Dark passive (crit chance) and crit relics (they trigger on crits)
  //   King's Rock  + Electric passive (extra attacks = more flinch rolls)
  //   Shell Bell   + Grass passive and healing relics (healing on damage dealt stacks)
  //   Leftovers    + Normal passive (it heals a share of max HP, and Normal raises max HP) and heal relics
  //   Quick Claw, Choice Scarf: half as useful once the party gets Speed (Flying / Ground passive, Speed relics)
  //   Lagging Tail: much worse with Speed relics or the Flying passive (moving last wastes them)
  // The item check before every fight (arrangeItemsFor) uses these, so items move when a new relic or passive
  // arrives.
  const CRIT_RELICS = ["crit_boost", "crit_lifesteal", "crit_overflow", "crit_flinch"];
  const HEAL_RELICS = ["lifesteal", "heal_boost", "crit_lifesteal"];
  function itemSynergies() {
    const s = {};
    try {
      const t = teamTraitTiers(), ids = new Set((state.passives || []).map(p => p && p.id));
      const lvl = k => t[k] || 0, has = a => a.filter(x => ids.has(x)).length;
      const up = (k, base, per) => lvl(k) ? base + per * lvl(k) : 0;
      s.scope_lens = Math.min(2, 1 + up("Dark", 0.2, 0.1) + 0.25 * has(CRIT_RELICS));
      s.kings_rock = Math.min(1.8, 1 + up("Electric", 0.2, 0.1));
      s.shell_bell = Math.min(1.8, 1 + up("Grass", 0.15, 0.05) + 0.2 * has(HEAL_RELICS));
      s.leftovers = Math.min(1.6, 1 + up("Normal", 0.05, 0.1) + 0.15 * has(["heal_boost"]));
      if (lvl("Flying") || lvl("Ground") || has(["speed_start", "lead_speed"])) s.quick_claw = s.choice_scarf = 0.5;
      if (lvl("Flying") || [...ids].some(x => SPEED_RELICS.has(x))) s.lagging_tail = 0.3;
    } catch (_) {}
    return s;
  }
  function holdValue(m, item, foes) {
    const mv = moveHolding(m, item);
    let off = 1, def = 1;
    const b = window.__pokelikeBrain;
    if (item && b && typeof b.heldEffect === "function") {
      const e = b.heldEffect(item.id, { moveType: mv && mv.type, types: m.types || [], special: !!(mv && mv.isSpecial), dual: (m.types || []).length > 1, syn: itemSynergies() });
      off = e.off || 1; def = e.def || 1;
      if (item.id === "metronome") off = 1.2; // its type switch is already in the move above
    }
    return strengthVs(m, foes, mv) * off * def;
  }
  function arrangeItemsFor(foes, label) {
    if (!foes || !foes.length || !foes.some(f => f.types && f.types.length)) return false; // only when we know their types
    const team = (state.team || []).filter(Boolean);
    const slots = team.map((m, i) => i).filter(i => team[i].currentHp > 0 && !FIXED_ITEM(team[i].heldItem?.id));
    const items = slots.map(i => team[i].heldItem).filter(Boolean);
    if (!items.length || slots.length < 2) return false;
    // Slot order = battle order, so the lead counts most. In the tower the carry fights most of every battle,
    // so it counts fully wherever it stands.
    const carry = isTower() ? towerCarry() : null;
    const weight = (k, i) => (carry && team[i] === carry ? 1 : 1 / Math.pow(2, k));
    const cache = new Map();
    const val = (i, it) => { const key = i + ":" + (it ? it.id : "-"); if (!cache.has(key)) cache.set(key, holdValue(team[i], it, foes)); return cache.get(key); };
    // A tiny cost per moved item: an item that helps no one (Sharp Beak with no Flying move left to boost)
    // stays where it was instead of landing on whoever ends up with it.
    const cur = slots.map(i => team[i].heldItem || null);
    const moved = assign => assign.reduce((n, it, k) => n + ((it ? it.id : null) !== (cur[k] ? cur[k].id : null) ? 1 : 0), 0);
    const raw = assign => slots.reduce((s, i, k) => s + weight(k, i) * val(i, assign[k]), 0);
    const base = Math.max(raw(cur), 1e-6);
    const total = assign => raw(assign) - 0.002 * base * moved(assign);
    const pool = items.concat(Array(slots.length - items.length).fill(null));
    let best = null;
    for (const p of permutations(pool.map((_, k) => k))) {
      const assign = p.map(k => pool[k]);
      const v = total(assign);
      if (!best || v > best.v + 1e-9) best = { v, assign };
    }
    const now = total(cur);
    if (!best || best.v <= now * 1.05) return false;
    slots.forEach((i, k) => { team[i].heldItem = best.assign[k]; try { if (typeof syncMegaForm === "function") syncMegaForm(team[i]); } catch (_) {} });
    try { if (typeof saveRun === "function") saveRun(); } catch (_) {}
    try { if (typeof renderItemBadges === "function") renderItemBadges(state.items); } catch (_) {}
    try { if (typeof renderTeamBar === "function") renderTeamBar(state.team); } catch (_) {}
    try { if (typeof refreshTraitPanel === "function") refreshTraitPanel(); } catch (_) {}
    console.log(`[Pokelike Bot] items for ${label}: ` + slots.map((i, k) => `${team[i].name} @${best.assign[k] ? best.assign[k].name || best.assign[k].id : "-"}`).join(", ") + ` (+${Math.round((best.v / Math.max(now, 1e-6) - 1) * 100)}%)`);
    return true;
  }
  // Choose and apply the best order against these foes if it is clearly better than the current one.
  function arrangeFor(foes, label) {
    const team = (state.team || []).filter(Boolean);
    if (!foes || team.length < 2) return false;
    const best = bestOrder(foes, false, isTower() && !/gym|elite/i.test(label || ""));
    if (!best) return false;
    const cur = team.map((m, i) => i);
    if (best.order.every((i, k) => i === cur[k])) return false;
    let better;
    if (best.simulated) {
      const now = simulateGym(foes, false, cur);
      const won = x => (x.wonShare != null ? x.wonShare : x.won ? 1 : 0);
      better = !now || won(best.sim) > won(now) + 0.02 || best.sim.margin > now.margin + 0.03;
    } else {
      const hp = m => (m.maxHp ? Math.max(0, m.currentHp) / m.maxHp : 1);
      const score = i => strengthVs(team[i], foes) * (0.4 + 0.6 * hp(team[i]));
      better = orderQuality(best.order, score) > orderQuality(cur.filter(i => team[i].currentHp > 0).concat(cur.filter(i => !(team[i].currentHp > 0))), score) * 1.03;
    }
    if (!better) return false;
    const names = best.order.map(i => team[i].name);
    if (!applyOrder(best.order)) return false;
    console.log(`[Pokelike Bot] order for ${label}: ${names.join(" > ")}${best.sim ? ` (sim: ${best.sim.ours.join(", ")})` : ""}`);
    return true;
  }

  // The teams to simulate against. A trainer's candidate list (every species it could bring) is not its team:
  // it fields `count` of them, so each possible team is played out (an even sample when there are many).
  function foeTeams(foes, limit) {
    const k = foes.count;
    if (!(k > 0) || foes.length <= k) return [foes];
    const all = [];
    const pick = (start, cur) => {
      if (all.length > 400) return;
      if (cur.length === k) { all.push(cur.slice()); return; }
      for (let i = start; i < foes.length; i++) { cur.push(foes[i]); pick(i + 1, cur); cur.pop(); }
    };
    pick(0, []);
    const max = Math.max(2, limit || 20);
    if (all.length <= max) return all;
    const step = all.length / max;
    return Array.from({ length: max }, (_, i) => all[Math.floor(i * step)]);
  }
  // botOnly: the bot's own simulation only (bestOrder scores every order with it, then checks the best few with
  // the game's engine). Otherwise a given order is played by the game's engine when it can be.
  function simulateGym(foes, healed, order, limit, botOnly) {
    if (!foes || !foes.length) return null;
    if (!order) { const best = bestOrder(foes, healed); return best ? best.sim : null; }
    if (!botOnly) { const g = gameSim(foes, healed, order); if (g) return g; }
    const teams = foeTeams(foes, limit);
    // alive[i]: share of simulated fights member i comes out of standing (fainted members miss the levels).
    if (teams.length === 1) { const one = simOnce(teams[0], healed, order); if (one) one.alive = (one.hpLeft || []).map(h => (h > 0 ? 1 : 0)); return one; }
    const sims = teams.map(t => simOnce(t, healed, order)).filter(Boolean);
    if (!sims.length) return null;
    const avg = f => sims.reduce((a, x) => a + f(x), 0) / sims.length;
    const worst = sims.reduce((a, x) => (x.margin < a.margin ? x : a), sims[0]);
    const alive = (sims[0].hpLeft || []).map((_, i) => avg(x => ((x.hpLeft || [])[i] > 0 ? 1 : 0)));
    return { p: avg(x => x.p), won: avg(x => (x.won ? 1 : 0)) >= 0.5, wonShare: avg(x => (x.won ? 1 : 0)), margin: avg(x => x.margin), ours: worst.ours, theirs: worst.theirs, teams: sims.length, alive };
  }
  // ---- The game's own battle engine ----
  // runBattle(ourTeam, theirTeam, bag, theirItems, null, traitsConfig, relics) plays a whole fight and returns
  // { playerWon, pTeam, eTeam, ... } without touching the screen or the save. It uses the run's seeded random
  // numbers, so (like the game's own _slpFight) the generator state is saved with getRngSeed() and put back with
  // seedRng() afterwards: simulating never changes the run's luck. Teams are deep copies (the engine writes
  // run-long stat changes through _runOrigin, which then points at the copy). Off during a battle screen, and
  // for the rest of the session after any error; the bot's own simulation is the fallback.
  let gameSimOff = false;
  const gameSimCache = new Map();
  function gameSimReady() {
    return !gameSimOff && typeof runBattle === "function" && typeof buildTraitsConfig === "function" && typeof computeTraitTiers === "function"
      && typeof getRngSeed === "function" && typeof seedRng === "function" && screenId() !== "battle-screen";
  }
  function cloneMon(m) {
    const src = { ...m }; delete src._runOrigin;
    try { return structuredClone(src); } catch (_) {}
    try { return JSON.parse(JSON.stringify(src)); } catch (_) { return { ...src, stages: undefined }; }
  }
  // A copy of m at `add` more levels (stats come from level in the game's battle code; max HP is scaled by the
  // game's calcHp ratio so HP buffs and mutations carry over, and HP keeps its share).
  function shiftLevel(m, add) {
    const c = cloneMon(m);
    const lv = Math.max(1, (m.level || 1) + add);
    const hp = (b, l) => (typeof calcHp === "function" ? calcHp(b, l) : Math.floor(((b || 50) * l) / 50) + l + 10);
    const base = m.baseStats?.hp;
    const ratio = hp(base, lv) / Math.max(1, hp(base, m.level || 1));
    const share = (m.currentHp ?? m.maxHp) / Math.max(1, m.maxHp || 1);
    c.level = lv;
    if (m.maxHp) { c.maxHp = Math.max(1, Math.round(m.maxHp * ratio)); c.currentHp = Math.max(0, Math.round(c.maxHp * share)); if ((m.currentHp || 0) > 0 && c.currentHp < 1) c.currentHp = 1; }
    return c;
  }
  // Route planning in the tower: the next boss played on the game's engine with our team some levels higher
  // (0..24), so the planner knows what each level is worth against this boss (Aaron at -6 levels: 4% -> ~60%).
  const LEVEL_CURVE_STEPS = [0, 2, 4, 6, 8, 11, 14, 18, 24];
  let bossCurveCache = null;
  function engineBossCurve() {
    if (!isTower() || !gameSimReady()) return null;
    const g = nextGym(), foes = g && g.team && g.team.length ? g.team : null;
    if (!foes || !foes.every(f => f.baseStats)) return null;
    const ck = JSON.stringify([foes.map(f => [f.speciesId, f.level]), (state.team || []).map(m => m && [m.speciesId, m.level, m.heldItem?.id]), (state.passives || []).map(p => p.id)]);
    if (bossCurveCache && bossCurveCache.ck === ck) return bossCurveCache.pts;
    const order = bestOrder(foes, true)?.order;
    if (!order) return null;
    const pts = [];
    for (const add of LEVEL_CURVE_STEPS) {
      const x = gameSim(foes, true, order, g.trainer || foes.trainer, { levelAdd: add });
      if (!x) return null;
      pts.push([add, x.p]);
      if (x.wonShare === 1 && add > 0) break; // won every run: more levels can't show more
    }
    bossCurveCache = { ck, pts };
    return pts;
  }
  // Passives in the same currency as levels: on the game's engine, the next boss fight at the level where it is
  // closest to a coin flip (from the curve), with one more level of each passive. Gain in logit of the win chance,
  // so route planning can set a catch (a passive) against a trainer (levels) directly.
  let passiveGainCache = null;
  function enginePassiveGains() {
    const curve = engineBossCurve();
    if (!curve) return null;
    const g = nextGym(), foes = g.team;
    const ck = JSON.stringify([bossCurveCache && bossCurveCache.ck, curve]);
    if (passiveGainCache && passiveGainCache.ck === ck) return passiveGainCache.gains;
    const at = curve.reduce((a, x) => (Math.abs(x[1] - 0.5) < Math.abs(a[1] - 0.5) ? x : a), curve[0])[0];
    const order = bestOrder(foes, true)?.order;
    if (!order) return null;
    const lg = p => { const q = Math.min(Math.max(p, 1e-3), 1 - 1e-3); return Math.log(q / (1 - q)); };
    const tr = g.trainer || foes.trainer;
    const base = gameSim(foes, true, order, tr, { levelAdd: at });
    if (!base) return null;
    const gains = {};
    for (const t of Object.keys(TRAIT_W)) {
      if (t === "Bug") continue; // Bug gives levels after fights: not in one fight
      const x = gameSim(foes, true, order, tr, { levelAdd: at, tierAdd: { [t]: 1 } });
      if (x) gains[t] = Math.max(0, lg(x.p) - lg(base.p));
    }
    passiveGainCache = { ck, gains, at };
    return gains;
  }
  // A catch node in boss-logit units: the expected passive gain of the best type it can bring (a catch that
  // completes a pair turns a level on; one that starts a pair counts a third), offers as in towerCatchNodeValue.
  function engineCatchNodeZ(catchesBefore) {
    const gains = enginePassiveGains();
    if (!gains) return null;
    const c = teamTypeCounts(state.team);
    const vals = Object.entries(gains).map(([t, z]) => (((c[t] || 0) + 1) % 2 === 0 ? z : z / 3)).sort((a, b) => b - a);
    const p = 1 - Math.pow(1 - 1 / 12, 9);
    let ev = 0, miss = 1;
    for (const v of vals) { ev += miss * p * v; miss *= 1 - p; }
    const full = (state.team || []).length >= 6 ? 0.35 : 1;
    const done = Object.values(state.map?.nodes || {}).filter(n => n && n.visited && n.type === "catch").length;
    return ev * full * Math.pow(0.5, (catchesBefore || 0) + done);
  }
  // Win chance at `lv` more levels, read off the curve (straight lines between the points, in logit).
  function curveAt(pts, lv) {
    if (!pts || !pts.length) return null;
    const lg = p => { const q = Math.min(Math.max(p, 1e-4), 1 - 1e-4); return Math.log(q / (1 - q)); };
    if (lv <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) {
      const [x0, p0] = pts[i - 1], [x1, p1] = pts[i];
      if (lv <= x1) { const t = (lv - x0) / (x1 - x0); const z = lg(p0) + t * (lg(p1) - lg(p0)); return 1 / (1 + Math.exp(-z)); }
    }
    return pts[pts.length - 1][1];
  }
  // A boss team's passives, as the game sets them (runEndlessTrainerFight): all traits at one level, a fixed set,
  // a copy of ours, or from its types plus a trainer bonus; then overrides and a cap.
  function bossTraitTiers(foes, tr) {
    const t = tr || {};
    let q;
    if (t.allTraits != null && typeof TRAIT_DESCRIPTIONS !== "undefined") q = Object.fromEntries(Object.keys(TRAIT_DESCRIPTIONS).map(k => [k, t.allTraits]));
    else if (t.specificTraits) q = { ...t.specificTraits };
    else if (t.copyPlayerTraits && typeof computeMirroredTraits === "function") q = computeMirroredTraits(computeTraitTiers(state.team || [], 0, state.passives || [], foes), computeTraitTiers(foes, 0), t.copyPlayerTraitsBonus ?? 1);
    else q = computeTraitTiers(foes, t.traitBonus ?? 0);
    q = q || {};
    if (t.traitOverrides) { q = { ...q, ...t.traitOverrides }; for (const [k, v] of Object.entries(t.traitOverrides)) if (!v) delete q[k]; }
    if (t.maxTraitTier) for (const k of Object.keys(q)) if (q[k] > t.maxTraitTier) q[k] = t.maxTraitTier;
    return q;
  }
  // Fights per estimate (pokelikeBotSimRuns, 4-200; default 12). More is steadier and slower.
  const GAME_SIM_RUNS_DEFAULT = 12;
  function gameSimRuns() {
    const v = Number(localStorage.getItem("pokelikeBotSimRuns"));
    return localStorage.getItem("pokelikeBotSimRuns") != null && isFinite(v) && v > 0 ? Math.max(4, Math.min(200, Math.round(v))) : GAME_SIM_RUNS_DEFAULT;
  }
  // opts.passives: play it with this relic list instead of ours (to measure what a relic does).
  // Each of the 12 runs uses a fixed seed, so two calls differ only by what was changed (paired comparison).
  function gameSim(foes, healed, order, trainer, opts = {}) {
    if (!gameSimReady() || !foes || !foes.length || !foes.every(f => f.baseStats)) return null;
    const team = (opts.team || state.team || []).filter(Boolean);
    if (!team.length) return null;
    const passives = opts.passives || state.passives || [];
    // The boss's passives and slot types are part of the fight: two bosses with the same species and levels but
    // another trait bonus are different fights.
    let enemyTiers = null;
    try { enemyTiers = bossTraitTiers(foes, trainer || foes.trainer); } catch (_) { enemyTiers = null; }
    const key = JSON.stringify([order, healed, team.map(m => [m.speciesId, m.level, m.currentHp, m.heldItem?.id, m.moveTier, m.types, m.tmMove || null]), foes.map(f => [f.speciesId, f.level, f.heldItem?.id, f.currentHp, f.types, f.baseStats, f._megaAbility || null, !!f._hiddenAbility]), enemyTiers, passives.map(p => p.id), opts.tierAdd || null, opts.levelAdd || 0, gameSimRuns()]);
    if (gameSimCache.has(key)) return gameSimCache.get(key);
    let saved = null;
    try { saved = getRngSeed(); } catch (_) {}
    if (saved == null) return null; // without a way to put the generator back, don't touch it
    let wins = 0, margin = 0, last = null;
    const aliveN = team.map(() => 0);
    try {
      if (!enemyTiers) enemyTiers = bossTraitTiers(foes, trainer || foes.trainer);
      const runs = gameSimRuns();
      for (let r = 0; r < runs; r++) {
        const mine = order.map(i => { const c = opts.levelAdd ? shiftLevel(team[i], opts.levelAdd) : cloneMon(team[i]); if (healed) c.currentHp = c.maxHp; return c; });
        const theirs = foes.map(cloneMon);
        const ourTiers = computeTraitTiers(team, 0, passives, theirs) || {};
        for (const [t, n] of Object.entries(opts.tierAdd || {})) ourTiers[t] = Math.max(0, Math.min(12, (ourTiers[t] || 0) + n));
        const cfg = buildTraitsConfig(ourTiers, enemyTiers, [...passives, ...(state.runBuffs || [])]);
        seedRng((Math.imul(r + 1, 2654435761) ^ 0x5bd1e995) >>> 0);
        const res = runBattle(mine, theirs, (state.items || []).map(x => ({ ...x })), [], null, cfg, passives);
        if (!res || !Array.isArray(res.pTeam)) throw new Error("runBattle returned no teams");
        if (res.playerWon) wins++;
        res.pTeam.forEach((m, k) => { if (m && m.currentHp > 0 && order[k] != null) aliveN[order[k]]++; });
        const share = arr => arr.reduce((t, m) => t + Math.max(0, m.currentHp || 0) / Math.max(1, m.maxHp || 1), 0) / Math.max(1, arr.length);
        margin += share(res.pTeam) - share(res.eTeam || []);
        last = res;
      }
    } catch (e) {
      gameSimOff = true;
      console.warn("[Pokelike Bot] the game's battle engine could not be used, back to the bot's own simulation:", e);
      return null;
    } finally {
      try { seedRng(saved); } catch (_) {}
    }
    const n = gameSimRuns(), wonShare = wins / n;
    // Smoothed so 12/12 wins reads as about 96%, not certain.
    const out = { p: (wins + 0.5) / (n + 1), won: wonShare >= 0.5, wonShare, margin: margin / n, alive: aliveN.map(a => a / n), game: true,
      ours: (last?.pTeam || []).map(m => `${m.name} ${Math.max(0, Math.round(100 * (m.currentHp || 0) / Math.max(1, m.maxHp || 1)))}%`),
      theirs: (last?.eTeam || []).map(m => `${m.name} ${Math.max(0, Math.round(100 * (m.currentHp || 0) / Math.max(1, m.maxHp || 1)))}%`) };
    if (gameSimCache.size > 300) gameSimCache.clear();
    gameSimCache.set(key, out);
    return out;
  }
  // Learned handicap: extra levels for foes the simulation keeps underrating. Per boss team (keyed by its
  // last Pokemon, e.g. Morty's "Gengar@45") and a small one for every fight. Raised by losses the
  // simulation called wins, lowered by wins it called losses.
  const HANDICAP_KEY = "pokelikeBotHandicap";
  let handicap = (() => { try { return JSON.parse(localStorage.getItem(HANDICAP_KEY)) || {}; } catch (_) { return {}; } })();
  const aceKey = foes => { const f = foes && foes[foes.length - 1]; return f ? `${f.name}@${f.level}` : ""; };
  function handicapFor(foes) { return (handicap["*"] || 0) + (handicap[aceKey(foes)] || 0); }
  function learnHandicap(foes, boss, simP, won) {
    if (simP == null) return;
    const k = aceKey(foes), g = handicap["*"] || 0, h = handicap[k] || 0;
    if (boss) {
      if (!won && simP > 0.4) handicap[k] = Math.min(30, h + 3 + Math.round(8 * (simP - 0.4)));
      else if (won && simP < 0.5) handicap[k] = Math.max(0, h - 2);
      else if (won) handicap[k] = Math.max(0, h - 0.5);
    }
    if (!won && simP > 0.7) handicap["*"] = Math.min(8, g + 0.6);
    else if (won && simP < 0.4) handicap["*"] = Math.max(0, g - 0.3);
    else if (won) handicap["*"] = Math.max(0, g - 0.01);
    try { localStorage.setItem(HANDICAP_KEY, JSON.stringify(handicap)); } catch (_) {}
    console.log(`[Pokelike Bot] handicap now: all fights +${(handicap["*"] || 0).toFixed(1)} lv${boss ? `, ${k} +${(handicap[k] || 0).toFixed(1)} lv` : ""}`);
  }
  window.__pokelikeHandicap = { get: () => ({ ...handicap }), reset: () => { handicap = {}; localStorage.removeItem(HANDICAP_KEY); } };
  // Passives (traits) in the simulation, tower only: both sides have them (the game gives a boss team traits from
  // its types, like ours: six Electric Rotoms = Electric level 3). Rough multipliers from the trait descriptions:
  //   off   damage dealt          def   damage taken is divided by it      hp   max HP
  //   spd   our speed             foeOff / foeSpd: applied to the other side (Fairy: their ATK down; Ground: Speed)
  function traitMods(t) {
    const L = k => Math.min(12, t && t[k] || 0);
    const stage = n => 1 + 0.3 * Math.min(10, n); // the game's stageMultiplier: +30% a stage (-n: 1 / (1 + 0.3n))
    const elec = L("Electric") <= 4 ? 0.2 * L("Electric") : 1 + 0.2 * (L("Electric") - 4);
    const crit = Math.min(1, 0.0625 + 0.25 * L("Dark"));
    const off = (1 + elec) * stage(L("Fire")) * (1 + 0.5 * (crit - 0.0625)) * (1 + 0.15 * L("Dragon")) * (1 + 0.1 * L("Poison"))
      * Math.min(1.5, 1 + 0.15 * L("Ghost")) * (1 + 0.1 * L("Psychic")) * (1 + 0.08 * L("Ice")) * (1 + 0.05 * L("Water"));
    const def = 1 / Math.max(0.1, 1 - 0.15 * L("Steel")) * (1 + 0.1 * L("Grass")) * (1 + 0.15 * L("Water")) * (1 + 0.1 * L("Rock")) * (1 + 0.06 * L("Ice"));
    return { off, def, hp: 1 + 0.25 * L("Normal"), spd: stage(L("Flying")), foeOff: 1 / stage(L("Fairy")), foeSpd: 1 / stage(L("Ground")) };
  }
  const NO_TRAITS = { off: 1, def: 1, hp: 1, spd: 1, foeOff: 1, foeSpd: 1 };
  function foeTraitTiers(foes) {
    try { if (typeof computeTraitTiers === "function") { const t = computeTraitTiers(foes, 0); if (t && typeof t === "object") return t; } } catch (_) {}
    const c = teamTypeCounts(foes), t = {};
    for (const k in c) t[k] = Math.floor(c[k] / 2);
    return t;
  }
  // hpNow (optional): HP per team index to start from, for chaining fights with no heal in between.
  function simOnce(foes, healed, order, hpNow) {
    if (!foes || !foes.length) return null;
    foes = foes.map(f => (f.baseStats ? f : { ...f, baseStats: DEFAULT_BS, types: f.types && f.types.length ? f.types : ["Normal"] }));
    const team = (state.team || []).filter(Boolean);
    const syn = itemSynergies();
    const startHp = (m, i) => (hpNow ? hpNow[i] : healed ? (m.maxHp || hpAt((m.baseStats || {}).hp, m.level)) : Math.max(0, m.currentHp || 0));
    const ours = order.filter(i => team[i] && startHp(team[i], i) > 0).map(i => {
      const m = team[i], bs = m.baseStats || {};
      const max = m.maxHp || hpAt(bs.hp, m.level);
      const mv = simMove(m);
      return { idx: i, name: m.name, level: m.level, types: m.types || [], bs, mv, it: simItem(m, mv, syn), hp: startHp(m, i), max };
    });
    const tw = isTower();
    const usT = tw ? traitMods(teamTraitTiers()) : NO_TRAITS, themT = tw ? traitMods(foeTraitTiers(foes)) : NO_TRAITS;
    for (const o of ours) { o.tr = usT; o.foe = themT; o.hp *= usT.hp; o.max *= usT.hp; }
    const extra = handicapFor(foes);
    const theirs = foes.map(f => {
      const bs = { ...f.baseStats, spdef: f.baseStats.spdef || f.baseStats.special };
      const lv = f.level + extra;
      const max = hpAt(bs.hp, lv);
      const mv = foeMove(f);
      return { name: f.name, level: lv, types: f.types || [], bs, mv, it: simItem(f, mv), tr: themT, foe: usT, hp: max * themT.hp, max: max * themT.hp };
    });
    if (!ours.length) return { p: 0, won: false, margin: -1, hpLeft: team.map(() => 0), ours: [], theirs: theirs.map(t => t.name) };
    let i = 0, j = 0, turns = 0;
    while (i < ours.length && j < theirs.length && turns++ < 500) {
      const a = ours[i], d = theirs[j];
      const aFirst = statAt(a.bs.speed, a.level) * usT.spd * themT.foeSpd >= statAt(d.bs.speed, d.level) * themT.spd * usT.foeSpd;
      const order2 = aFirst ? [[a, d], [d, a]] : [[d, a], [a, d]];
      for (const [x, y] of order2) {
        if (x.hp <= 0 || y.hp <= 0) continue;
        y.hp -= Math.max(1, hitDamage(x, y, x.mv));
      }
      if (a.hp <= 0) i++;
      if (d.hp <= 0) j++;
    }
    const left = arr => arr.reduce((t, x) => t + Math.max(0, x.hp) / x.max, 0) / arr.length;
    const margin = left(ours) * (ours.length / Math.max(team.length, 1)) - left(theirs);
    // Fights are noisy (crits, misses, statuses): a narrow simulated win is far from certain.
    const p = 1 / (1 + Math.exp(-8 * (margin + (j >= theirs.length ? 0.05 : -0.05))));
    const hpLeft = team.map((m, i) => (hpNow ? hpNow[i] : startHp(m, i)));
    for (const o of ours) hpLeft[o.idx] = Math.max(0, o.hp) / usT.hp; // back to real HP (Normal passive is per fight)
    return { p, won: j >= theirs.length, margin, hpLeft, ours: ours.map(o => `${o.name} ${Math.max(0, Math.round(100 * o.hp / o.max))}%`), theirs: theirs.map(t => `${t.name} ${Math.max(0, Math.round(100 * t.hp / t.max))}%`) };
  }

  // Is there an unvisited Pokemon Center reachable from this node (before the gym)?
  function centerAhead(id) {
    const map = state.map;
    if (!map || !map.nodes || !Array.isArray(map.edges)) return false;
    const seen = new Set([id]), queue = [id];
    while (queue.length) {
      const cur = queue.shift();
      for (const e of map.edges) {
        if (e.from !== cur || seen.has(e.to)) continue;
        seen.add(e.to);
        const node = map.nodes[e.to];
        if (!node || node.type === "boss") continue;
        if (node.type === "pokecenter" && !node.visited) return true;
        queue.push(e.to);
      }
    }
    return false;
  }

  // Most levels still to be had on the way to the gym after this node: the best path's sum of expected level
  // gains (trainers give the most). Paths with more fights ahead beat paths of items and catches.
  function levelsAhead(id, b) {
    const map = state.map;
    if (!map || !map.nodes || !Array.isArray(map.edges)) return 0;
    const memo = {};
    const best = cur => {
      if (cur in memo) return memo[cur];
      memo[cur] = 0;
      let m = 0;
      for (const e of map.edges) {
        if (e.from !== cur) continue;
        const node = map.nodes[e.to];
        if (!node || node.type === "boss") continue;
        m = Math.max(m, b.expectedLevels(node.type === "question" ? "question" : node.type) + best(e.to));
      }
      return (memo[cur] = m);
    };
    return best(id);
  }

  // Saved route log (last 400 choices), so a run's path can be reviewed afterwards.
  const ROUTES_KEY = "pokelikeBotRoutes";
  function logRoute(ctx, options, chosen, why) {
    try {
      const pct = v => (v == null ? null : Math.round(v * 100));
      const nodeInfo = n => {
        const o = { id: n.id, type: n.type };
        if (n.type === "trainer") {
          o.trainer = n.trainerSprite || "aceTrainer";
          const ty = trainerTypes(n); if (ty) o.trainerTypes = ty;
          const lv = enemyLevelFor(n); if (lv) o.level = lv;
          const c = trainerCandidates(n, lv || 5); if (c) o.couldBring = c.anyone ? "any species" : c.map(f => f.name);
        }
        if (n.type === "battle") { const lv = enemyLevelFor(n); if (lv) o.level = lv; }
        if (n.type === "boss") { const f = nodeFoes(n, window.__pokelikeBrain); if (f && f.length) o.level = Math.max(...f.map(x => x.level || 0)); }
        return o;
      };
      const entry = {
        t: new Date().toISOString(), run: state.runSeed, map: state.currentMap, badges: state.badges, why,
        team: (state.team || []).filter(Boolean).map(m => `${m.name} Lv${m.level} ${m.maxHp ? Math.round(Math.max(0, m.currentHp) / m.maxHp * 100) : "?"}%${m.heldItem ? " @" + (m.heldItem.name || m.heldItem.id) : ""}`),
        gymWin: pct(ctx.pBoss), gymWinHealed: pct(ctx.pBossHealed), hp: pct(ctx.hpMean), fainted: ctx.fainted,
        options: options.map(o => ({ ...nodeInfo(o.n), score: o.score != null ? +o.score.toFixed(1) : undefined, win: pct(o.pWin) ?? undefined, toCenter: o.toCenter || undefined, levelsAhead: o.ahead != null ? +o.ahead.toFixed(1) : undefined,
          ...(o.plan ? { badge: Math.round(o.plan.surv * o.plan.pBoss * 100), reachGym: Math.round(o.plan.surv * 100), gymWinThen: Math.round(o.plan.pBoss * 100), path: o.plan.path.join(">") } : {}) })),
        chose: chosen.id
      };
      const list = JSON.parse(localStorage.getItem(ROUTES_KEY) || "[]");
      list.push(entry);
      localStorage.setItem(ROUTES_KEY, JSON.stringify(list.slice(-400)));
    } catch (_) {}
  }

  // Careful win chance for a fight node with the team as it is now: the learned model, capped by the fight
  // simulation when the foes' stats are known. A "?" is planned as a possible trainer.
  // Legendaries hit far harder than their stats suggest (a Lv47 Mewtwo wiped a Lv48-72 team with its lead
  // fainted, at an estimated 88%), so their loss chance is counted ~2.5x. A strong, healthy team still takes
  // them: a win adds the legendary to the team (see planRoute).
  const LEGENDARY_POW = 2.5;
  // Getting through Silver is worth 0.6 of a badge on top of his levels and heal: runs that miss him fall
  // behind on levels for every gym after. With this the bot fights him whenever it wins about 60%+ of the time.
  const SILVER_GOAL = 0.6;
  // Cap on a fight's win chance from the simulation. With real foe stats (gyms, trainers' species, Silver)
  // the simulation is trusted fully. With guessed stats (wild Pokemon) it only vetoes: when it says we lose,
  // e.g. a lone Pokemon at 8% HP, the fight is no longer "safe" whatever the averaged model says.
  function fightCap(foes, healed) {
    if (!foes || !foes.length) return null;
    if (foes[0] && foes[0].baseStats) { const sim = simulateGym(foes, !!healed); return sim ? sim.p : null; }
    // Guessed foes: play it out once in the order we'd use (simOnce fills in typical stats).
    const best = bestOrder(foes, !!healed);
    const sim = best && best.order ? simOnce(foes, !!healed, best.order) : null;
    if (!sim) return null;
    return sim.won ? Math.min(1, sim.p + 0.1) : Math.min(1, sim.p + 0.25);
  }
  // healed = as if the team were at full HP (a Pokemon Center earlier on the path).
  function nodeFightEstimate(n, b, healed) {
    let foes = null, fightX = null, pCap = null;
    try { foes = nodeFoes(n.type === "question" ? { ...n, type: "trainer" } : n, b); } catch (_) {}
    fightX = foesFight(foes, n.type === "silver", healed);
    try { pCap = fightCap(foes, healed); } catch (_) {}
    return { fightX, pCap };
  }

  // ---- Route planning ----
  // Plays out every path from each reachable node to the gym and scores it by the chance of getting the badge:
  // survive every fight on the way (lost fight = run over), then beat the gym with the levels, move upgrades,
  // catches and HP the path leaves us with (a Pokemon Center on the way refills HP). Levels also count a little
  // for the gyms after this one. Re-planned at every step, so the bot changes path when a fight goes badly.
  const TOWER_CATCH_W = 0.4; // trait value (catch-score units) -> planner units (x P.death, like Silver's goal)
  function planRoute(b, ctx, starts) {
    const map = state.map;
    if (!map || !map.nodes || !Array.isArray(map.edges) || typeof b.planParams !== "function") return null;
    const P = b.planParams(ctx);
    const kids = {};
    for (const e of map.edges) (kids[e.from] = kids[e.from] || []).push(e.to);
    const logit = p => { const q = Math.min(Math.max(p, 1e-4), 1 - 1e-4); return Math.log(q / (1 - q)); };
    const sig = z => 1 / (1 + Math.exp(-z));
    const hpNow = ctx.hpMean == null ? 1 : ctx.hpMean;
    const zNow = logit(ctx.pBoss == null ? 0.5 : ctx.pBoss);
    const zHealed = ctx.pBossHealed != null ? logit(ctx.pBossHealed) : zNow;
    // Gym chance by the HP we arrive with: full HP = the healed chance, less HP lowers it along the line
    // through the chance now (or the model's HP weight when we are at full HP now).
    const hpSlope = hpNow < 0.97 && zHealed > zNow ? Math.max((zHealed - zNow) / (1 - hpNow), P.perHp * 0.5) : P.perHp;
    // Tower: the boss chance by levels gained comes from the game's engine (engineBossCurve), not the model's
    // average level weight.
    let curve = null;
    try { curve = isTower() ? engineBossCurve() : null; } catch (_) { curve = null; }
    const bossLvZ = (h, lv) => curve ? logit(curveAt(curve, lv)) - hpSlope * (1 - h) : bossZ(h) + P.perLevel * lv;
    const bossZ = h => zHealed - hpSlope * (1 - h);
    const fightCache = {};
    const fightP = (n, healed) => {
      const k = n.id + (healed ? ":healed" : "");
      if (!(k in fightCache)) {
        const { fightX, pCap } = nodeFightEstimate(n, b, healed);
        let p = Math.min(fightX ? b.predictWin(fightX) : 0.95, pCap != null ? pCap : 1);
        if (n.type === "legendary") p = Math.pow(p, LEGENDARY_POW);
        fightCache[k] = p;
      }
      return fightCache[k];
    };
    const qShare = (() => { const q = P.expected("question"), t = P.expected("trainer"); return Math.min(0.7, Math.max(0.25, t.dLevel > 0 ? q.dLevel / t.dLevel : 0.4)); })();
    const alive = Math.max(1, (ctx.teamSize || 1) - (ctx.fainted || 0));
    const freeHolders = (state.team || []).filter(m => m && m.currentHp > 0 && !m.heldItem).length;
    let paths = 0;
    const walk = (id, acc, firstFainted) => {
      if (paths > 20000) return null;
      const n = map.nodes[id];
      if (!n) return null;
      if (n.type === "boss") {
        paths++;
        const pBoss = sig(bossLvZ(acc.h, acc.lv) + (acc.passZ || 0) + P.perTier * acc.tiers + P.perMember * acc.members);
        // Arriving hurt makes the gym less sure than the averaged model says (bosses hit hard): cap it.
        const pB = Math.min(pBoss, 1 - 0.2 * (1 - acc.h));
        const later = Math.min(3.5, P.perLevel * acc.lv + P.perTier * acc.tiers + P.perMember * acc.members);
        // No value for HP left after the gym: the game restores the team's HP after every gym.
        return { u: acc.surv * (P.death * pB + P.carry * later) + acc.bias, pBoss: pB, surv: acc.surv, lv: acc.lv, h: acc.h, tiers: acc.tiers, members: acc.members, items: acc.items, path: acc.path.concat(n.type) };
      }
      const a = { ...acc, path: acc.path.concat(n.type) };
      const key = P.nodeKey(n.type, ctx.canTm);
      const e = P.expected(key);
      if (n.type === "battle" || n.type === "trainer" || n.type === "question" || n.type === "legendary" || RIVAL_TYPES.has(n.type)) {
        // After a Pokemon Center (or Silver) on the path, judge the fight from full HP: the estimate at
        // today's HP (e.g. 20%) says "lost" and no HP term can undo that, so center -> Silver looked deadly.
        let z = acc.healed ? logit(fightP(n, true)) + P.perLevel * acc.lv + P.perHp * (acc.h - 1)
                           : logit(fightP(n)) + P.perLevel * acc.lv + P.perHp * (acc.h - hpNow);
        // Fainted members are no backup until healed.
        let p = sig(z);
        if (firstFainted && !acc.healed) p = Math.pow(p, 1 + ctx.fainted / alive);
        // A legendary is optional and a loss ends the run (Entei wiped a team that went in at 59% HP with its
        // carry fainted): only worth it with a healthy team.
        if (n.type === "legendary" && !acc.healed && (firstFainted || acc.h < 0.85)) p *= 0.5;
        const loss = n.type === "question" ? qShare * (1 - p) : 1 - p;
        a.surv *= 1 - loss;
      }
      a.lv += Math.max(0, e.dLevel);
      a.h = Math.max(0.05, Math.min(1, acc.h + (e.dHp || 0)));
      if (n.type === "pokecenter") { a.h = 1; a.healed = true; }
      // Silver sets every member's HP to full after a win (the game's doSilverNode: currentHp = maxHp for the
      // whole team, fainted ones included), so past Silver the team is as good as after a Pokemon Center.
      if (n.type === "silver") { a.h = 1; a.healed = true; }
      // Silver is a goal of its own (levels, double XP and a full heal that the stats above undercount):
      // a bonus for each path that gets through him, scaled by the chance of getting through, so the bot
      // steers toward Silver and gets ready for him (heal, level) rather than walking in when he would win.
      if (n.type === "silver") a.bias += SILVER_GOAL * P.death * a.surv;
      // In the tower a Move Tutor goes to the carry (tutorWeights), and the carry's move is what wins: while the
      // carry can still be upgraded, a tutor is worth most of a full tier, not one member's share.
      if (ctx.canTm) a.tiers += (e.dTier || 0) * (ctx.carryTm ? 1.5 : 2 / (alive + 1));
      // A held item is worth about half a move tier for its holder (more if someone holds nothing yet).
      if (n.type === "item") a.tiers += (freeHolders > a.items ? 0.5 : 0.15) * 2 / (alive + 1), a.items++;
      if (ctx.teamRoom > 0 && a.members < ctx.teamRoom) a.members += e.dTeam || 0;
      // Later gyms (and Silver) bring bigger teams: a small team falls behind even when this gym looks safe.
      // Aim for about two members more than our badge count; each catch short of that is worth ~6% of a badge.
      // Small teams keep dying in Johto (a lone starter at map 3), so a catch is worth a lot while the team is
      // under 3 + badges members, more the further under it is.
      // Each catch is a node without XP, and levels decide most fights: a run with 6 members caught on the way
      // reached Morty 8 levels short. So aim for 2 + badges members (max 5) and let catches beyond that compete
      // on their own value.
      { const size = (ctx.teamSize || 1) + acc.members, want = Math.min(5, 2 + (state.badges || 0));
        if (n.type === "catch" && ctx.teamRoom > 0 && size < want) a.bias += Math.min(0.3, 0.1 * (want - size)) * P.death; }
      // Tower: a catch can switch on a trait (or a relic waiting on one), sometimes worth more than a fight's levels.
      // With the engine's curve, its passive gain goes straight into the boss chance (same units as the levels a
      // trainer brings); without it, the hand value.
      if (n.type === "catch" && isTower()) {
        let z = null;
        try { z = curve ? engineCatchNodeZ(a.catches || 0) : null; } catch (_) { z = null; }
        if (z != null) a.passZ = (a.passZ || 0) + z;
        else a.bias += TOWER_CATCH_W * towerCatchNodeValue(a.catches || 0) * P.death;
        a.catches = (a.catches || 0) + 1;
      }
      a.bias += n.type === "trade" ? -0.2 : 0; // Wonder Trade: free to look, taken only for a clear upgrade
      // A beaten legendary joins the team: a new member far stronger than a normal catch (worth about
      // two move tiers on top). Only counted on paths where we win the fight (surv already holds the risk).
      if (n.type === "legendary") { a.members += 1; a.tiers += 2 * 2 / (alive + 1); }
      let best = null;
      for (const k of kids[id] || []) {
        const r = walk(k, a, firstFainted);
        if (r && (!best || r.u > best.u)) best = r;
      }
      return best;
    };
    const out = {};
    for (const n of starts) {
      const r = walk(n.id, { surv: 1, lv: 0, tiers: 0, members: 0, items: 0, h: hpNow, bias: 0, path: [], healed: false }, (ctx.fainted || 0) > 0);
      if (r) out[n.id] = r;
    }
    return Object.keys(out).length ? out : null;
  }

  // ---- Eevee evolution choice ----
  // When the game offers Eevee's evolutions, pick the one that helps most against the gyms still ahead,
  // scored like a catch (coverage, defense, type learning) against the rest of the team.
  const EEVEELUTIONS = { vaporeon: ["Water"], jolteon: ["Electric"], flareon: ["Fire"], espeon: ["Psychic"], umbreon: ["Dark"], leafeon: ["Grass"], glaceon: ["Ice"], sylveon: ["Fairy"] };
  const EEVEE_STATS = {
    vaporeon: { hp: 130, atk: 65, def: 60, speed: 65, special: 110, spdef: 95 },
    jolteon: { hp: 65, atk: 65, def: 60, speed: 130, special: 110, spdef: 95 },
    flareon: { hp: 65, atk: 130, def: 60, speed: 65, special: 95, spdef: 110 },
    espeon: { hp: 65, atk: 65, def: 60, speed: 110, special: 130, spdef: 95 },
    umbreon: { hp: 95, atk: 65, def: 110, speed: 65, special: 60, spdef: 130 },
    leafeon: { hp: 65, atk: 110, def: 130, speed: 95, special: 60, spdef: 65 },
    glaceon: { hp: 65, atk: 60, def: 110, speed: 65, special: 130, spdef: 95 },
    sylveon: { hp: 95, atk: 65, def: 65, speed: 60, special: 110, spdef: 130 }
  };
  function handleEeveeChoice() {
    const re = new RegExp(`\\b(${Object.keys(EEVEELUTIONS).join("|")})\\b`, "i");
    // The smallest visible clickable things that name exactly one evolution.
    const els = [...document.querySelectorAll("button, [onclick], [data-evo], [data-species], .poke-card, .evo-option, .evo-choice, div, li")]
      .filter(el => visible(el) && el.offsetWidth < 600 && re.test(el.innerText || ""));
    // The game's own choice cards (shown over the battle screen after the fight that evolves Eevee).
    const cards = [...document.querySelectorAll(".evo-choice-card")].filter(visible);
    if (cards.length >= 2) {
      const byCard = {};
      for (const el of cards) { const m = (el.innerText || "").match(re); if (m && !byCard[m[0].toLowerCase()]) byCard[m[0].toLowerCase()] = el; }
      if (Object.keys(byCard).length >= 2) return chooseEevee(byCard);
      // Any other split evolution (Kirlia, Snorunt, Gloom, Poliwhirl...): the same cards, other names.
      const branch = chooseBranch(cards);
      if (branch) return branch;
    }
    const named = els.filter(el => { const m = (el.innerText || "").match(new RegExp(re.source, "gi")); return m && new Set(m.map(x => x.toLowerCase())).size === 1; });
    const byName = {};
    for (const el of named) {
      const name = (el.innerText.match(re) || [])[0].toLowerCase();
      const cur = byName[name];
      const clickable = el.matches("button, [onclick]") || getComputedStyle(el).cursor === "pointer";
      if (!clickable) continue;
      if (!cur || cur.contains(el)) byName[name] = el; // prefer the innermost clickable element
    }
    const names = Object.keys(byName);
    if (names.length < 2) return null; // not an Eevee choice
    // Only a real choice: the options sit together in a box that talks about Eevee / evolving, outside battles
    // and the team bar (where an enemy Flareon and Jolteon could also appear).
    let box = byName[names[0]];
    while (box && !names.every(n => box.contains(byName[n]))) box = box.parentElement;
    if (!box || screenId() === "battle-screen" || box.closest("#team-bar, .battle-field") || !/eevee|evolv/i.test(box.innerText || "")) return null;
    return chooseEevee(byName);
  }
  // A split evolution other than Eevee's (after a level-up or a Moon Stone): one card per form, name first. Same
  // scoring as Eevee's: how the form fits the team and the gyms ahead, plus how it spends its stats.
  function chooseBranch(cards) {
    const opts = cards.map(el => {
      const name = norm((el.innerText || "").split("\n").map(x => x.trim()).filter(Boolean)[0] || "");
      const d = dexEntry(name);
      return d ? { el, name: d.name || name, d } : null;
    }).filter(Boolean);
    if (opts.length < 2) return null;
    const b = window.__pokelikeBrain;
    const evolving = new Set(opts.map(o => o.name.toLowerCase()));
    const team = (state.team || []).filter(Boolean).map(m => ({ name: m.name, types: m.types || [], level: m.level, bst: finalBst(m.speciesId) }));
    const gyms = gymList().concat(eliteList());
    const next = Math.min(Math.max(state.currentMap || 0, 0), Math.max(gyms.length - 1, 0));
    const ranked = opts.map(o => {
      const s = o.d.baseStats || statsOf(o.d.id) || {};
      const bst = ["hp", "atk", "def", "speed", "special", "spdef"].reduce((a, k) => a + (s[k] || 0), 0);
      const stats = s.hp ? 0.6 * (Math.max(s.atk || 0, s.special || 0) + (s.speed || 0) - 200) / 40 + 0.25 * ((s.hp || 0) + (s.def || 0) + (s.spdef || 0) - 260) / 60 : 0;
      const r = b && team.length ? b.scoreCatch({ name: o.name, types: o.d.types || [], bst, carry: carryScore(o.d) }, team.filter(m => !evolving.has(String(m.name).toLowerCase())), gyms, next, typeMult) : { score: 0 };
      return { ...o, v: (r.score || 0) + stats, types: r.score || 0, stats };
    }).sort((x, z) => z.v - x.v);
    console.log(`[Pokelike Bot] evolution choice -> ` + ranked.map(x => `${x.name} ${x.v.toFixed(2)} (types ${x.types.toFixed(2)}, stats ${x.stats >= 0 ? "+" : ""}${x.stats.toFixed(2)})`).join(" | ") + ` => ${ranked[0].name}`);
    lastActionAt = Date.now();
    clickEl(ranked[0].el);
    return `evolution -> ${ranked[0].name}`;
  }

  function chooseEevee(byName) {
    const names = Object.keys(byName);
    const b = window.__pokelikeBrain;
    const team = (state.team || []).filter(m => m && !/eevee/i.test(m.name || "")).map(m => ({ name: m.name, types: m.types || [], level: m.level, bst: finalBst(m.speciesId) }));
    const gyms = gymList().concat(eliteList());
    const next = Math.min(Math.max(state.currentMap || 0, 0), Math.max(gyms.length - 1, 0));
    // All eight have the same stat total, so type coverage alone can't tell them apart: add how they spend it.
    // A Pokemon fights with one move, so its better attack stat and its speed (moving first) count most,
    // bulk a little. Espeon/Jolteon hit hard and fast; Glaceon/Flareon hit hard but slowly; Umbreon barely hits.
    const statBonus = n => {
      const s = EEVEE_STATS[n];
      if (!s) return 0;
      const attack = (Math.max(s.atk, s.special) + s.speed - 200) / 40;
      const bulk = (s.hp + s.def + s.spdef - 260) / 60;
      return 0.6 * attack + 0.25 * bulk;
    };
    const ranked = names.map(n => {
      const r = b && team.length ? b.scoreCatch({ name: n, types: EEVEELUTIONS[n], bst: 525, carry: carryScore(dexEntry(n)) }, team, gyms, next, typeMult) : { score: 0 };
      const stats = statBonus(n);
      return { n, types: r.score, stats, r: { ...r, score: r.score + stats } };
    }).sort((x, z) => z.r.score - x.r.score);
    console.log(`[Pokelike Bot] Eevee evolution (next gym: ${gyms[next]?.type || "?"}) -> ` + ranked.map(x => `${x.n} ${x.r.score.toFixed(2)} (types ${x.types.toFixed(2)}, stats ${x.stats >= 0 ? "+" : ""}${x.stats.toFixed(2)})`).join(" | ") + ` => ${ranked[0].n}`);
    lastActionAt = Date.now();
    clickEl(byName[ranked[0].n]);
    return `Eevee -> ${ranked[0].n}`;
  }

  // ---- Map 0 reroll ----
  // A reset on an untouched run makes a new first map with the same starter and no confirm (the game's own
  // confirmResetRun: isRunEmpty() -> executeResetRun). Only map 0 can be seen in advance, and levels carry
  // through the whole run, so the bot rerolls a first map whose best path gains clearly fewer levels than usual.
  const MAP0_KEY = "pokelikeBotMap0Scores2", REROLL_KEY = "pokelikeBotRerolls", MAX_REROLLS = 5;
  let rerollCheckedSeed = null;
  // How good a start this first map gives the run, from the route planner's best path:
  //   badge   chance to get the first badge (survive the path, then beat the gym)
  //   silver  chance to beat Silver on the next map, with the team the path should leave us: our members
  //           at their expected levels (path + gym + the next map's nodes before him), move tiers from
  //           tutors/TMs/items, and a stand-in for each catch
  //   score   badge + SILVER_READY_W x silver + a little for each catch (a bigger team for later gyms)
  const SILVER_READY_W = 1.0, LEVELS_BEFORE_SILVER = 3;
  function silverReadiness(b, r, P) {
    if (typeof SILVER_ENCOUNTERS === "undefined") return null;
    const savedTeam = state.team, savedMap = state.currentMap;
    try {
      state.currentMap = 1; // Silver's first fight is on the second map
      const foes = silverFoes();
      if (!foes || !foes.length) return null;
      const gain = (r.lv || 0) + Math.max(0, (P.expected("boss") || {}).dLevel || 0) + LEVELS_BEFORE_SILVER;
      const team = (savedTeam || []).filter(Boolean).map(m => {
        const level = Math.min(100, Math.round((m.level || 5) + gain));
        const max = hpAt((m.baseStats || {}).hp || 60, level);
        return { ...m, level, maxHp: max, currentHp: max };
      });
      // Move upgrades: r.tiers is per member on average; give them out from the strongest member down.
      let ups = Math.round((r.tiers || 0) * Math.max(1, team.length));
      for (const m of team.slice().sort((x, y) => y.level - x.level)) {
        while (ups > 0 && (m.moveTier || 0) < 2) { m.moveTier = (m.moveTier || 0) + 1; ups--; }
      }
      // A catch is an unknown species: count it as a plain Pokemon a few levels under the team.
      const avg = team.length ? team.reduce((t, m) => t + m.level, 0) / team.length : 10;
      for (let i = 0; i < Math.round(r.members || 0) && team.length < 6; i++) {
        const level = Math.max(2, Math.round(avg - 3)), bs = { hp: 65, atk: 70, def: 65, speed: 70, special: 70, spdef: 65 }, max = hpAt(bs.hp, level);
        team.push({ name: "catch", types: ["Normal"], level, baseStats: bs, maxHp: max, currentHp: max, moveTier: 0 });
      }
      state.team = team;
      const sim = simulateGym(foes, true);
      return sim ? sim.p : null;
    } catch (_) { return null; }
    finally { state.team = savedTeam; state.currentMap = savedMap; }
  }
  function map0Eval(b) {
    const ctx = decisionContext(b);
    const plan = planRoute(b, ctx, getAccessibleNodes(state.map));
    if (!plan) return null;
    const P = b.planParams(ctx);
    const best = Object.values(plan).reduce((x, y) => (y.u > x.u ? y : x));
    const badge = (best.surv == null ? 1 : best.surv) * (best.pBoss == null ? 1 : best.pBoss);
    const silver = state.gen2Mode ? silverReadiness(b, best, P) : null;
    const score = badge + (silver != null ? SILVER_READY_W * silver * badge : 0) + 0.05 * Math.min(2, best.members || 0);
    return { score, badge, silver, lv: best.lv || 0, tiers: best.tiers || 0, members: best.members || 0, path: best.path };
  }
  function map0Score(b) { const e = map0Eval(b); return e ? e.score : null; }
  let resetConfirmUntil = 0;
  // The game's "reset run?" pop-up (#reset-run-confirm style overlay): press its confirm button, but only
  // right after the bot itself asked for a reroll.
  function handleResetConfirm() {
    if (Date.now() > resetConfirmUntil) return null;
    const ov = [...document.querySelectorAll(".item-equip-overlay, [id*='reset' i]")].filter(visible).find(e => /reset|restart|new run/i.test(e.innerText || ""));
    if (!ov) return null;
    const btn = [...ov.querySelectorAll("button,[role=button]")].filter(visible).find(x => /^\s*(yes|reset|confirm|ok|restart|new run)\b/i.test(norm(x.innerText)) && !/power/i.test(x.innerText));
    if (!btn) return null;
    resetConfirmUntil = 0; lastActionAt = Date.now(); clickEl(btn);
    return "first map: confirmed reset";
  }
  function maybeRerollMap0(b) {
    if (localStorage.getItem("pokelikeBotReroll") === "0") return null; // off switch
    if (!b || !state || state.currentMap !== 0 || state.rankedMode || state.isEndlessMode) return null;
    if (rerollCheckedSeed === state.map) return null; // each new map is checked once (a reset may keep the seed)
    rerollCheckedSeed = state.map;
    const skip = why => { console.log(`[Pokelike Bot] first map: no reroll check (${why})`); return null; };
    try { if (typeof slIsActive === "function" && slIsActive()) return skip("Soul Link"); } catch (_) {}
    // The start node (layer 0) counts as visited from the beginning; only a later node means we have moved.
    const moved = Object.values(state.map?.nodes || {}).some(n => n.visited && (n.layer || 0) > 0);
    if (moved) return skip("already moved on this map");
    let empty = null;
    try { empty = typeof isRunEmpty === "function" ? !!isRunEmpty() : null; } catch (_) {}
    if (typeof confirmResetRun !== "function") return skip("game reset function not found");
    let powers = 0;
    try { powers = typeof availableResetPowers === "function" ? availableResetPowers().length : 0; } catch (_) {}
    // A run the game doesn't call empty, or reset powers, would open a confirm pop-up first; the bot then
    // presses its confirm button (see handleResetConfirm).
    if (powers) return skip("reset powers available (pop-up)");
    let ev = null;
    try { ev = map0Eval(b); } catch (_) {}
    if (!ev) return null;
    const score = ev.score;
    let seen = []; try { seen = JSON.parse(localStorage.getItem(MAP0_KEY) || "[]"); } catch (_) {}
    seen = seen.concat([Math.round(score * 100) / 100]).slice(-60);
    localStorage.setItem(MAP0_KEY, JSON.stringify(seen));
    const rerolls = Number(localStorage.getItem(REROLL_KEY) || 0);
    const sorted = seen.slice().sort((x, y) => x - y);
    const cut = sorted.length >= 8 ? sorted[Math.floor(sorted.length * 0.4)] : null; // bottom 40% of maps seen
    const reroll = cut != null && score < cut && rerolls < MAX_REROLLS;
    const pc = x => (x == null ? "?" : `${Math.round(100 * x)}%`);
    console.log(`[Pokelike Bot] first map: score ${score.toFixed(2)} = badge ${pc(ev.badge)}, Silver ready ${pc(ev.silver)}, +${ev.lv.toFixed(1)} lv, +${ev.tiers.toFixed(1)} tiers, +${ev.members.toFixed(1)} catches via ${ev.path.join(" > ")} (typical ${cut == null ? "? (learning)" : ">= " + cut.toFixed(2)}) => ${reroll ? `reroll (${rerolls + 1}/${MAX_REROLLS})` : "play"}`);
    if (!reroll) { localStorage.setItem(REROLL_KEY, "0"); return null; }
    localStorage.setItem(REROLL_KEY, String(rerolls + 1));
    lastActionAt = Date.now();
    try { if (empty === false) resetConfirmUntil = Date.now() + 5000; confirmResetRun(); } catch (e) { console.warn("[Pokelike Bot] reroll failed", e); return null; }
    return `first map rerolled (${rerolls + 1}/${MAX_REROLLS})`;
  }
  function pickNodeLearned(b) {
    const nodes = getAccessibleNodes(state.map);
    if (!nodes.length) return null;
    const ctx = decisionContext(b);
    // Safety first: with a fainted member or a badly hurt team, always take an available Pokemon Center.
    const center = nodes.find(n => n.type === "pokecenter");
    if (center && (ctx.fainted > 0 || ctx.hpMean < OPTIONS.healBelow)) {
      logRoute(ctx, nodes.map(n => ({ n })), center, "heal rule");
      console.log(`[Pokelike Bot] route -> pokecenter ${center.id} (${ctx.fainted} fainted, HP ${(ctx.hpMean * 100).toFixed(0)}%, gym win ${(ctx.pBoss * 100).toFixed(0)}% -> ${ctx.pBossHealed != null ? (ctx.pBossHealed * 100).toFixed(0) : "?"}% healed)`);
      return center;
    }
    const hurt = ctx.fainted > 0 || ctx.hpMean < OPTIONS.healBelow;
    const rows = nodes.map(n => {
      let fightX = null;
      let pCap = null;
      if (n.type === "trainer" || n.type === "battle" || n.type === "question" || n.type === "legendary" || RIVAL_TYPES.has(n.type)) {
        let foes = null;
        try { foes = nodeFoes(n.type === "question" ? { ...n, type: "trainer" } : n, b); } catch (_) {}
        fightX = foesFight(foes, n.type === "silver");
        // Only simulate when we know the foes' real stats (gyms); guessed stats made easy fights look like coin flips.
        try { pCap = fightCap(foes); } catch (_) {}
        if (n.type === "legendary") pCap = Math.pow(Math.min(pCap != null ? pCap : 1, fightX ? b.predictWin(fightX) : 0.9), LEGENDARY_POW);
      }
      const ev = b.evaluate({ type: n.type, fightX, pCap }, ctx);
      // Look ahead: levels the best path after this node can still give (discounted: not certain, and risky).
      if (typeof b.levelValue === "function") {
        ev.ahead = levelsAhead(n.id, b);
        // Counted less with a hurt team: those fights are only worth it after healing.
        const fit = (ctx.hpMean == null ? 1 : ctx.hpMean) * (ctx.fainted > 0 ? 0.3 : 1);
        ev.score += 0.4 * fit * b.levelValue(ctx) * ev.ahead;
      }
      // Hurt team, no Pokemon Center right here: prefer paths that still lead to one before the gym.
      if (hurt && n.type !== "pokecenter" && centerAhead(n.id)) {
        const bonus = Math.max(10, 150 * Math.max(0, (ctx.pBossHealed ?? 1) - ctx.pBoss)) * 0.6;
        ev.score += bonus; ev.toCenter = true;
      }
      return { n, ev, s: ev.score + Math.random() * 0.5 };
    }).sort((a, z) => z.s - a.s);
    // Whole-path plan first; the one-step scores above are the fallback (and break ties).
    let plan = null;
    try { plan = planRoute(b, ctx, nodes); } catch (e) { console.warn("[Pokelike Bot] route plan failed", e); }
    if (plan && rows.every(r => plan[r.n.id])) {
      rows.forEach(r => { r.plan = plan[r.n.id]; });
      rows.sort((a, z) => (z.plan.u - a.plan.u) || (z.s - a.s));
      logRoute(ctx, rows.map(r => ({ n: r.n, score: r.ev.score, pWin: r.ev.pWin, toCenter: !!r.ev.toCenter, plan: r.plan })), rows[0].n, "best path");
      console.log(`[Pokelike Bot] route plan (gym win now ${(ctx.pBoss * 100).toFixed(0)}%, HP ${(ctx.hpMean * 100).toFixed(0)}%) -> ` +
        rows.map(r => `${r.n.type} ${r.n.id}: badge ${(r.plan.surv * r.plan.pBoss * 100).toFixed(0)}% via ${r.plan.path.join(" > ")}`).join(" | ") + ` => ${rows[0].n.type}`);
      return rows[0].n;
    }
    logRoute(ctx, rows.map(r => ({ n: r.n, score: r.ev.score, pWin: r.ev.pWin, toCenter: !!r.ev.toCenter, ahead: r.ev.ahead })), rows[0].n, "best score");
    console.log(`[Pokelike Bot] route (gym win ${(ctx.pBoss * 100).toFixed(0)}%${ctx.sim ? ` [sim: ${ctx.sim.ours.join(", ")} vs ${ctx.sim.theirs.join(", ")}]` : ""}, HP ${(ctx.hpMean * 100).toFixed(0)}%) -> ` +
      rows.map(r => `${r.n.type} ${r.n.id}: ${r.ev.score.toFixed(1)}${r.ev.pWin != null ? ` win ${(r.ev.pWin * 100).toFixed(0)}%` : ""}${r.ev.toCenter ? " (to center)" : ""}`).join(" | ") + ` => ${rows[0].n.type}`);
    return rows[0].n;
  }

  // ---- Catch decisions ----
  // Gym leaders for the current region mode (read-only game data), as { type, team: [{ types, level }] }.
  // ---- Battle Tower ("endless mode" in the game's code) ----
  const isTower = () => !!(state && state.isEndlessMode);
  // The region's three bosses are known from the start (endlessState.currentRegion.trainers): name, type,
  // level, move tier and species. Map k of the region ends with boss k.
  function commonType(ids) {
    const n = {};
    for (const id of ids || []) for (const t of dexById(id)?.types || []) n[t] = (n[t] || 0) + 1;
    const top = Object.entries(n).sort((a, b) => b[1] - a[1])[0];
    return top && top[1] >= 2 ? top[0] : null; // a mixed team has no one type
  }
  // A form ("wormadam-sandy", or its sprite id 10004) as a Pokedex-like entry: the base species with the form's
  // types (from the game's evolution records) and, where known, the form's own base stats.
  const FORM_STATS = {
    "wormadam-sandy": { hp: 60, atk: 79, def: 105, special: 59, spdef: 85, speed: 36 },
    "wormadam-trash": { hp: 60, atk: 69, def: 95, special: 69, spdef: 95, speed: 36 },
    "rotom-heat": { hp: 50, atk: 65, def: 107, special: 105, spdef: 107, speed: 86 }, "rotom-wash": { hp: 50, atk: 65, def: 107, special: 105, spdef: 107, speed: 86 },
    "rotom-frost": { hp: 50, atk: 65, def: 107, special: 105, spdef: 107, speed: 86 }, "rotom-fan": { hp: 50, atk: 65, def: 107, special: 105, spdef: 107, speed: 86 },
    "rotom-mow": { hp: 50, atk: 65, def: 107, special: 105, spdef: 107, speed: 86 },
  };
  const FORM_TYPES = { "rotom-heat": ["Electric", "Fire"], "rotom-wash": ["Electric", "Water"], "rotom-frost": ["Electric", "Ice"], "rotom-fan": ["Electric", "Flying"], "rotom-mow": ["Electric", "Grass"] };
  function formOf(id) {
    try {
      let slug = typeof id === "string" ? id : null;
      if (slug == null && typeof id === "number" && !dexById(id) && typeof POKEMON_FORM_SPRITE_IDS !== "undefined")
        slug = Object.keys(POKEMON_FORM_SPRITE_IDS).find(k => POKEMON_FORM_SPRITE_IDS[k] === id) || null;
      if (!slug) return null;
      // The game's Pokedex has most forms under their slug, with their own types and stats: use that first.
      const own = dexById(slug);
      if (own && own.baseStats) return { ...own, id: own.id ?? slug, formSlug: slug };
      const baseId = typeof POKEMON_FORM_SLUGS !== "undefined" ? POKEMON_FORM_SLUGS[slug] : null;
      const base = baseId != null ? dexById(baseId) : null;
      if (!base) return null;
      let rec = null;
      for (const tbl of [typeof EVOLUTIONS !== "undefined" ? EVOLUTIONS : null, typeof BRANCHING_EVOLUTIONS !== "undefined" ? BRANCHING_EVOLUTIONS : null]) {
        if (!tbl || rec) continue;
        for (const v of Object.values(tbl)) { const list = Array.isArray(v) ? v : [v]; rec = list.find(e => e && e.formSlug === slug) || null; if (rec) break; }
      }
      const types = rec && Array.isArray(rec.types) ? [...rec.types] : FORM_TYPES[slug] ? [...FORM_TYPES[slug]] : [...(base.types || [])];
      const name = rec?.name || slug.replace(/(^|-)([a-z])/g, (m, a, b) => (a ? "-" : "") + b.toUpperCase());
      return { ...base, id: base.id ?? baseId, name, types, baseStats: { ...(FORM_STATS[slug] || base.baseStats) }, formSlug: slug };
    } catch (_) { return null; }
  }
  function towerBosses() {
    try {
      if (!isTower() || typeof endlessState === "undefined" || !endlessState || !endlessState.currentRegion) return [];
      // As the game builds a boss team (runEndlessTrainerFight): level + levelOffsets[i] (default i, so each
      // member is one level above the last), the species evolved for that level unless fixedForms, held items,
      // slot type overrides, move tier at most 2. The trainer record goes along for its passive settings.
      return (endlessState.currentRegion.trainers || []).map(tr => {
        const ids = tr.fetchIds || tr.speciesIds || [];
        const team = ids.map((id, i) => {
          const off = tr.levelOffsets && tr.levelOffsets[i] != null ? tr.levelOffsets[i] : i;
          const level = Math.max(1, (tr.level || 1) + off);
          let sid = id;
          try { if (typeof id === "number" && !tr.fixedForms && typeof resolveEvoForLevel === "function") { const f = resolveEvoForLevel(id, level); if (typeof f === "number") sid = f; } } catch (_) {}
          const form = formOf(sid);
          const d = form || dexById(sid) || dexById(id);
          let heldItem = null;
          try { const hid = tr.heldItems && tr.heldItems[i]; const it = hid && typeof ITEM_POOL !== "undefined" ? ITEM_POOL.find(x => x.id === hid) : null; if (it) heldItem = { ...it }; } catch (_) {}
          const types = Array.isArray(tr.slotTypes?.[i]) && tr.slotTypes[i].length ? [...tr.slotTypes[i]] : d?.types || [];
          const foe = { speciesId: d?.id ?? sid, name: d?.name, types, baseStats: d?.baseStats || null, level, moveTier: Math.min(2, tr.moveTier || 1), heldItem };
          // Tower abilities (Sturdy, Beast Boost...) and hidden abilities, as the game puts them on.
          try { const ab = tr.slotAbilities && tr.slotAbilities[i]; if (ab && typeof applyTowerAbility === "function") applyTowerAbility(foe, ab); } catch (_) {}
          if (Array.isArray(tr.hiddenSlots) && tr.hiddenSlots.includes(i)) foe._hiddenAbility = true;
          return foe;
        });
        team.trainer = tr;
        return { name: tr.archetype?.name || "boss", type: tr.archetype?.type || commonType(tr.speciesIds), moveTier: Math.min(2, tr.moveTier || 1), tower: true, team, trainer: tr };
      });
    } catch (_) { return []; }
  }
  const towerMapIndex = () => { try { return Math.max(0, endlessState.mapIndexInRegion || 0); } catch (_) { return 0; } };
  // Index of the next "gym" in gymList().concat(eliteList()).
  function gymStart() {
    if (isTower()) return 0;
    return Math.max(state.currentMap || 0, 0) + (atElite() ? state.eliteIndex || 0 : 0);
  }
  // In the tower the bot plays Normal runs only; Hardcore is left to the player.
  function towerHardcore() {
    if (!isTower()) return false;
    if (state.towerHardcore || state.hardcoreMode || state.hardcore || state.nuzlockeMode) return true;
    try { if (typeof endlessState !== "undefined" && endlessState && (endlessState.hardcore || endlessState.mode === "hard")) return true; } catch (_) {}
    return false;
  }
  function gymList() {
    if (isTower()) return towerBosses().slice(towerMapIndex());
    try {
      // Plain name lookups (no eval), so the page's security policy can't block them.
      const list = state.gen6Mode ? (typeof KALOS_GYM_LEADERS !== "undefined" ? KALOS_GYM_LEADERS : null)
        : state.gen4Mode ? (typeof SINNOH_GYM_LEADERS !== "undefined" ? SINNOH_GYM_LEADERS : null)
        : state.gen3Mode ? (typeof HOENN_GYM_LEADERS !== "undefined" ? HOENN_GYM_LEADERS : null)
        : state.gen2Mode ? (typeof JOHTO_GYM_LEADERS !== "undefined" ? JOHTO_GYM_LEADERS : null)
        : state.gen5Mode ? null
        : (typeof GYM_LEADERS !== "undefined" ? GYM_LEADERS : null);
      return (Array.isArray(list) ? list : []).map(g => ({ type: g.type, moveTier: g.moveTier, team: (g.team || []).map(m => ({ types: m.types || [], level: m.level, baseStats: m.baseStats || null, speciesId: m.speciesId, name: m.name })) }));
    } catch (_) { return []; }
  }
  // Elite Four + Champion for the current region (read-only game data), fought back to back without healing.
  function eliteList() {
    if (isTower()) return [];
    try {
      const list = state.gen6Mode ? (typeof KALOS_ELITE_4 !== "undefined" ? KALOS_ELITE_4 : null)
        : state.gen5Mode ? (typeof UNOVA_ELITE_4 !== "undefined" ? UNOVA_ELITE_4 : null)
        : state.gen4Mode ? (typeof SINNOH_ELITE_4 !== "undefined" ? SINNOH_ELITE_4 : null)
        : state.gen3Mode ? (typeof HOENN_ELITE_4 !== "undefined" ? HOENN_ELITE_4 : null)
        : state.gen2Mode ? johtoElite() // Johto's Elite Four is built in code: use the teams seen in past runs
        : (typeof ELITE_4 !== "undefined" ? ELITE_4 : null);
      return (Array.isArray(list) ? list : []).map(g => ({ name: g.name, type: g.type, moveTier: 2, team: (g.team || []).map(m => ({ types: m.types || [], level: m.level, baseStats: m.baseStats || null, speciesId: m.speciesId, name: m.name })) }));
    } catch (_) { return []; }
  }
  const atElite = () => !isTower() && (state.currentMap || 0) >= 8;
  // Johto Elite Four + Champion as seen in past fights (name, team), in the order fought. Until a run has
  // reached them, stand in with the last gym's team 8 levels up, so the bot still trains for something.
  const JOHTO_ELITE_KEY = "pokelikeBotEliteSeen_johto";
  function johtoElite() {
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem(JOHTO_ELITE_KEY) || "[]"); } catch (_) {}
    if (Array.isArray(seen) && seen.length) return seen;
    const last = typeof JOHTO_GYM_LEADERS !== "undefined" && Array.isArray(JOHTO_GYM_LEADERS) ? JOHTO_GYM_LEADERS[JOHTO_GYM_LEADERS.length - 1] : null;
    return last ? [{ name: "Elite Four (guess)", type: last.type, team: (last.team || []).map(m => ({ ...m, level: (m.level || 40) + 8 })) }] : [];
  }
  function rememberJohtoElite(label, enemy) {
    try {
      if (!state.gen2Mode || (state.currentMap || 0) < 8 || !label || !enemy?.length) return;
      const seen = JSON.parse(localStorage.getItem(JOHTO_ELITE_KEY) || "[]");
      const team = enemy.map(m => ({ name: m.name, level: m.level, types: m.types || [], baseStats: m.baseStats || null, speciesId: m.speciesId }));
      const i = seen.findIndex(e => e.name === label);
      if (i >= 0) seen[i].team = team; else seen.push({ name: label, type: null, team });
      localStorage.setItem(JOHTO_ELITE_KEY, JSON.stringify(seen));
    } catch (_) {}
  }
  // The gym leader at the end of the current map (null in modes whose gym list we can't read). On the Elite
  // Four map: every remaining Elite Four member and the Champion as one long team, since HP carries over.
  function nextGym() {
    if (isTower()) return towerBosses()[towerMapIndex()] || null;
    if (atElite()) {
      const rest = eliteList().slice(state.eliteIndex || 0);
      if (rest.length) return { type: "Elite Four", moveTier: 2, elite: true, name: rest.map(e => e.name).join(", "), team: rest.flatMap(e => e.team.map(m => ({ ...m, moveTier: 2 }))) };
    }
    const gyms = gymList();
    if (!gyms.length) return null;
    return gyms[Math.min(Math.max(state.currentMap || 0, 0), gyms.length - 1)] || null;
  }
  // The move this Pokemon would have one tier up (the game's own move picker), or null.
  function nextTierMove(m) {
    try {
      if (typeof getBestMove !== "function") return null;
      return getBestMove(m.types || ["Normal"], m.baseStats, m.speciesId, tierOf(m) + 1, m.heldItem) || null;
    } catch (_) { return null; }
  }
  // Per team member: how much it matters against the next gym (weight) and what a move upgrade is worth
  // there, in "tiers" (1 = an ordinary upgrade; more if the new move hits this gym much harder).
  function gymPlan() {
    const team = (state.team || []).filter(Boolean);
    const gym = nextGym();
    const boss = bossNode();
    const foes = (boss && nodeFoes(boss, window.__pokelikeBrain)) || (gym ? gym.team : []);
    // The bot leads the gym fight with its best answer, so that Pokemon is the one that matters most.
    const leadIdx = bestLead(foes).idx;
    const cur = team.map(m => strengthVs(m, foes));
    const best = Math.max(...cur, 0.05);
    const tm = window.__pokelikeBrain ? window.__pokelikeBrain.tierMult() : 1.4;
    return { gym, rows: team.map((m, i) => {
      const role = i === leadIdx ? 1 : 0.5;
      const matchup = Math.max(cur[i], 0.05) / best; // 1 = our best answer to this gym, 0.25 = a quarter of its damage
      let tmTiers = 0;
      if (m.currentHp > 0 && tierOf(m) < 2) {
        const nm = nextTierMove(m);
        const after = nm ? strengthVs(m, foes, nm) : cur[i] * tm;
        tmTiers = Math.max(0, Math.log(Math.max(after, 0.05) / Math.max(cur[i], 0.05)) / Math.log(tm));
        // the upgraded move counts with its own matchup, not the old one
        tmTiers *= Math.max(after, 0.05) / Math.max(best, after);
        tmTiers = Math.max(tmTiers, 0.3); // a stronger move still helps in the fights before the gym
      }
      return { weight: role * matchup, tmTiers, vsGym: cur[i] };
    }) };
  }

  // ---- Tower traits and relics ----
  // Each team member adds 1 to each of its types; every 2 points of a type is a trait tier (Fire T1 = +1 ATK
  // stage at fight start, Flying T1 = +1 Speed, Bug T1 = 15% chance of an extra level, ...).
  function teamTypeCounts(team) {
    const c = {};
    for (const m of team || []) for (const t of m?.types || []) c[t] = (c[t] || 0) + 1;
    return c;
  }
  // The tower is won by one carry: the starter (it leads every fight and gets the best relics, items and
  // moves), or, if the starter is gone, the strongest member by level and carry power.
  const isCarryAt = i => isTower() && !!state.team?.[i] && state.team[i] === towerCarry();
  function towerCarry() {
    const team = (state.team || []).filter(Boolean);
    if (!team.length) return null;
    const st = team.find(m => m._isStarter);
    if (st) return st;
    return team.slice().sort((a, b) => (b.level || 1) * (1 + 0.3 * carryScore({ id: b.speciesId, name: b.name, baseStats: b.baseStats })) - (a.level || 1) * (1 + 0.3 * carryScore({ id: a.speciesId, name: a.name, baseStats: a.baseStats })))[0];
  }
  // The trait line the game prints under each tower catch card, e.g. "1/2 NORMAL +25% max HP 2/4 FLYING T1 ▲ NEW
  // +1 Speed at start": per type, the team's count with this Pokemon, the count for the next tier, the tier, and
  // whether this catch reaches a new tier. The game's own numbers (shiny/aurora Pokemon count extra).
  // Returns [{ type, have, next, tier, isNew }] or null if the line isn't there.
  function cardTraitInfo(el) {
    if (!el) return null;
    let text = "";
    const collect = start => {
      for (let n = start.nextElementSibling; n; n = n.nextElementSibling) {
        if (n.matches(".poke-card") || n.querySelector(".poke-card")) break;
        text += " " + norm(n.innerText);
      }
    };
    collect(el);
    if (!/\d+\s*\/\s*\d+/.test(text) && el.parentElement && !el.parentElement.matches("#catch-screen")) collect(el.parentElement);
    const out = [];
    const re = /(\d+)\s*\/\s*(\d+)\s+([A-Za-z]+)(?:\s+T(\d+))?(\s*▲\s*NEW)?/g;
    let m;
    while ((m = re.exec(text))) out.push({ type: cap(m[3]), have: +m[1], next: +m[2], tier: m[4] ? +m[4] : 0, isNew: !!m[5] });
    return out.length ? out : null;
  }
  // The REROLL button that belongs to a catch card (it follows the card, before the next card). Null if there is
  // none or it is used up / disabled.
  function cardRerollBtn(el) {
    const look = start => {
      for (let n = start.nextElementSibling; n; n = n.nextElementSibling) {
        if (n.matches(".poke-card") || n.querySelector(".poke-card")) break;
        const btn = [n, ...n.querySelectorAll("button,[role='button']")].find(x => /^\s*re-?roll\b/i.test(norm(x.innerText)) && x.matches("button,[role='button'],[onclick]"));
        if (btn) return btn;
      }
      return null;
    };
    let btn = look(el);
    if (!btn && el.parentElement && !el.parentElement.matches("#catch-screen")) btn = look(el.parentElement);
    if (!btn || btn.disabled || /disabled|used/i.test(btn.className) || !visible(btn) || Number(getComputedStyle(btn).opacity) < 0.6) return null;
    return btn;
  }
  // What a trait tier is worth to a team built around one carry (from the game's trait descriptions; one stage
  // is x1.5 / x0.67):
  //   Bug       +1 Level after fight (15% a tier, sure at 7)            levels stay for the run: snowball
  //   Dragon    +1 ATK/SpATK stage per KO per tier                      snowball within a fight
  //   Fire      +1 ATK/SpATK stage per tier at fight start
  //   Electric  20% a tier to attack again, +1 attack at 5              more hits = more on-hit effects
  //   Water     33/67/100% on hit: enemy -1/-2/-3 Spd, ATK and SpATK    offense and defense on every hit
  //   Flying    +1 Speed stage for the party (only for a slow carry, see traitFit)
  //   Dark      +25% crit chance per tier
  //   Grass     heal 15% of damage dealt per tier
  //   Poison    +1 poison stack per hit per tier, 5% max HP a turn      builds slowly (5/15/30% over 3 turns) and stays
  //             on the enemy hit: little when the carry KOs in 1-2 hits, good vs long boss fights and with Electric
  //   Fairy     enemy -1 ATK/SpATK stage per tier at fight start
  //   Steel     -15% damage taken per tier (90% at 6)
  //   Ghost     execute below 15% HP a tier (50% + heal from 4)
  //   Psychic   10% of damage splashes to all enemies per tier
  //   Normal    +25% max HP per tier
  //   Ice       12% freeze per tier, +10% damage to frozen
  //   Ground    enemy -1 Speed stage (only for a slow carry)
  //   Rock      33/67/100%: +1/+2/+3 DEF & SpDEF after attacking
  //   Fighting  survivors +ATK when one of ours faints: the carry leads, so it rarely fires
  // Tuned on the game's real battle engine (tests/tune.js, 2026-12-11): the hand weights from the descriptions
  // scaled by what one more level of each passive did in boss fights (gym leader and Elite Four teams with their
  // held items and passive bonuses), refit on carry builds. Bug acts after fights and keeps its weight.
  const TRAIT_W = { Ground: 2.52, Flying: 2.15, Bug: 1.7, Fairy: 1.68, Fire: 1.57, Normal: 1.51, Poison: 1.35, Steel: 1.33, Dark: 1.31, Fighting: 1.29, Rock: 1.26, Ghost: 1.17, Dragon: 1.13, Water: 0.94, Electric: 0.94, Psychic: 0.91, Grass: 0.83, Ice: 0.58 };
  // Owned relics that only work once a trait is active (Flame Plate needs the Fire trait; Flying Gem, Swift Wing
  // and Flyinium Z need Speed boosts, which the Flying trait gives).
  function relicsWaitingOn(type) {
    let n = 0;
    for (const r of state.passives || []) {
      const e = RELIC_TABLE[r.id];
      if (e && e.trait === type) n++;
      else if (type === "Flying" && ["st_flying_gem", "flying_stage_dmg", "z_flying"].includes(r.id)) n++;
    }
    return n;
  }
  // Catch bonus in the tower: a type that reaches a new trait tier (weighted by what that trait does, plus extra
  // if one of our relics needs it), a type the carry has, and types our relics need. Uses the card's trait line
  // when there is one, else counts types.
  // Catch value in the tower beyond the Pokemon itself: traits, relics and stat fit.
  //   traits   a new trait tier (by what the trait does; more if relics wait on that trait, at any tier), or
  //            progress toward the next tier (more when relics depend on that trait)
  //   carry    shares a type with the carry
  //   relics   each held relic that needs, only works for, or is marked good with one of its types
  //   speed    with relics that pay off for fast Pokemon, a fast catch is worth more (and a slow one less)
  const SPEED_RELICS = new Set(["lead_speed", "speed_start", "speed_diff", "flying_speed", "st_flying_memory", "flying_dodge", "ground_outspeed_dmg", "flying_stage_dmg", "st_flying_gem", "z_flying"]);
  // Trait weight: what the trait does, what we've learned about it, and how much it helps the carry (usually the
  // starter). Traits work for the whole party, not only Pokemon of that type, so what matters is the carry's needs:
  //   Flying (+Speed stages for us) and Ground (-Speed for them) help a slow carry and do little for a fast one
  //     (Aerodactyl at 130 Speed already moves first) - relics that need Speed boosts still add their own bonus.
  //   Fire, Dragon, Electric, Dark, Ghost, Grass, Ice, Water, Psychic make the carry hit harder, heal it or
  //     trigger on its hits: more for a carry. Poison only counts as one with Electric (extra hits add stacks faster).
  const OFFENSE_TRAITS = new Set(["Fire", "Dragon", "Electric", "Dark", "Ghost", "Grass", "Ice", "Water", "Psychic"]);
  function traitFit(type) {
    const carry = towerCarry();
    const bs = carry && (carry.baseStats || statsOf(carry.speciesId));
    if (!bs) return 1;
    if (type === "Flying" || type === "Ground") return Math.max(0.25, Math.min(1.3, (115 - (bs.speed || 70)) / 45));
    if (OFFENSE_TRAITS.has(type)) return 1.2;
    if (type === "Poison") return (teamTraitTiers().Electric || 0) >= 1 ? 1.2 : 1;
    return 1;
  }
  // With the game's engine, half the weight is what one more level of the passive does for this team against the
  // next boss (passiveMeasured, which already includes how well it fits the carry); otherwise the hand weight.
  function traitW(type) {
    const hand = (TRAIT_W[type] ?? 1) * traitFit(type);
    let m = null;
    try { m = isTower() ? passiveMeasured(type) : null; } catch (_) { m = null; }
    return (m == null ? hand : 0.5 * hand + 0.5 * m) * (1 + towerLearned("traits", type));
  }
  // In the tower one carry does the work; the rest of the team is there for traits. So a catch's own carry
  // potential counts for less (40%) than in story mode, and traits (towerTraitBonus) for more.
  const TOWER_SOLO_W = 0.4;
  function catchTotal(r, c) {
    let v = r.score;
    if (isTower()) v -= (1 - TOWER_SOLO_W) * (1.5 * (r.carry || 0) + 0.5 * (r.potential || 0));
    return v + towerTraitBonus(c.types, c.traitInfo, c) + (c.shiny ? shinyBonus() : 0) + (c.newDex ? dexBonus() : 0);
  }
  function towerTraitBonus(types, info, card) {
    if (!isTower()) return 0;
    types = types || [];
    const teamTiers = teamTraitTiers();
    let v = 0;
    const add = (type, isNew, progress) => {
      const w = traitW(type);
      const waiting = relicsWaitingOn(type);
      if (isNew) v += 0.8 * w + (waiting ? ((teamTiers[type] || 0) < 1 ? 0.35 : 0.15) * waiting : 0);
      else if (progress) v += 0.3 * w * progress * (1 + 0.5 * waiting);
    };
    if (info && info.length) {
      // progress = how close this catch brings the next tier (1/2 -> 0.5, 3/4 -> 0.75)
      for (const x of info) add(x.type, x.isNew, x.next ? x.have / x.next : 0);
    } else {
      const c = teamTypeCounts(state.team);
      for (const t of types) { const n = c[t] || 0; add(t, (n + 1) % 2 === 0, 0.5); }
    }
    try {
      const need = typeof PASSIVE_REQUIRED_TYPE !== "undefined" ? PASSIVE_REQUIRED_TYPE : {};
      const syn = typeof PASSIVE_SYNERGY_TYPES !== "undefined" ? PASSIVE_SYNERGY_TYPES : {};
      let fast = 0;
      for (const r of state.passives || []) {
        if (!r?.id) continue;
        const e = RELIC_TABLE[r.id] || {};
        if ((need[r.id] && types.includes(need[r.id])) || (e.t && types.includes(e.t))) v += 0.2;      // only works on this type
        else if ((syn[r.id] || []).some(t => types.includes(t))) v += 0.1;                             // marked good with it
        if (SPEED_RELICS.has(r.id) || e.fast) fast++;
      }
      const spe = Number(card?.bs?.speed);
      if (fast && spe) v += 0.15 * Math.min(3, fast) * Math.max(-1, Math.min(1, (spe - 75) / 35));
    } catch (_) {}
    return v;
  }
  // Route planning in the tower: what a catch node can add through traits. Over the ~9 cards a node can show
  // (3 cards, rerolls), the chance one has a given type is about 1 - (1 - 1/12)^9; take the expected best gain.
  // Each extra catch on the same path is worth less (the easy tiers go first).
  function towerCatchNodeValue(catchesBefore) {
    if (!isTower()) return 0;
    const c = teamTypeCounts(state.team);
    const gains = Object.keys(TRAIT_W).map(t => {
      const n = c[t] || 0, w = traitW(t), waiting = relicsWaitingOn(t);
      return (n + 1) % 2 === 0 ? 0.8 * w + 0.3 * waiting : 0.15 * w;
    }).sort((a, b) => b - a);
    const p = 1 - Math.pow(1 - 1 / 12, 9);
    let ev = 0, miss = 1;
    for (const g of gains) { ev += miss * p * g; miss *= 1 - p; }
    const full = (state.team || []).length >= 6 ? 0.35 : 1; // a full team swaps a member out for it
    // The route is re-planned at every node, so catches already taken on this map count too: without them each
    // new catch looked like the first one again and the bot walked from catch to catch skipping the trainers.
    const done = Object.values(state.map?.nodes || {}).filter(n => n && n.visited && n.type === "catch").length;
    return ev * full * Math.pow(0.5, (catchesBefore || 0) + done) * levelNeedFactor();
  }
  // Behind on levels for the next boss, levels come first: a catch gives no levels, a trainer does. The further
  // the carry is below the boss team's top level, the less a catch node counts (-8% a level, down to 15%;
  // 30% with 2 or fewer team members, who still need a team for the traits).
  function levelNeedFactor() {
    try {
      const g = nextGym(), foes = g && g.team && g.team.length ? g.team : null;
      const carry = towerCarry();
      if (!foes || !carry) return 1;
      const gap = Math.max(...foes.map(f => f.level || 0)) - (carry.level || 1);
      const floor = (state.team || []).length <= 2 ? 0.3 : 0.15;
      let f = gap <= 0 ? 1 : Math.max(floor, 1 - 0.08 * gap);
      // The game's engine says how the boss goes at today's levels: when it is lost (Aaron at 4%) and levels
      // turn it, catches wait (down to the floor at 0%, full value from 70%).
      let curve = null;
      try { curve = engineBossCurve(); } catch (_) { curve = null; }
      if (curve && curve.length > 1 && curve[curve.length - 1][1] > curve[0][1] + 0.2) f = Math.min(f, Math.max(floor, Math.min(1, curve[0][1] / 0.7)));
      return f;
    } catch (_) { return 1; }
  }
  // Rough worth of a relic for this team. Levels and raw damage matter most in auto-battles; type relics
  // count by how much of the team has the type.
  // For a carry, relics that make it hit harder or heal it are best; defensive and status relics come last.
  const RELIC_ARCH_W = { damage: 3.5, heal: 3.2, crit: 2.8, xp: 2.6, ko: 2.4, start: 2.2, stats: 2.2, trait: 2, speed: 2, onhit: 1.8, survive: 1.8, drops: 1.3, defense: 1.2, dodge: 1.2, eot: 1.2, status: 1, faint: 0.5, charm: 0.3 };
  // Each relic scored by hand from its in-game description, for a team built around one carry.
  //   v: worth when it fully applies (about 1 = minor, 3 = strong, 4.5 = Power Bracer).
  //   t: it only works on Pokemon of this type ("Your Flying Pokemon ...") - full value only if the carry has it.
  //   trait: it works through this type's trait - full value once the team has that trait (tier 1+).
  //   fast: it pays off when the carry is faster than the enemy (scaled by the carry's base Speed).
  //   f: worked out from the team (Relic Statue, Prism Scale, ...).
  const RELIC_TABLE = {
    // raw damage / attack for everyone
    power_bracer: { v: 4.5 }, execute_dmg: { v: 3.6 }, st_energy_root: { v: 2.8 }, half_twice: { v: 2.6, f: () => 1.4 + 0.7 * Math.min(4, onHitSources()) }, booster_energy: { v: 2.6 },
    st_power_weight: { v: 2 }, st_steel_memory: { v: 2.2 },
    // snowball: boosts that keep stacking during a fight (or, for HP Up, for the whole run) rank highest
    onhit_ramp: { v: 4 }, eot_atk: { v: 4 }, rand_boost: { v: 3.4 }, ko_boost: { v: 3 }, ko_maxhp: { v: 2.6 },
    // ---- Scored from the full relic list (type relics, starter relics, Z-crystals, legendary/shiny) ----
    // t = only for Pokemon of that type (full value when the carry has it); trait = works through that trait.
    bug_critlvl: { v: 1.2, t: "Bug" }, bug_legacy: { v: 2.6, t: "Bug" }, bug_relevel: { v: 2.4, trait: "Bug" }, bug_strip: { v: 2, t: "Bug" },
    covert_cloak: { v: 1.4, t: "Fairy" }, dark_dodge: { v: 2.6 }, dark_lvlcrit: { v: 1.2, t: "Dark" },
    dragon_first_faint_trigger: { v: 1.4, t: "Dragon" }, eject_pack: { v: 1.2 },
    elec_memory: { v: 1.6 }, elec_paralyze_hit: { v: 3.2, trait: "Electric" }, elec_volt_switch: { v: 1.5, t: "Electric" },
    eot_double: { v: 1.8 }, fairy_attract: { v: 2.2, trait: "Fairy" }, fairy_hit_two: { v: 2.2, t: "Fairy" },
    fairy_opening_volley: { v: 2, t: "Fairy" }, fairy_speed_steal: { v: 2, t: "Fairy" },
    fight_focus: { v: 1.4, t: "Fighting" }, fight_steal: { v: 1.4, t: "Fighting" }, fire_fireworks: { v: 1.4, trait: "Fire" },
    ghost_curse: { v: 1.2, trait: "Ghost" }, ghost_dodge: { v: 1.4, trait: "Ghost" }, ghost_heal: { v: 2.4, t: "Ghost" }, ghost_revenge: { v: 1.2, t: "Ghost" },
    ground_counter: { v: 1.4 }, ground_eot_slow: { v: 2 }, ground_ko_boost: { v: 1.6, t: "Ground" }, ground_memory: { v: 2 }, ground_slow_def: { v: 1.6 },
    ice_freeze_boost: { v: 1.8, trait: "Ice" }, ice_freeze_chance: { v: 1.8, trait: "Ice" }, ice_memory: { v: 1.2, trait: "Ice" },
    ice_onhit_double: { v: 2.8, f: () => 1.4 + 0.8 * Math.min(4, onHitSources()) }, // every on-hit effect twice: strong with on-hit relics and traits
    ice_quick_shatter: { v: 2, trait: "Ice" }, ice_shatter_amp: { v: 1.4, trait: "Ice" }, ice_wave: { v: 1.6, trait: "Ice" },
    legend_def: { v: 1, f: () => 0.3 + 1 * teamLegends() }, legend_dmg: { v: 2, f: () => 0.4 + 2 * teamLegends() },
    legend_traits: { v: 1, f: () => 0.3 + 1 * teamLegends() },
    normal_ko_sof: { v: 2.4, t: "Normal" }, odd_incense: { v: 1.6, trait: "Psychic" }, odd_keystone: { v: 1, t: "Ghost" },
    poison_armor: { v: 1.4, trait: "Poison" }, poison_double: { v: 1.6, trait: "Poison" }, poison_drain: { v: 1.6, trait: "Poison" },
    poison_memory: { v: 1.4, trait: "Poison" }, poison_onhit: { v: 3 }, // 2 poison stacks (5% max HP a turn each) on every hit
    poison_pass: { v: 1 }, psychic_seed: { v: 1.2, trait: "Psychic" },
    shiny_def: { v: 1, f: () => 0.3 + 1 * teamShinies() }, shiny_dmg: { v: 1, f: () => 0.3 + 1 * teamShinies() }, shiny_first: { v: 2 },
    sof_onhit: { v: 1.6 }, splash_crit: { v: 0.8, trait: "Psychic" }, splash_more: { v: 1.6, trait: "Psychic" },
    st_ability_capsule: { v: 1.5, t: "Normal" }, st_antidote: { v: 2 }, st_balm_mushroom: { v: 1, t: "Bug" }, st_big_pearl: { v: 1.4, trait: "Water" },
    st_bug_tera: { v: 1.2 }, st_cheri_berry: { v: 2.6, t: "Electric" }, st_chill_drive: { v: 1.4, trait: "Ice" }, st_damp_mulch: { v: 1.6, t: "Ground" },
    st_dragon_gem: { v: 2.2, trait: "Dragon" }, st_eevium_z: { v: 1.5 }, st_elec_tera: { v: 3, trait: "Electric" }, st_fairy_memory: { v: 2, trait: "Fairy" },
    st_fighting_gem: { v: 1.6, t: "Fighting" }, st_fire_gem: { v: 2.6, t: "Fire" }, st_fresh_water: { v: 1.6 }, st_ghost_gem: { v: 1.6, trait: "Ghost" },
    st_ghost_tera: { v: 1.8, trait: "Ghost" }, st_gooey_mulch: { v: 2.4 }, st_grass_gem: { v: 1.6, trait: "Grass" }, st_grass_memory: { v: 2.6, t: "Grass" },
    st_ground_tera: { v: 1.6, trait: "Ground" }, st_heavy_boots: { v: 2, t: "Ground", fast: true }, st_ice_tera: { v: 1.8, t: "Ice" },
    st_love_sweet: { v: 1.6, trait: "Fairy" }, st_luck_incense: { v: 2, t: "Poison" }, st_malicious_armor: { v: 2, t: "Ghost" },
    st_mental_herb: { v: 1.6, trait: "Psychic" }, st_normal_tera: { v: 2.2, trait: "Normal" }, st_occa_berry: { v: 1.8, t: "Ice" },
    st_poke_doll: { v: 1.8, t: "Normal" }, st_power_belt: { v: 2, t: "Fighting" }, st_psychic_memory: { v: 1.2, trait: "Psychic" },
    st_psychic_tera: { v: 1.4, trait: "Psychic" }, st_relic_copper: { v: 1, t: "Steel" }, st_rusted_shield: { v: 2, t: "Steel" },
    st_strawberry_sweet: { v: 2, t: "Fairy" }, st_water_gem: { v: 1.8, trait: "Water" }, st_x_speed: { v: 2.6, trait: "Electric" },
    steel_def_onhit: { v: 1.8, t: "Steel" }, steel_reflect: { v: 1.8, trait: "Steel" }, steel_team_armor: { v: 1, f: () => 0.3 + 0.9 * teamOfType("Steel") },
    water_def_debuff: { v: 1.8, trait: "Water" }, water_drop_shot: { v: 1.6 },
    z_electric: { v: 2.6, t: "Electric" }, z_fairy: { v: 1.2, t: "Fairy" }, z_fighting: { v: 1.6, trait: "Fighting" }, z_ghost: { v: 1.8, t: "Ghost" },
    z_grass: { v: 1.6, t: "Grass" }, z_ice: { v: 1.6, t: "Ice" }, z_poison: { v: 1.2 }, z_psychic: { v: 1.6, trait: "Psychic" }, z_rock: { v: 1.6, t: "Rock" },
    z_steel: { v: 1.8, t: "Steel" }, z_water: { v: 1.4, trait: "Water" },
    // HP Up: +2 max HP for the rest of the run per KO, to whoever lands it - mostly the carry. Grows with every
    // fight left: worth a lot early in a stage (dozens of KOs to come), little near its end.
    nko_maxhp: { v: 3, f: () => { const left = Math.max(0, 1 - (Number(state.endlessMapsCleared) || 0) % 9 / 9); return 1.2 + 2.4 * left; } },
    rand_start: { v: 3 }, // also raises the boost cap from +10 to +20
    st_sun_stone: { v: 2.4, f: () => 2.4 + 0.4 * snowballCount() }, stat_amp: { v: 2.2, f: () => 2.2 + 0.4 * snowballCount() },
    berry_juice: { v: 2, f: () => 2 + 0.4 * snowballCount() },
    st_relic_crown: { v: 3.2 }, nerf_punish: { v: 1.4 }, mirror_atk: { v: 1.2 }, z_ground: { v: 2.5, trait: "Ground" },
    // crits
    crit_lifesteal: { v: 3.4 }, crit_overflow: { v: 3 }, crit_boost: { v: 3.4 }, crit_flinch: { v: 2.2 },
    // healing
    lifesteal: { v: 3.6 }, heal_stats: { v: 1.8 }, absorb_bulb: { v: 1.2 }, heal_boost: { v: 1.2 },
    // levels
    exp_share: { v: 4 }, post_combat_lvl: { v: 3 }, z_bug: { v: 2.5, trait: "Bug" }, st_bug_memory: { v: 2.5, trait: "Bug" },
    // speed (a fast carry hits first)
    lead_speed: { v: 2.4 }, speed_start: { v: 2.2 }, speed_diff: { v: 2.6, fast: true }, sof_double: { v: 1.8, f: () => startTraitTiers() >= 1 ? 2.4 : 0.8 },
    flying_speed: { v: 3.2, t: "Flying", fast: true }, flying_stage_dmg: { v: 2.6, f: () => speedSources() ? 3.4 : 1.2 },
    st_flying_gem: { v: 2.4, t: "Flying", f: () => speedSources() ? 3.4 : 1.4 }, // no cap: grows with every Speed boost
    st_flying_memory: { v: 3.4, t: "Flying", fast: true },
    flying_dodge: { v: 2.6, t: "Flying", fast: true }, z_flying: { v: 2.2, t: "Flying", f: () => speedSources() ? 2.6 : 1 },
    st_charti_berry: { v: 1.4, t: "Flying" }, blunder_policy: { v: 1 },
    // survival
    sturdy: { v: 2.6 }, shield_guard: { v: 2.2 }, clear_amulet: { v: 2.2 }, enemy_recoil: { v: 1.6 }, poison_guard: { v: 1.2 },
    def_onhit_all: { v: 1.2 }, eot_def: { v: 1 }, slow_armor: { v: 0.8 }, all_half: { v: 0.3 }, spa_specs: { v: 0.8 },
    debuff_mirror_buff: { v: 1 }, rand_nerf: { v: 1.6 }, enigma_berry: { v: 1.4 }, binding_band: { v: 1 }, fairy_gem: { v: 1 },
    // Rock
    st_relic_statue: { v: 3.5, t: "Rock", f: () => statueValue() }, st_rock_gem: { v: 0.8, t: "Rock" }, rock_legacy: { v: 0.8, trait: "Rock" },
    rock_overcap: { v: 0.6 }, rock_memory: { v: 0.6 },
    // Fire / Fighting / Normal / Steel / Dark / Dragon / Ground carries
    z_dragon: { v: 2.4, trait: "Dragon" }, dragon_ko_speed: { v: 2, t: "Dragon" },
    fire_start_atk: { v: 2.8, trait: "Fire" }, fire_memory: { v: 2.2, trait: "Fire" }, st_fire_tera: { v: 2.2, trait: "Fire" }, z_fire: { v: 2, trait: "Fire" },
    fight_dmg: { v: 3.8, t: "Fighting" }, fight_second: { v: 2.2, t: "Fighting" }, fight_def: { v: 2, t: "Fighting" },
    normal_recoil: { v: 3.4, t: "Normal" }, normal_growhp: { v: 2.6, t: "Normal" }, normal_rest: { v: 2.2, t: "Normal" }, z_normal: { v: 2.4, t: "Normal" },
    steel_hurt_dmg: { v: 3, t: "Steel" }, dark_splash: { v: 2.8, t: "Dark" }, st_dark_gem: { v: 3, t: "Dark" }, st_dark_tera: { v: 2.4, t: "Dark" }, z_dark: { v: 2.4, t: "Dark" },
    dragon_first_double: { v: 3.2, t: "Dragon" }, dragon_first_crit: { v: 1.6, t: "Dragon" }, st_dragon_tera: { v: 2.4, t: "Dragon" }, st_dragon_skull: { v: 2, t: "Dragon" },
    ground_outspeed_dmg: { v: 3.2, t: "Ground", fast: true }, grass_leech: { v: 2.8, t: "Grass" }, elec_chaos: { v: 4.5, t: "Electric" },
    // other
    dmg_cap: { v: 1.8, f: () => 0.6 * Object.keys(teamTypeCounts(state.team)).length }, no_item_buff: { v: 1, f: () => 0.5 * (state.team || []).filter(m => m && !m.heldItem).length },
    dowsing_machine: { v: 3.5 }, rotom_catalog: { v: 2.5 }, oval_charm: { v: 0.8 }, shiny_rate: { v: 0.2 }, legend_catch: { v: 1.2 },
    st_big_nugget: { v: 0.2 }, iron_ball: { v: -5 },
    ec_boost_levels: { v: 6 }, ec_catch_level: { v: 2.2 } // tower run buffs: Power Surge (+10 levels now), Veteran Scout
  };
  // Owned relics/traits that keep adding stat boosts in a fight; Sun Stone, Power Lens and Berry Juice scale with them.
  function teamLegends() { try { return (state.team || []).filter(m => m && typeof LEGENDARY_ID_SET !== "undefined" && LEGENDARY_ID_SET.has(typeof getEvoLineRoot === "function" ? getEvoLineRoot(m.speciesId) : m.speciesId)).length; } catch (_) { return 0; } }
  function teamShinies() { return (state.team || []).filter(m => m && (m.isShiny || m.isAurora)).length; }
  function teamOfType(t) { return (state.team || []).filter(m => m && (m.types || []).includes(t)).length; }
  function snowballCount() {
    const ids = new Set((state.passives || []).map(p => p.id));
    let n = ["onhit_ramp", "eot_atk", "rand_boost", "ko_boost", "crit_boost", "rand_start", "booster_energy", "speed_start", "lead_speed"].filter(id => ids.has(id)).length;
    const t = teamTraitTiers();
    if ((t.Dragon || 0) >= 1) n++;
    if ((t.Fire || 0) >= 1) n++;
    if ((t.Flying || 0) >= 1) n++;
    return Math.min(n, 4);
  }
  function carryStats() { const c = towerCarry(); return c ? (c.baseStats || statsOf(c.speciesId)) : null; }
  // Relic Statue: Rock Pokemon attack with DEF instead of ATK (Sp.DEF instead of Sp.ATK). Good only for a carry
  // whose defense is higher than the attack stat it uses - bad for a hard hitter like Aerodactyl (ATK 105, DEF 65).
  function statueValue() {
    const b = carryStats();
    if (!b) return 1;
    const phys = (b.atk || 0) >= (b.special || 0);
    const r = phys ? (b.def || 1) / Math.max(1, b.atk || 1) : (b.spdef || 1) / Math.max(1, b.special || 1);
    return 0.2 + 3.5 * Math.max(0, Math.min(1, (r - 0.9) / 0.5));
  }
  function teamTraitTiers() {
    try { if (typeof computeTraitTiers === "function") { const t = computeTraitTiers(state.team || [], 0, state.passives || []); if (t && typeof t === "object") return t; } } catch (_) {}
    const c = teamTypeCounts(state.team), t = {};
    for (const k in c) t[k] = Math.floor(c[k] / 2);
    return t;
  }
  const startTraitTiers = () => { const t = teamTraitTiers(); return ["Fire", "Flying", "Ground", "Normal", "Fairy"].reduce((a, k) => a + (t[k] || 0), 0); };
  // Does the team get Speed boosts (Flying trait, Salac Berry, Quick Powder)? Swift Wing and Flying Gem need them.
  const speedSources = () => (teamTraitTiers().Flying || 0) >= 1 || (state.passives || []).some(p => p.id === "speed_start" || p.id === "lead_speed");
  // Effects that run on every hit: Macho Brace (two half hits) and Casteliacone (on-hit effects run twice) are only
  // as good as these. Big Root, Shell Bell-like relics, crit relics, and the Grass/Electric/Ice/Dark/Poison traits.
  const ON_HIT_RELICS = new Set(["lifesteal", "crit_lifesteal", "crit_boost", "onhit_ramp", "elec_paralyze_hit", "elec_chaos", "rand_boost", "nerf_punish", "ground_counter"]);
  function onHitSources() {
    const t = teamTraitTiers();
    let n = ["Grass", "Electric", "Ice", "Dark", "Poison"].filter(k => (t[k] || 0) >= 1).length;
    for (const p of state.passives || []) if (ON_HIT_RELICS.has(p.id)) n++;
    const h = towerCarry()?.heldItem?.id;
    if (h === "shell_bell" || h === "scope_lens" || h === "kings_rock") n++;
    return n;
  }
  // ---- Tower learning (like the story brain, it learns by itself): after each tower run, every relic held and
  // every trait reached is credited with how far the run got (bosses beaten). Relics/traits from runs that went
  // further than average get a bonus, ones from short runs a penalty (at most +-50%, shrunk while data is thin).
  const TOWER_LEARN_KEY = "pokelikeBotTowerLearn";
  function towerLearn() {
    try { const d = JSON.parse(localStorage.getItem(TOWER_LEARN_KEY) || "null"); if (d && d.relics) return d; } catch (_) {}
    return { runs: 0, prog: 0, relics: {}, traits: {}, cur: null };
  }
  function towerLearnSave(d) { try { localStorage.setItem(TOWER_LEARN_KEY, JSON.stringify(d)); } catch (_) {} }
  function towerLearned(kind, key) {
    const d = towerLearn(), s = d[kind]?.[key];
    if (!s || !s.n || !d.runs) return 0;
    const avg = d.prog / d.runs;
    const diff = (s.prog / s.n - avg) / (avg + 1);
    return Math.max(-0.5, Math.min(0.5, diff * s.n / (s.n + 4)));
  }
  // Called every tick in a tower run: remember the relics held and the best trait tiers of this run.
  let towerLearnSig = "";
  function towerLearnTrack() {
    const d = towerLearn();
    if (!d.cur || d.cur.seed !== state.runSeed) d.cur = { seed: state.runSeed, relics: [], traits: {}, done: false };
    for (const p of state.passives || []) if (p?.id && !d.cur.relics.includes(p.id)) d.cur.relics.push(p.id);
    for (const [k, v] of Object.entries(teamTraitTiers())) if (v > (d.cur.traits[k] || 0)) d.cur.traits[k] = v;
    // The game's own count of tower maps cleared = bosses beaten (boss fight results can go unreported).
    const cleared = Number(state.endlessMapsCleared) || 0;
    if (cleared > (d.cur.cleared || 0)) d.cur.cleared = cleared;
    const sig = JSON.stringify(d.cur);
    if (sig !== towerLearnSig) { towerLearnSig = sig; towerLearnSave(d); }
  }
  // At the end of a tower run: credit everything with the bosses this run beat. Returns the progress.
  function towerLearnRecord() {
    const d = towerLearn();
    if (!d.cur || d.cur.done) return null;
    const seed = d.cur.seed;
    const wins = (window.__pokelikeBotFights || loadFights()).filter(f => f.run === seed && f.tower && f.boss && f.result === "win").length;
    const prog = Math.max(wins, d.cur.cleared || 0);
    d.runs++; d.prog += prog;
    for (const id of d.cur.relics) { const s = d.relics[id] || (d.relics[id] = { n: 0, prog: 0 }); s.n++; s.prog += prog; }
    for (const [k, v] of Object.entries(d.cur.traits)) if (v >= 1) { const s = d.traits[k] || (d.traits[k] = { n: 0, prog: 0 }); s.n++; s.prog += prog; }
    d.cur.done = true;
    towerLearnSave(d);
    console.log(`[Pokelike Bot] tower run learned: ${prog} boss(es) beaten, relics ${d.cur.relics.join(", ") || "-"}`);
    return prog;
  }
  // ---- Relics measured with the game's battle engine ----
  // In-fight relics are played out: the next boss fight with and without the relic (same random numbers), and
  // the same for Power Bracer (+20% damage, hand value 4.5) as the yardstick. measured = 4.5 x gain / Bracer's
  // gain, so a relic that helps this team against this boss twice as much as Bracer reads 9. The final value is
  // half the hand-set value (which also knows the later fights and snowballing) and half the measurement.
  // Relics that act outside fights (levels, XP, catches, shinies, extra relics, charms) keep the hand value.
  const RUN_LONG_RELICS = new Set(["rotom_catalog", "bug_relevel", "post_combat_lvl", "ko_maxhp", "exp_share", "shiny_rate", "legend_catch", "oval_charm",
    "dowsing_machine", "st_eevium_z", "st_bug_tera", "st_bug_memory", "z_bug"]);
  const isRunLongRelic = r => !r || !r.id || RUN_LONG_RELICS.has(r.id) || /\bcharm\b/i.test(String(r.desc || ""));
  const keyOfSim = sim => (sim.wonShare != null ? sim.wonShare : sim.won ? 1 : 0) * 10 + (sim.margin || 0);
  let relicMeasureCtx = null;
  function relicMeasureContext() {
    if (!isTower() || !gameSimReady()) return null;
    const g = nextGym(), foes = g && g.team && g.team.length ? g.team : null;
    if (!foes || !foes.every(f => f.baseStats)) return null;
    // Relics are measured on the team the bot is building (the build plan), not only the one it has now.
    let plan = null;
    try { plan = buildPlan(); } catch (_) { plan = null; }
    const ck = JSON.stringify([foes.map(f => [f.speciesId, f.level]), (state.team || []).map(m => m && [m.speciesId, m.level, m.heldItem?.id]), (state.passives || []).map(p => p.id), plan ? plan.label : null]);
    if (relicMeasureCtx && relicMeasureCtx.ck === ck) return relicMeasureCtx;
    const measureOn = team => {
      const order = team ? team.map((_, i) => i) : bestOrder(foes, true)?.order;
      if (!order) return null;
      const pool = typeof PASSIVE_ITEM_POOL !== "undefined" ? PASSIVE_ITEM_POOL : [];
      const mine = state.passives || [];
      const tr = g.trainer || foes.trainer;
      const runOn = fs => (list, tierAdd) => { const x = gameSim(fs, true, order, tr, { passives: list, tierAdd, team: team || undefined }); return x ? keyOfSim(x) : null; };
      const shareOf = fs => gameSim(fs, true, order, tr, { passives: mine, team: team || undefined })?.wonShare;
      // A fight we win (or lose) every time shows nothing a relic does: play the boss some levels up (or down)
      // until it is a contest, so easy bosses (Koga at 4-1-1) still give a measurement.
      const bossAt = st => { if (!st) return foes; const f2 = foes.map(f => shiftLevel(f, st)); f2.trainer = foes.trainer; return f2; };
      const pick = contestStep(st => shareOf(bossAt(st)), up => (up ? CONTEST_UP : CONTEST_DOWN));
      const stress = pick ? pick.st : 0, fs = bossAt(stress);
      const run = runOn(fs);
      const base = run(mine);
      // Bracer's gain: added if we don't have it, or what removing ours costs.
      const pb = pool.find(x => x.id === "power_bracer") || { id: "power_bracer" };
      const hasPb = mine.some(x => x.id === "power_bracer");
      const pbOther = hasPb ? run(mine.filter(x => x.id !== "power_bracer")) : run([...mine, pb]);
      if (base == null || pbOther == null) return null;
      const pbGain = hasPb ? base - pbOther : pbOther - base;
      return { ck, foes: fs, order, base, pbGain, run, stress, cache: new Map(), tiers: new Map(), boss: g.name, plan: team ? plan.label : null };
    };
    // On the planned team first; if Power Bracer shows no clear gain there (no scale), on the team we have.
    let ctx = plan ? measureOn(planTeam(plan.slots)) : null;
    if (!ctx || !(ctx.pbGain > 0.05)) ctx = measureOn(null) || ctx;
    relicMeasureCtx = ctx;
    return relicMeasureCtx;
  }
  // Measured worth of relic r for this team on the next boss, in hand-value units (null if it can't be measured).
  function relicMeasured(r) {
    if (isRunLongRelic(r)) return null;
    const ctx = relicMeasureContext();
    if (!ctx || !(ctx.pbGain > 0.05)) return null; // Bracer must make a visible difference, or the scale is noise
    if (ctx.cache.has(r.id)) return ctx.cache.get(r.id);
    const mine = state.passives || [];
    const owned = mine.some(x => x.id === r.id);
    const other = owned ? ctx.run(mine.filter(x => x.id !== r.id)) : ctx.run([...mine, r]);
    const gain = other == null ? null : owned ? ctx.base - other : other - ctx.base;
    const v = gain == null ? null : Math.max(-5, Math.min(9, 4.5 * gain / ctx.pbGain));
    ctx.cache.set(r.id, v);
    return v;
  }
  // Passive weights measured the same way: the next boss fight with one more level of that passive for our team,
  // in Power Bracer units (Bracer = 1.5, about what one Fire level, +1 ATK stage = +30% damage, should be worth).
  // Bug (levels after fights) acts outside the fight and is not measured.
  function passiveMeasured(type) {
    if (type === "Bug") return null;
    let ctx = null;
    try { ctx = relicMeasureContext(); } catch (_) { ctx = null; }
    if (!ctx || !(ctx.pbGain > 0.05)) return null;
    if (ctx.tiers.has(type)) return ctx.tiers.get(type);
    const other = ctx.run(state.passives || [], { [type]: 1 });
    const v = other == null ? null : Math.max(0.1, Math.min(3, 1.5 * (other - ctx.base) / ctx.pbGain));
    ctx.tiers.set(type, v);
    return v;
  }
  // A measuring fight should be a contest: a relic or a catch can't change a fight we always win or always lose.
  // shareAt(step) = our win share with the fight shifted by step (step > 0 makes it harder for us). Walks in
  // the needed direction until the share crosses 50% and keeps the step closest to it (fine steps: a jump from
  // 10% to 90% in one 5-level step left Power Bracer nothing to show).
  const CONTEST_UP = [2, 4, 6, 8, 11, 14, 18, 24, 32, 40], CONTEST_DOWN = [-2, -4, -6, -8, -11, -14, -18, -24, -32];
  function contestStep(shareAt, stepsFor) {
    const w0 = shareAt(0);
    if (w0 == null) return null;
    let best = { st: 0, w: w0 };
    if (w0 >= 0.3 && w0 <= 0.7) return best;
    const harder = w0 > 0.5;
    for (const st of stepsFor(harder)) {
      const w = shareAt(st);
      if (w == null) break;
      if (Math.abs(w - 0.5) < Math.abs(best.w - 0.5)) best = { st, w };
      if (harder ? w <= 0.5 : w >= 0.5) break;
    }
    return best;
  }
  // ---- Catches measured with the game's engine (tower) ----
  // Each catch card is played into the boss fights ahead: the next boss and the region's last boss, with the
  // card added to the team (or in place of a member when the team is full), in the form it will have at that
  // level (resolveEvoForLevel), with its line's permanent stat buffs. The gain over our team as it is counts
  // in Power Bracer units: Bracer's gain in the same fight = CATCH_PB_POINTS catch points.
  // Fights are played as a contest: when the boss is lost at today's levels our team (and the card) are played
  // some levels up, about the levels we would have by then; when it is won every time, the boss is played up.
  // 0.4: the spread of the measured half matches the hand half over catch cards in real fights (tests/tune.js
  // with Struggle for immune targets: 0.29 and 0.37 in carry builds, 0.48 on other teams), so the two count
  // equally. (Before Struggle it read 0.45-0.8; 2.5 made the measurement three times louder than the hand.)
  const CATCH_PB_POINTS = 0.4;
  let catchMeasureCtx = null;
  function catchTemplate() {
    const team = (state.team || []).filter(Boolean), carry = towerCarry();
    return team.find(m => m !== carry) || carry || team[0] || null;
  }
  // A team member as the game would make it for `card` at level lvl (moves come from species, types and move
  // tier at fight time, so a cleaned copy of a teammate with the new species is enough).
  function catchCandidate(card, lvl) {
    const tpl = catchTemplate();
    if (!tpl || !card || card.id == null) return null;
    let fid = card.id;
    try { if (typeof resolveEvoForLevel === "function") { const f = resolveEvoForLevel(card.id, lvl); if (typeof f === "number") fid = f; } } catch (_) {}
    const d = dexById(fid) || dexById(card.id);
    const bs = statsOf(fid) || d?.baseStats || card.bs;
    if (!bs) return null;
    const c = cloneMon(tpl);
    for (const k of Object.keys(c)) if (k.startsWith("_") || /^(tmMove|statBuffs|heldItem|isAurora|augment|mega|fusion)/i.test(k)) delete c[k];
    const team = (state.team || []).filter(Boolean), carry = towerCarry();
    const tiers = team.filter(m => m !== carry).map(m => m.moveTier ?? 1);
    Object.assign(c, { speciesId: fid, name: d?.name || card.name, types: fid === card.id && card.types?.length ? [...card.types] : [...(d?.types || card.types || [])],
      baseStats: { ...bs }, level: lvl, moveTier: tiers.length ? Math.min(...tiers) : 1, heldItem: null, isShiny: !!card.shiny, _uid: -1 - Math.floor(Math.random() * 1e9) });
    try {
      if (typeof loadPersistentBuffs === "function" && typeof getEvoLineRoot === "function") {
        const buf = loadPersistentBuffs()[getEvoLineRoot(fid)];
        if (buf && Object.keys(buf).length) c.statBuffs = { ...buf };
      }
    } catch (_) {}
    const hp = typeof calcHp === "function" ? calcHp(bs.hp, lvl) : Math.floor(((bs.hp || 50) * lvl) / 50) + lvl + 10;
    c.maxHp = Math.max(1, Math.floor(hp * (1 + 0.05 * (c.statBuffs?.hp || 0))));
    c.currentHp = c.maxHp;
    return c;
  }
  // One boss as a measuring context: the fight shifted to a contest, our team's order, base result, Bracer's gain.
  function catchBossCtx(g) {
    const foes0 = g && g.team && g.team.length ? g.team : null;
    if (!foes0 || !foes0.every(f => f.baseStats)) return null;
    const team = (state.team || []).filter(Boolean);
    const order = bestOrder(foes0, true)?.order;
    if (!order || order.length !== team.length) return null;
    const tr = g.trainer || foes0.trainer, mine = state.passives || [];
    const sim = (t, foes, list, extra) => gameSim(foes, true, t.order || order, tr, { team: t.team || t, passives: list || mine, ...(extra || {}) });
    // Lost now: our team (and the card) some levels up. Won every time: the boss some levels up.
    const bossAt = st => { if (!st) return foes0; const f2 = foes0.map(f => shiftLevel(f, st)); f2.trainer = foes0.trainer; return f2; };
    const at = st => st >= 0 ? sim(team, bossAt(st)) : sim(team.map(m => shiftLevel(m, -st)), foes0);
    // st > 0: boss up; st < 0: us up by -st.
    const pick = contestStep(st => at(st)?.wonShare, up => (up ? CONTEST_UP : CONTEST_DOWN));
    if (!pick) return null;
    const add = pick.st < 0 ? -pick.st : 0, foes = pick.st > 0 ? bossAt(pick.st) : foes0, base = at(pick.st);
    if (!base) return null;
    const ours = add ? team.map(m => shiftLevel(m, add)) : team.map(m => m);
    const pb = (typeof PASSIVE_ITEM_POOL !== "undefined" ? PASSIVE_ITEM_POOL : []).find(x => x.id === "power_bracer") || { id: "power_bracer" };
    const hasPb = mine.some(x => x.id === "power_bracer");
    const other = sim(ours, foes, hasPb ? mine.filter(x => x.id !== "power_bracer") : [...mine, pb]);
    const b0 = keyOfSim(base);
    if (!other) return null;
    const pbGain = hasPb ? b0 - keyOfSim(other) : keyOfSim(other) - b0;
    if (!(pbGain > 0.05)) return null;
    return { name: g.name, foes, add, order, ours, base: b0, pbGain, run: (t, extra) => { const x = sim(t, foes, null, extra); return x ? keyOfSim(x) : null; }, cache: new Map() };
  }
  function catchMeasureContext() {
    if (!isTower() || !gameSimReady()) return null;
    const bosses = towerBosses(), i = towerMapIndex();
    const next = bosses[i], last = bosses[bosses.length - 1];
    if (!next) return null;
    const ck = JSON.stringify([i, bosses.map(g => g.name), (state.team || []).map(m => m && [m.speciesId, m.level, m.heldItem?.id]), (state.passives || []).map(p => p.id)]);
    if (catchMeasureCtx && catchMeasureCtx.ck === ck) return catchMeasureCtx;
    const list = [];
    try { const c = catchBossCtx(next); if (c) list.push({ ...c, w: last && last !== next ? 0.6 : 1 }); } catch (_) {}
    try { if (last && last !== next) { const c = catchBossCtx(last); if (c) list.push({ ...c, w: 0.4 }); } } catch (_) {}
    if (list.length === 1) list[0].w = 1;
    catchMeasureCtx = { ck, list };
    return catchMeasureCtx;
  }
  // Measured worth of catching card (replace = team index it takes the place of, or null to add it), in catch
  // points; null when nothing could be measured.
  function catchMeasured(card, replace = null) {
    if (!card || card.id == null) return null;
    const ctx = catchMeasureContext();
    if (!ctx || !ctx.list.length) return null;
    let v = 0, w = 0;
    for (const c of ctx.list) {
      const key = `${card.id}:${card.level}:${card.shiny ? 1 : 0}:${replace}`;
      let g = c.cache.get(key);
      if (g === undefined) {
        g = null;
        const cand = catchCandidate(card, Math.max(1, (card.level || 1) + c.add));
        if (cand) {
          let team, order;
          if (replace == null) { team = [...c.ours, cand]; order = [...c.order, c.ours.length]; }
          else { team = c.ours.slice(); team[replace] = cand; order = c.order; }
          const x = c.run({ team, order });
          if (x != null) g = Math.max(-4, Math.min(8, CATCH_PB_POINTS * (x - c.base) / c.pbGain));
        }
        c.cache.set(key, g);
      }
      if (g != null) { v += c.w * g; w += c.w; }
    }
    return w > 0 ? v / w : null;
  }
  // ---- Build planner (tower) ----
  // A tower run is won by the carry plus the right passives: the teammates are there to switch passives on
  // (passive level = members of that type / 2, rounded down; the carry counts). Which passives depends on the carry
  // and the bosses: on the real engine the same Thundurus went from 0% to 100% against one boss by build alone.
  // Catches one at a time can't see that: the first Pokemon of a type adds nothing until the second comes.
  // So the bot picks a build to aim for and judges catches, swaps and relics by it:
  //   1. Every passive at level 1 and 2 on our current team (one more level each, like passiveMeasured) against
  //      the next boss and the region's last boss (the catch measuring fights, played as contests).
  //   2. The best combinations of those that fit in the 5 teammate slots (a passive the carry's type shares needs
  //      one teammate less) are played with real bodies: our teammates that fit first, then a stand-in Pokemon of
  //      that type at our teammates' level (single-typed, ordinary stats).
  //   3. The best one is the plan, re-made when the team, relics, carry or bosses change.
  // Plan value = its gain over our team now, in Power Bracer units. Each missing slot of the plan carries an equal
  // share of that gain: catches that fill one get it, members that hold one keep it.
  let buildPlanCache = null;
  const standInCache = {};
  function standIn(type) {
    if (type in standInCache) return standInCache[type];
    let best = null;
    try {
      // The game's Pokedex is keyed by id (entries carry no id of their own).
      const all = Object.entries(window.__POKEDEX__ || {}).filter(([, d]) => d && d.baseStats && Array.isArray(d.types) && d.types.includes(type)).map(([k, d]) => ({ ...d, id: d.id ?? d.speciesId ?? Number(k) }));
      const bst = d => Object.values(d.baseStats).reduce((a, b) => a + (Number(b) || 0), 0);
      const pool = all.filter(d => d.types.length === 1).length ? all.filter(d => d.types.length === 1) : all;
      for (const d of pool) { const v = Math.abs(bst(d) - 450); if (!best || v < best.v) best = { d, v }; }
    } catch (_) {}
    const d = best ? best.d : null;
    return (standInCache[type] = d ? { id: d.id ?? d.speciesId, name: d.name, types: [type] } : null);
  }
  const planCarry = () => towerCarry();
  const mates = () => (state.team || []).filter(m => m && m !== planCarry());
  // Teammate slots a passive level costs: two members per level, the carry's own type counts once.
  const slotCost = (type, level) => Math.max(0, 2 * level - ((planCarry()?.types || []).includes(type) ? 1 : 0));
  // The team for a plan ({type: slots}) at teammate level lvl: our teammates that fit first, then stand-ins;
  // free slots keep our other teammates.
  function planTeam(slots, lvlAdd = 0) {
    const carry = planCarry();
    if (!carry) return null;
    const pool = mates().slice(), out = [], used = new Set();
    const mateLv = pool.length ? Math.round(pool.reduce((a, m) => a + (m.level || 1), 0) / pool.length) : Math.max(1, (carry.level || 1) - 8);
    for (const [t, k] of Object.entries(slots)) {
      for (let i = 0; i < k; i++) {
        const m = pool.find(x => !used.has(x) && (x.types || []).includes(t));
        if (m) { used.add(m); out.push(m); continue; }
        const st = standIn(t);
        const c = st ? catchCandidate({ id: st.id, name: st.name, level: mateLv, types: st.types }, mateLv) : null;
        if (c) { c.types = [t]; out.push(c); }
      }
    }
    for (const m of pool) if (out.length < 5 && !used.has(m)) { used.add(m); out.push(m); }
    const team = [carry, ...out.slice(0, 5)];
    return lvlAdd ? team.map(m => shiftLevel(m, lvlAdd)) : team;
  }
  function buildPlan() {
    if (!isTower() || !gameSimReady() || !planCarry()) return null;
    try { if (localStorage.getItem("pokelikeBotBuildPlan") === "0") return null; } catch (_) {}
    const ck = JSON.stringify([towerMapIndex(), towerBosses().map(g => g.name), planCarry().speciesId, (state.team || []).map(m => m && m.speciesId), (state.passives || []).map(p => p.id)]);
    if (buildPlanCache && buildPlanCache.ck === ck) return buildPlanCache.plan;
    buildPlanCache = { ck, plan: null };
    const ctx = catchMeasureContext();
    if (!ctx || !ctx.list.length) return null;
    const types = Object.keys(typeof TRAIT_DESCRIPTIONS !== "undefined" ? TRAIT_DESCRIPTIONS : TRAIT_W).filter(t => t !== "Bug");
    // 1. Each passive at level 1 and 2 on our team (Bracer units, weighted over the bosses).
    const tiersNow = (() => { try { return computeTraitTiers(state.team.filter(Boolean), 0, state.passives || []) || {}; } catch (_) { return {}; } })();
    const one = {};
    for (const t of types) {
      one[t] = [0, 0, 0];
      for (const L of [1, 2]) {
        const add = L - (tiersNow[t] || 0);
        if (add <= 0) { one[t][L] = one[t][L - 1]; continue; }
        let v = 0, w = 0;
        for (const c of ctx.list) { const x = c.run({ team: c.ours, order: c.order }, { tierAdd: { [t]: add } }); if (x != null) { v += c.w * (x - c.base) / c.pbGain; w += c.w; } }
        one[t][L] = w ? v / w : 0;
      }
    }
    // 2. Combinations of the 6 best passives within 5 slots, ranked by the summed estimate; the top ones played.
    const top = types.slice().sort((a, b) => Math.max(one[b][1], one[b][2]) - Math.max(one[a][1], one[a][2])).slice(0, 6);
    const combos = [];
    const walk = (i, slots, left, est) => {
      if (i === top.length) { if (Object.keys(slots).length) combos.push({ slots: { ...slots }, est }); return; }
      const t = top[i];
      walk(i + 1, slots, left, est);
      for (const L of [1, 2, 3]) {
        const cost = slotCost(t, L);
        if (cost > left || cost === 0 && L > 1) break;
        const gain = L <= 2 ? one[t][L] : one[t][2] * 1.3;
        if (gain <= 0.05) continue;
        walk(i + 1, cost ? { ...slots, [t]: cost } : slots, left - cost, est + gain);
      }
    };
    walk(0, {}, 5, 0);
    combos.sort((a, b) => b.est - a.est);
    const playOn = slots => {
      let v = 0, w = 0;
      for (const c of ctx.list) {
        const team = planTeam(slots, c.add);
        if (!team) return null;
        const x = c.run({ team, order: team.map((_, i) => i) });
        if (x != null) { v += c.w * (x - c.base) / c.pbGain; w += c.w; }
      }
      return w ? v / w : null;
    };
    const tried = [];
    for (const cb of combos.slice(0, 8)) { const v = playOn(cb.slots); if (v != null) tried.push({ ...cb, v }); }
    tried.sort((a, b) => b.v - a.v);
    const best = tried[0];
    if (!best || best.v <= 0.15) return null; // nothing clearly better than the team we have
    const levels = {};
    for (const [t, k] of Object.entries(best.slots)) levels[t] = Math.floor((k + ((planCarry()?.types || []).includes(t) ? 1 : 0)) / 2);
    const plan = { slots: best.slots, levels, value: best.v, alts: tried.slice(1, 4), vs: ctx.list.map(c => c.name),
      label: Object.entries(levels).map(([t, L]) => `${t} ${L}`).join(" + ") };
    buildPlanCache.plan = plan;
    console.log(`[Pokelike Bot] build plan for ${planCarry().name}: ${plan.label} (teammate slots ${Object.entries(plan.slots).map(([t, k]) => `${k} ${t}`).join(", ")}; +${plan.value.toFixed(2)} Power Bracers vs ${plan.vs.join(" and ")} over the team now) | others: ${plan.alts.map(a => `${Object.entries(a.slots).map(([t, k]) => `${k} ${t}`).join("+")} ${a.v.toFixed(2)}`).join(", ")}`);
    logDecision("build", [{ n: plan.label, v: plan.value }, ...plan.alts.map(a => ({ n: Object.entries(a.slots).map(([t, k]) => `${k}x${t}`).join("+"), v: a.v }))], plan.label, { carry: planCarry().name });
    return plan;
  }
  // Planned slots still open, given the teammates (without the one at index `without`, if any).
  function planMissing(plan, without = null) {
    const left = mates().filter(m => state.team.indexOf(m) !== without);
    const used = new Set(), miss = {};
    for (const [t, k] of Object.entries(plan.slots)) {
      let have = 0;
      for (const m of left) if (have < k && !used.has(m) && (m.types || []).includes(t)) { used.add(m); have++; }
      if (k - have > 0) miss[t] = k - have;
    }
    return miss;
  }
  // Catch points for each open slot: the plan's gain shared over the slots still missing (at most 2).
  function planSlotValue(plan) {
    const n = Object.values(planMissing(plan)).reduce((a, b) => a + b, 0);
    return n ? Math.min(2, CATCH_PB_POINTS * plan.value / n) : 0;
  }
  // What catching card does for the plan: + a slot's share for each open planned type it brings, - the same if
  // the member it replaces held a planned slot that then opens.
  function buildCatchBonus(card, replace = null) {
    let plan = null;
    try { plan = buildPlan(); } catch (_) { plan = null; }
    if (!plan || !card) return 0;
    const per = planSlotValue(plan) || Math.min(2, CATCH_PB_POINTS * plan.value / 5);
    const before = planMissing(plan), after = replace == null ? before : planMissing(plan, replace);
    let v = 0;
    for (const t of new Set(card.types || [])) if ((after[t] || 0) > 0) v += per;
    for (const t of Object.keys(after)) v -= per * Math.max(0, (after[t] || 0) - (before[t] || 0));
    return v;
  }
  // Keep value of member i for the plan: a planned slot it holds (only it) is worth a slot's share.
  function buildKeepBonus(i) {
    let plan = null;
    try { plan = buildPlan(); } catch (_) { plan = null; }
    if (!plan || !state.team?.[i] || isCarryAt(i)) return 0;
    const before = planMissing(plan), after = planMissing(plan, i);
    let n = 0;
    for (const t of Object.keys(after)) n += Math.max(0, (after[t] || 0) - (before[t] || 0));
    return n * (planSlotValue(plan) || Math.min(2, CATCH_PB_POINTS * plan.value / 5));
  }
  // Catch value for picking: half the hand score's fight part, half the measurement, plus what isn't about
  // fights (Pokedex, shiny collecting).
  // ---- Coverage (tower) ----
  // A Pokemon has one move, picked from its own types, not per target. Against a type that move does nothing
  // to, the game swaps it for Struggle (typeless, power 50), and at x1/2 it is weak too: Thundurus (Electric) vs
  // Quagsire or Geodude. A teammate whose move hits those foes hard covers the carry. Coverage counts the
  // bosses still ahead in the region: each foe the carry is walled by, times how well the best teammate hits it.
  const COVER_POINTS = 0.8;
  function rawEff(type, defTypes) {
    try { if (typeof getTypeEffectiveness === "function") return getTypeEffectiveness(type, defTypes && defTypes.length ? defTypes : ["Normal"]); } catch (_) {}
    let v = 1;
    for (const d of defTypes || []) { const x = (typeof TYPE_CHART !== "undefined" && TYPE_CHART?.[type]?.[d]); v *= x === undefined || x === false ? 1 : x; }
    return v;
  }
  // The move type m attacks with (the game's own pick when it can tell; else its best type for this foe).
  function moveTypeOf(m, foe) {
    try { if (typeof resolveMove === "function") { const mv = resolveMove(m); if (mv && mv.type && !mv.noDamage) return mv.type; } } catch (_) {}
    const ts = m.types && m.types.length ? m.types : ["Normal"];
    return ts.reduce((a, t) => (rawEff(t, foe.types) > rawEff(a, foe.types) ? t : a), ts[0]);
  }
  // How badly the carry is walled by foe: 0x (Struggle) 1, x1/4 0.8, x1/2 0.4, else 0.
  const wallOf = e => (e <= 0 ? 1 : e <= 0.25 ? 0.8 : e <= 0.5 ? 0.4 : 0);
  let coverCache = null;
  function carryWalls() {
    if (!isTower()) return [];
    const carry = towerCarry();
    if (!carry) return [];
    const i = towerMapIndex(), bosses = towerBosses().slice(i);
    const ck = JSON.stringify([i, bosses.map(g => g.name), carry.speciesId, carry.tmMove || null, carry.moveTier]);
    if (coverCache && coverCache.ck === ck) return coverCache.walls;
    const walls = [];
    bosses.forEach((g, k) => {
      for (const f of g.team || []) {
        if (!f || !f.types) continue;
        const w = wallOf(rawEff(moveTypeOf(carry, f), f.types));
        if (w > 0) walls.push({ boss: g.name, foe: f, w: w * (k === 0 ? 1 : 0.5) });
      }
    });
    coverCache = { ck, walls };
    return walls;
  }
  // How well member m answers foe f: x2 or more 1, x1 0.5, less 0; low levels count less.
  function counterOf(m, f) {
    if (!m || !f) return 0;
    const e = rawEff(moveTypeOf(m, f), f.types);
    const hit = e >= 2 ? 1 : e >= 1 ? 0.5 : 0;
    return hit * Math.max(0.3, Math.min(1, (m.level || 1) / Math.max(1, f.level || 1)));
  }
  function coverScore(team) {
    const walls = carryWalls();
    if (!walls.length) return 0;
    const carry = towerCarry(), mates = (team || []).filter(m => m && m !== carry);
    let v = 0;
    for (const x of walls) v += x.w * Math.max(0, ...mates.map(m => counterOf(m, x.foe)));
    return v;
  }
  // Catch points for the coverage card adds (in place of member replace, or added); the replaced member's loss
  // is left to coverKeepBonus (keepValue), so it isn't counted twice.
  function coverCatchBonus(card, replace = null) {
    if (!isTower() || !card || !carryWalls().length) return 0;
    const team = (state.team || []).filter(Boolean);
    const lvl = card.level || 1;
    let cand = null;
    try { cand = catchCandidate(card, lvl); } catch (_) { cand = null; }
    if (!cand) cand = { name: card.name, speciesId: card.id, types: card.types || [], level: lvl, baseStats: card.bs || {} };
    const without = replace == null ? team : team.filter((_, k) => k !== replace);
    return Math.min(2.5, COVER_POINTS * Math.max(0, coverScore([...without, cand]) - coverScore(without)));
  }
  // Keep value of member i for coverage: what the team loses without it.
  function coverKeepBonus(i) {
    if (!isTower() || !state.team?.[i] || isCarryAt(i) || !carryWalls().length) return 0;
    const team = state.team.filter(Boolean);
    return Math.min(2.5, COVER_POINTS * Math.max(0, coverScore(team) - coverScore(team.filter(m => m !== state.team[i]))));
  }
  function catchPickValue(hand, card, replace = null) {
    let m = null;
    try { m = catchMeasured(card, replace); } catch (_) { m = null; }
    // Plan and coverage gains; what the replaced member held is already in hand (hand gain = offer - keepValue).
    let build = 0, cover = 0;
    try { build = buildCatchBonus(card, replace) + (replace != null ? buildKeepBonus(replace) : 0); } catch (_) { build = 0; }
    try { cover = coverCatchBonus(card, replace); } catch (_) { cover = 0; }
    if (m == null) return { v: hand + build + cover, hand, m: null, build, cover };
    const extra = (card.shiny ? shinyBonus() : 0) + (card.newDex ? dexBonus() : 0);
    return { v: 0.5 * (hand - extra) + 0.5 * m + extra + build + cover, hand, m, build, cover };
  }
  // Relic value for picking: hand value blended with the measurement when there is one.
  function relicPickValue(r) {
    const hand = relicValue(r);
    let m = null;
    try { m = r && r.id ? relicMeasured(r) : null; } catch (_) { m = null; }
    if (m == null || r.curse) return { v: hand, hand, m: null };
    return { v: 0.5 * hand + 0.5 * m, hand, m };
  }
  function relicValue(r) {
    const v = relicValueBase(r);
    if (!r || !r.id || !isTower() || v <= 0) return v;
    return v * (1 + towerLearned("relics", r.id));
  }
  // A relic that works through a passive (trait): worth more the higher that passive is, some if one more catch of
  // that type turns it on, little if we don't have it; and less if the passive does little for this carry (a
  // Flying relic with a fast carry: traitFit).
  //   passive level 0: 0.35 (0.6 if the team already has one of that type), 1: x1, 2: x1.15, 3+: x1.3
  function passiveRelicFit(type) {
    const tier = teamTraitTiers()[type] || 0;
    const lvl = tier >= 1 ? Math.min(1.3, 0.85 + 0.15 * tier) : (teamTypeCounts(state.team)[type] || 0) >= 1 ? 0.6 : 0.35;
    const fit = isTower() ? Math.max(0.4, Math.min(1, traitFit(type))) : 1;
    return lvl * fit;
  }
  // Per-relic corrections from real fights (tests/tune.js, 2026-12-11), refit on carry builds (CARRY=1: the
  // carry 8 levels above teammates chosen for passives, as the bot plays the tower): each relic's average measured
  // value over the boss fights divided by its average hand value, x0.3 to x3. Only relics that work for any team: ones tied
  // to a type or passive, and combo relics that need another source (stat drops, poison, paralysis, dodges, heals)
  // keep the hand value; in a run they are measured on the real team anyway.
  const RELIC_TUNE = {
    no_item_buff: 3, def_onhit_all: 3, slow_armor: 3, dark_dodge: 3, enigma_berry: 3, eot_def: 3,
    ground_eot_slow: 2.99, enemy_recoil: 2.93, poison_onhit: 1.9, eject_pack: 1.88, dark_splash: 1.86,
    shield_guard: 1.86, booster_energy: 1.85, crit_overflow: 1.82, dmg_cap: 1.79, rand_nerf: 1.79,
    rand_start: 1.73, ko_boost: 1.62, speed_diff: 1.58, speed_start: 1.56, eot_atk: 1.54, rand_boost: 1.35,
    crit_flinch: 1.35, clear_amulet: 1.35, ice_onhit_double: 1.32, crit_boost: 1.21, lead_speed: 0.81,
    ground_memory: 0.71, poison_guard: 0.53, onhit_ramp: 0.46, spa_specs: 0.3, all_half: 0.3, poison_armor: 0.3
  };
  function relicValueBase(r) {
    if (!r) return 1;
    const id = r.id;
    const team = (state.team || []).filter(Boolean);
    const carryTypes = isTower() ? (towerCarry()?.types || []) : [];
    let need = null;
    try { need = (typeof PASSIVE_REQUIRED_TYPE !== "undefined" && PASSIVE_REQUIRED_TYPE[id]) || null; } catch (_) {}
    const e = RELIC_TABLE[id];
    if (e) {
      let v = e.f ? e.f() : e.v;
      if (e.fast) { const b = carryStats(); v *= b ? Math.max(0.5, Math.min(1.3, 0.5 + ((b.speed || 60) - 60) / 80)) : 1; }
      if (e.t) v *= carryTypes.includes(e.t) ? 1 : 0.15;          // only the backups would use it
      else if (e.trait) v *= passiveRelicFit(e.trait);
      else if (need) v *= carryTypes.includes(need) ? 1 : 0.2;
      if (RELIC_TUNE[id] != null) v *= RELIC_TUNE[id];
      if (r.curse) v = Math.min(v, -3);
      return v;
    }
    // Not in the table: score by the game's own grouping of the relic.
    let arch = null, syn = [];
    try { arch = (typeof PASSIVE_ARCHETYPE !== "undefined" && PASSIVE_ARCHETYPE[id]) || null; } catch (_) {}
    try { syn = (typeof PASSIVE_SYNERGY_TYPES !== "undefined" && PASSIVE_SYNERGY_TYPES[id]) || []; } catch (_) {}
    let base = RELIC_ARCH_W[arch] ?? 1.5;
    if (r.curse) base = Math.min(base, -3);
    if (/^shiny_/.test(id)) base = 1.5 * team.filter(m => m.isShiny).length;
    if (/^legend_/.test(id)) base = 1.5 * team.filter(m => { try { return LEGENDARY_ID_SET.has(m.speciesId); } catch (_) { return false; } }).length;
    const cnt = teamTypeCounts(team), n = Math.max(1, team.length);
    let fit = 1;
    if (need) fit = carryTypes.includes(need) ? 1 : 0.2;
    else if (/^st_/.test(id) && syn.length === 1) fit = carryTypes.includes(syn[0]) ? 1 : 0.3; // starting relics mostly say "Your <type> Pokemon"
    else if (syn.length && !isTower()) fit = 0.5 + 0.5 * Math.max(...syn.map(t => (cnt[t] || 0) / n));
    return base * fit;
  }
  // Which relic (or run buff) a card shows: by name, then by the start of its description.
  function relicOfCard(el) {
    const name = norm(el.querySelector(".item-name")?.innerText || "");
    const text = norm(el.innerText).toLowerCase();
    if (!name) return null;
    let pool = [];
    try { pool = pool.concat(PASSIVE_ITEM_POOL || []); } catch (_) {}
    try { pool = pool.concat(ENDLESS_RUN_BUFFS || []); } catch (_) {}
    const same = pool.filter(p => p && p.name === name);
    if (same.length <= 1) return same[0] || { id: null, name };
    const byDesc = same.filter(p => p.desc && text.includes(norm(p.desc).toLowerCase().slice(0, 24)));
    return (byDesc.find(p => !p.retired) || byDesc[0] || same.find(p => !p.retired) || same[0]);
  }

  let dexByName = null;
  function dexEntry(name) {
    try {
      if (!dexByName) {
        dexByName = {};
        for (const [id, e] of Object.entries(window.__POKEDEX__ || {})) if (e && e.name) dexByName[String(e.name).toLowerCase()] = { id: Number(id), ...e };
      }
      return dexByName[String(name).toLowerCase()] || null;
    } catch (_) { return null; }
  }
  function finalBst(speciesId) {
    try { const v = Number(finalEvoBst(speciesId)); if (v > 0) return v; } catch (_) {}
    return 450;
  }
  // "Carry" power: can this Pokemon sweep on its own? In an auto-battle that means a big attacking stat
  // (the better of Attack and Special) and high Speed, so it hits first and hard. Espeon (Sp.Atk 130,
  // Speed 110) is near the top; Shuckle (Attack 10, Speed 5) or Slowbro (Speed 30) near the bottom.
  // Mostly the final form (levels come fast), partly the form it is now.
  function carryOf(bs) {
    if (!bs) return 0;
    const off = Math.max(Number(bs.atk) || 0, Number(bs.special) || 0), spd = Number(bs.speed) || 0;
    return Math.max(-2, Math.min(2.5, (off - 80) / 40 + (spd - 70) / 40));
  }
  function statsOf(id) {
    let e = null;
    try { e = typeof getStaticPokedexEntry === "function" ? getStaticPokedexEntry(id) : null; } catch (_) {}
    if (!e || !e.baseStats) e = window.__POKEDEX__?.[id] || e;
    return e && e.baseStats ? e.baseStats : null;
  }
  function carryScore(dex) {
    if (!dex) return 0;
    const now = dex.baseStats || statsOf(dex.id);
    if (!now) return 0;
    let fin = now;
    try {
      if (typeof resolveEvoForLevel === "function") {
        const fid = resolveEvoForLevel(dex.id, 100);
        if (typeof fid === "number" && fid !== dex.id) fin = statsOf(fid) || now;
      }
    } catch (_) {}
    let finCarry = carryOf(fin);
    if (/^eevee$/i.test(dex.name || "") && typeof EEVEELUTIONS === "object") {
      for (const n of Object.keys(EEVEELUTIONS)) { const e = dexEntry(n); const bs = e && (e.baseStats || statsOf(e.id)); if (bs) finCarry = Math.max(finCarry, carryOf(bs)); }
    }
    return 0.35 * carryOf(now) + 0.65 * finCarry;
  }

  // ---- Wonder Trade ----
  // The game: pick a team member, then see 3 mystery offers at that member's level + 3 (one type shown each,
  // never the species). The offer keeps the traded member's held item and move tier, and can decline for free.
  // Before an offer is rolled, the bot values an offer of type T as
  // the average over every species that could be behind it, scored like a catch. On the offers screen it
  // peeks at the stored offers and scores the real species.
  function tradePool() {
    let maxId = 0;
    try { maxId = Number(getCatchGenRange()?.maxGenId) || 0; } catch (_) {}
    if (!maxId) maxId = state.gen2Mode ? 251 : 151;
    const out = [];
    for (let id = 1; id <= maxId; id++) {
      let root = id;
      try { if (typeof getEvoLineRoot === "function") root = getEvoLineRoot(id); } catch (_) {}
      if (root !== id) continue; // offers are rolled from catchable base forms
      let e = null;
      try { e = typeof getStaticPokedexEntry === "function" ? getStaticPokedexEntry(id) : null; } catch (_) {}
      if (!e) e = window.__POKEDEX__?.[id];
      if (!e || !e.baseStats || !(e.types || []).length) continue;
      const bst = Object.values(e.baseStats).reduce((a, v) => a + (Number(v) || 0), 0);
      if (bst >= 570) continue; // legendaries are not in the trade pool
      out.push({ id, name: e.name, types: e.types });
    }
    return out;
  }
  function tradeTeamRows() {
    return (state.team || []).filter(Boolean).map(m => ({ name: m.name, types: m.types || [], level: m.level, bst: finalBst(m.speciesId), speciesId: m.speciesId }));
  }
  function gymsAndNext() {
    const gyms = gymList().concat(eliteList());
    const next = Math.min(gymStart(), Math.max(gyms.length - 1, 0));
    return { gyms, next };
  }
  // What a team member is worth to the team (the catch score it would get if the rest of the team caught it).
  function keepValue(i) {
    const b = window.__pokelikeBrain, team = tradeTeamRows(), m = team[i];
    if (!b || !m) return 0;
    const { gyms, next } = gymsAndNext();
    const rest = team.filter((_, k) => k !== i);
    const dex = { id: m.speciesId, name: m.name, baseStats: statsOf(m.speciesId) };
    const r = b.scoreCatch({ ...m, carry: carryScore(dex) }, rest.length ? rest : [{ types: [] }], gyms, next, typeMult);
    const shiny = shinyKeep(i);
    if (!isTower()) return r.score + shiny;
    // Tower: what this member gives through traits counts more than its own power (fainted members count too)
    let v = r.score - (1 - TOWER_SOLO_W) * (1.5 * (r.carry || 0) + 0.5 * (r.potential || 0));
    const counts = teamTypeCounts(state.team);
    for (const t of m.types || []) {
      const n = counts[t] || 0, w = traitW(t);
      v += n > 0 && n % 2 === 0 ? 0.8 * w + 0.3 * relicsWaitingOn(t) : 0.15 * w;
    }
    let cover = 0;
    try { cover = coverKeepBonus(i); } catch (_) { cover = 0; }
    return v + shiny + buildKeepBonus(i) + cover;
  }
  // Once the run has a good carry, the rest of the team doesn't have to be the strongest possible, so keep the
  // shinies we have: a shiny member is only replaced (catch or Wonder Trade) by a clearly better offer.
  // Good carry = carry score >= 1.5 (Thundurus, Aerodactyl, Alakazam...) and the highest level on the team.
  const SHINY_KEEP = 1.5;
  function hasGoodCarry() {
    const carry = towerCarry();
    if (!carry) return false;
    const top = Math.max(...(state.team || []).filter(m => m && m !== carry).map(m => m.level || 1), 0);
    return carryScore({ id: carry.speciesId, name: carry.name, baseStats: carry.baseStats }) >= 1.5 && (carry.level || 1) >= top;
  }
  function shinyKeep(i) {
    const m = (state.team || [])[i];
    if (!m || !(m.isShiny || m.isAurora) || m === towerCarry() || !hasGoodCarry()) return 0;
    return (collectStage() ? SHINY_KEEP : 0) + shinyBonus();
  }
  // Expected worth of a mystery offer replacing member i (type null = any offer).
  function offerValue(i, type) {
    const b = window.__pokelikeBrain, team = tradeTeamRows(), m = team[i];
    if (!b || !m) return { v: -9, n: 0 };
    const { gyms, next } = gymsAndNext();
    const rest = team.filter((_, k) => k !== i);
    const onTeam = new Set(rest.map(r => { try { return getEvoLineRoot(r.speciesId); } catch (_) { return r.speciesId; } }));
    try { onTeam.add(getEvoLineRoot(m.speciesId)); } catch (_) { onTeam.add(m.speciesId); }
    const lvl = (m.level || 5) + 3;
    const vals = [];
    for (const p of tradePool()) {
      if (onTeam.has(p.id)) continue;
      if (type && !p.types.includes(type)) continue;
      let fid = p.id;
      try { if (typeof resolveEvoForLevel === "function") { const f = resolveEvoForLevel(p.id, lvl); if (typeof f === "number") fid = f; } } catch (_) {}
      const bs = statsOf(fid), e = window.__POKEDEX__?.[fid];
      const types = (e && e.types) || p.types;
      const card = { name: p.name, types, bst: finalBst(p.id), carry: carryScore({ id: fid, name: e?.name || p.name, baseStats: bs }) };
      vals.push(b.scoreCatch(card, rest.length ? rest : [{ types: [] }], gyms, next, typeMult).score);
    }
    if (!vals.length) return { v: -9, n: 0 };
    return { v: vals.reduce((a, x) => a + x, 0) / vals.length, n: vals.length };
  }
  function speciesValue(i, speciesId, level, types) {
    const b = window.__pokelikeBrain, team = tradeTeamRows();
    if (!b || !team[i]) return -9;
    const { gyms, next } = gymsAndNext();
    const rest = team.filter((_, k) => k !== i);
    let fid = speciesId;
    try { if (typeof resolveEvoForLevel === "function") { const f = resolveEvoForLevel(speciesId, level); if (typeof f === "number") fid = f; } } catch (_) {}
    const e = window.__POKEDEX__?.[fid];
    const card = { name: e?.name || "", types: (e && e.types) || types || [], bst: finalBst(speciesId), carry: carryScore({ id: fid, name: e?.name || "", baseStats: statsOf(fid) }) };
    return b.scoreCatch(card, rest.length ? rest : [{ types: [] }], gyms, next, typeMult).score;
  }
  const TRADE_LEVEL_BONUS = 0.3; // 3 free levels for that slot (and its held item comes along)
  const TRADE_MARGIN = 0.4;      // only trade for a clear upgrade: a random Pokemon is a gamble
  const cap = t => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase();
  // The three cards on the catch screen: name, level, types (+ species data from the Pokedex).
  // A shiny (or aurora) offer: the card or its sprite is marked shiny. Always worth catching: it fills the
  // shiny collection (shiny tower starters), and in the tower shinies count extra for traits.
  // A shiny has no stat advantage (createInstance only changes the sprite), so the bonus is small: the
  // collection and run score. In the tower, Shiny Power / Shiny Guard make each shiny worth more.
  // Collecting (shinies, new Pokedex entries) only on tower stages we have already cleared: on the first stage
  // not yet beaten (Sinnoh now) every catch is for winning. The game's getMaxTowerStageCleared() tells which.
  function collectStage() {
    try {
      if (!isTower()) return true;
      const stage = Number(endlessState?.stageNumber) || 1;
      const cleared = typeof getMaxTowerStageCleared === "function" ? Number(getMaxTowerStageCleared()) : 3;
      return stage <= (isFinite(cleared) ? cleared : 3);
    } catch (_) { return true; }
  }
  function shinyBonus() {
    // The collection part counts only where collecting is on; Shiny Power / Shiny Guard are fight value and stay.
    let v = collectStage() ? 1 : 0;
    try { if (isTower()) for (const p of state.passives || []) if (p && (p.id === "shiny_dmg" || p.id === "shiny_def")) v += 1; } catch (_) {}
    return v;
  }
  // A species we have never caught fills a Pokedex entry. The game keeps the Pokedex itself (_isDexCaught);
  // if that isn't readable, the bot's own record of species it has seen on our team is used.
  // pokelikeBotDexBonus sets how much it is worth (default 0.8, "0" turns it off).
  const DEX_SEEN_KEY = "pokelikeBotDexSeen";
  function dexBonus() {
    if (!collectStage()) return 0;
    const v = Number(localStorage.getItem("pokelikeBotDexBonus"));
    return localStorage.getItem("pokelikeBotDexBonus") != null && isFinite(v) ? Math.max(0, v) : 0.8;
  }
  function dexSeen() { try { return new Set(JSON.parse(localStorage.getItem(DEX_SEEN_KEY) || "[]")); } catch (_) { return new Set(); } }
  function noteDexSeen() {
    try {
      const seen = dexSeen(), n = seen.size;
      for (const m of state.team || []) if (m && m.speciesId) seen.add(m.speciesId);
      if (seen.size !== n) localStorage.setItem(DEX_SEEN_KEY, JSON.stringify([...seen]));
    } catch (_) {}
  }
  function dexIsNew(id) {
    if (!id) return false;
    try { if (typeof _isDexCaught === "function") { const r = _isDexCaught(id); if (typeof r === "boolean") return !r; } } catch (_) {}
    noteDexSeen();
    return !dexSeen().has(id);
  }
  function cardIsShiny(el) {
    const re = /shiny|aurora/i;
    if (re.test(el.className && el.className.baseVal != null ? el.className.baseVal : el.className)) return true;
    if (el.querySelector("[class*='shiny' i], [class*='aurora' i], img[src*='shiny' i], img[src*='aurora' i], [title*='shiny' i], [alt*='shiny' i]")) return true;
    return /[★✦✨]/.test(norm(el.querySelector(".poke-name")?.innerText || ""));
  }
  function catchCards() {
    const root = document.getElementById("catch-screen");
    return [...(root?.querySelectorAll(".poke-card") || [])].filter(visible).map(el => {
      const name = norm(el.querySelector(".poke-name")?.innerText);
      const level = Number((norm(el.querySelector(".poke-level")?.innerText).match(/(\d+)/) || [])[1]) || 1;
      // Only the card's own type row: the move line has a type badge too ("Magical Leaf GRASS").
      const typeRow = el.querySelector(".poke-types");
      let types = [...new Set([...(typeRow || el).querySelectorAll(".type-badge")].map(b => cap(norm(b.innerText))).filter(Boolean))];
      if (!typeRow && types.length > 2) types = types.slice(0, 2);
      const dex = dexEntry(name);
      if (!types.length && dex) types = dex.types || [];
      const shiny = cardIsShiny(el);
      let bs = dex ? (dex.baseStats || statsOf(dex.id)) : null;
      try { const fid = dex && typeof resolveEvoForLevel === "function" ? resolveEvoForLevel(dex.id, 100) : null; if (typeof fid === "number" && fid !== dex.id) bs = statsOf(fid) || bs; } catch (_) {}
      return { el, name: name.replace(/[★✦✨]/g, "").trim(), level, types, shiny, bs, bst: dex ? finalBst(dex.id) : 450, carry: carryScore(dex), traitInfo: isTower() ? cardTraitInfo(el) : null, id: dex ? dex.id : null, newDex: !!(dex && dexIsNew(dex.id)) };
    }).filter(c => c.name && c.types.length);
  }

  // Before/after snapshot of the team around one node, so the brain can learn what each node type gives.
  function snapTeam() {
    const out = {};
    for (const m of state.team || []) {
      if (!m) continue;
      let power = 0;
      try { power = Number(getMoveForPokemon(m)?.power) || 0; } catch (_) {}
      out[m._uid ?? m.name] = { level: m.level, tier: tierOf(m), power, hpFrac: m.maxHp ? Math.max(0, m.currentHp) / m.maxHp : 1 };
    }
    return out;
  }
  function nodeOutcome(before, after, lost) {
    const ids = Object.keys(before).filter(id => id in after);
    const avg = f => (ids.length ? ids.reduce((s, id) => s + f(before[id], after[id]), 0) / ids.length : 0);
    const b = window.__pokelikeBrain;
    for (const id of ids) {
      const d = after[id].tier - before[id].tier;
      if (d > 0 && before[id].power > 0 && after[id].power > 0) b?.learnTier(Math.pow(after[id].power / before[id].power, 1 / d));
    }
    return {
      dLevel: avg((x, y) => y.level - x.level),
      dTier: ids.reduce((s, id) => s + Math.max(0, after[id].tier - before[id].tier), 0),
      dHp: lost ? -1 : avg((x, y) => y.hpFrac - x.hpFrac),
      dTeam: Object.keys(after).length - Object.keys(before).length,
      lost
    };
  }

  function pickNode() {
    const b = brain();
    if (b) {
      try { return pickNodeLearned(b); } catch (e) { console.warn("[Pokelike Bot] learned route failed, using fixed rules", e); }
    }
    return pickNodeFixed();
  }

  // Fixed rules (used when learning is off): heal when hurt, otherwise fights (XP) first, boss when it is the only way forward.
  function pickNodeFixed() {
    const nodes = getAccessibleNodes(state.map);
    if (!nodes.length) return null;
    const hurt = hpRatio() < OPTIONS.healBelow;
    const matchupNote = {};
    const score = n => {
      let adj = 0;
      if (n.type === "trainer") {
        const types = trainerTypes(n);
        if (!types && !warnedNoTypes) { warnedNoTypes = true; console.log("[Pokelike Bot] could not read trainer types; matchup avoidance is off for trainers"); }
        const { strength, enemyLevel } = teamStrength(types, enemyLevelFor(n));
        if (types) matchupNote[n.id] = `${types.join("/")} Lv${enemyLevel || "?"} strength ${strength.toFixed(2)}`;
        if (strength < OPTIONS.avoidBelow) adj = -70; else if (strength < OPTIONS.cautionBelow) adj = -40; else if (strength > OPTIONS.favoredAbove) adj = 10;
      }
      if (n.type === "item" && tmWouldHelp()) adj = hpRatio() < OPTIONS.healBelow ? 0 : (lowestTier() < 1 ? 18 : 14); // TM can show up here and beats a wild battle
      return base(n) + adj;
    };
    const base = n => {
      switch (n.type) {
        case "pokecenter": return hurt ? 100 : 15;
        case "trainer": return hurt ? 10 : 60;
        case "battle": return hurt ? 12 : 50;
        case "item": return 40;
        case "catch": return 30;
        case "question": return 20;
        // Move Tutor = a guaranteed move upgrade (TM), so it beats a wild battle while a Pokemon can still improve.
        case "move_tutor": return hurt ? 10 : tmWouldHelp() ? (lowestTier() < 1 ? 64 : 58) : 12;
        case "boss": return 70;
        case "trade": return -0.2; // Wonder Trade: free to look, taken only for a clear upgrade
        default: return 5;
      }
    };
    const ranked = nodes.map(n => ({ n, s: score(n) + Math.random() })).sort((a, b) => b.s - a.s);
    const note = Object.entries(matchupNote).map(([id, v]) => `${id}: ${v}`).join(", ");
    if (note) console.log(`[Pokelike Bot] trainer matchups -> ${note}; chose ${ranked[0].n.type} ${ranked[0].n.id}`);
    return ranked[0].n;
  }

  // Fight logger: records each fight's enemy team and outcome, persisted to localStorage (capped).
  // It only reads what the game passes in and calls the original function with the original arguments.
  const FIGHTS_KEY = "pokelikeBotFights";
  const FIGHTS_CAP = 500;
  function loadFights() {
    try { const v = JSON.parse(localStorage.getItem(FIGHTS_KEY) || "[]"); return Array.isArray(v) ? v : []; } catch (_) { return []; }
  }
  function saveFights() {
    try {
      const all = window.__pokelikeBotFights;
      if (all.length > FIGHTS_CAP) all.splice(0, all.length - FIGHTS_CAP);
      localStorage.setItem(FIGHTS_KEY, JSON.stringify(all));
    } catch (e) { console.warn("[Pokelike Bot] could not save fights", e); }
  }
  // ---- Tower log: where in the tower, which relics/traits/carry, and every relic/catch decision ----
  const DECISIONS_KEY = "pokelikeBotDecisions";
  function towerWhere() {
    try { return `${endlessState.stageNumber}-${endlessState.regionNumber}-${(endlessState.mapIndexInRegion || 0) + 1}`; } catch (_) { return "?"; }
  }
  function towerTag() {
    if (!isTower()) return null;
    const tiers = teamTraitTiers();
    return {
      at: towerWhere(),
      carry: towerCarry()?.name || null,
      relics: (state.passives || []).map(p => { let v = null; try { v = relicValue(p); } catch (_) {} return `${p.name || p.id}${v != null ? " " + (+v.toFixed(1)) : ""}`; }),
      traits: Object.entries(tiers).filter(([, v]) => v > 0).map(([k, v]) => `${k}${v}`).join(" ")
    };
  }
  function logDecision(kind, options, chose, extra) {
    try {
      const list = JSON.parse(localStorage.getItem(DECISIONS_KEY) || "[]");
      list.push({ t: new Date().toISOString(), run: state?.runSeed, kind, tower: isTower() ? towerWhere() : null, map: state?.currentMap,
        options: (options || []).map(o => ({ n: o.n, v: o.v == null ? null : Math.round(o.v * 100) / 100 })), chose, ...(extra || {}) });
      localStorage.setItem(DECISIONS_KEY, JSON.stringify(list.slice(-400)));
    } catch (_) {}
  }
  function installFightLogger() {
    if (typeof window.runBattleScreen !== "function" || window.__pokelikeBotOrigRunBattleScreen) return;
    const orig = window.runBattleScreen;
    window.__pokelikeBotOrigRunBattleScreen = orig;
    window.__pokelikeBotFights = loadFights();
    window.runBattleScreen = function (enemyTeam, ...rest) {
      try {
        const row = m => ({ name: m.name, level: m.level, types: m.types || [], hp: m.maxHp, hpFrac: m.maxHp ? Math.round(Math.max(0, m.currentHp) / m.maxHp * 100) / 100 : 1, baseStats: m.baseStats || null, item: m.heldItem?.name || m.heldItem?.id || null, move: (() => { try { const mv = getMoveForPokemon(m); return mv ? { name: mv.name, type: mv.type, power: mv.power, isSpecial: mv.isSpecial } : null; } catch (_) { return null; } })() });
        const entry = {
          t: new Date().toISOString(), run: state.runSeed, map: state.currentMap, node: state.currentNode?.type,
          label: typeof rest[3] === "string" ? rest[3] : "", boss: !!rest[0],
          enemy: (enemyTeam || []).map(row), mine: (state.team || []).map(row), result: "pending",
          order: lastArrange && lastArrange.nodeId === state.currentNode?.id ? lastArrange.text : "not checked"
        };
        const tt = towerTag();
        if (tt) {
          // Tower boss wins don't always report back (the game moves on to the next map itself): a boss fight
          // still pending when the next fight of the same run starts was won.
          for (const f of window.__pokelikeBotFights || []) if (f.run === state.runSeed && f.tower && f.boss && f.result === "pending" && f !== entry) {
            f.result = "win"; f.mineAfter = f.mineAfter || ["(won - the next map started)"];
          }
          entry.tower = tt;
          if (entry.boss) {
            entry.label = entry.label || nextGym()?.name || "boss";
            // What the tower said this map's boss is, next to who we actually fought (to catch a mismatch).
            try {
              const exp = towerBosses()[towerMapIndex()];
              entry.towerCheck = { expected: exp ? `${exp.name} ${exp.type}` : "?", bosses: towerBosses().map(x => x.name).join("/"),
                mapIndex: endlessState.mapIndexInRegion, currentMap: state.currentMap, nodeMapIndex: state.currentNode?.mapIndex,
                endlessStage: state.endlessStage, mapsCleared: state.endlessMapsCleared, active: !!endlessState.active, preRolled: endlessState._preRolled,
                portrait: rest[3], args: rest.length,
                ids: exp && exp.trainer ? (exp.trainer.fetchIds || exp.trainer.speciesIds || []).join(",") : null,
                abilities: exp && exp.trainer && exp.trainer.slotAbilities ? JSON.stringify(exp.trainer.slotAbilities) : null,
                readAs: exp ? exp.team.map(f => `${f.name}${f.baseStats ? "" : "(no stats)"}${f._megaAbility ? "[" + f._megaAbility + "]" : ""}`).join(",") : null };
              if (exp && entry.label && !new RegExp(exp.name.replace(/[^a-z]/gi, ".?"), "i").test(entry.label))
                console.warn(`[Pokelike Bot] tower boss mismatch: expected ${exp.name}, fighting ${entry.label}`, entry.towerCheck);
            } catch (_) {}
          }
        }
        const b = window.__pokelikeBrain;
        entry.xv = 3;
        try { entry.x = b ? b.features({ mine: teamRows(), enemy: (enemyTeam || []).map(rowOf), boss: !!rest[0] }, typeMult) : null; } catch (_) { entry.x = null; }
        if (b && entry.x) { entry.pWin = b.predictWin(entry.x); b.recordFoes(state.currentNode?.type || "battle", (enemyTeam || []).length); }
        const foeRows = (enemyTeam || []).map(m => ({ name: m.name, level: m.level, types: m.types || [], baseStats: m.baseStats, speciesId: m.speciesId, moveTier: m.moveTier, heldItem: m.heldItem, move: (() => { try { return getMoveForPokemon(m); } catch (_) { return null; } })() }));
        try {
          // The game's own enemy objects (abilities, forms, items as they are), with the boss's trainer record so
          // its passive settings count; foeRows only for the bot's own simulation fallback.
          let simFoes = null;
          try {
            simFoes = (enemyTeam || []).filter(m => m && m.baseStats).map(cloneMon);
            if (entry.boss && isTower()) { const g = towerBosses()[towerMapIndex()]; if (g && g.trainer) simFoes.trainer = g.trainer; }
          } catch (_) { simFoes = null; }
          const sim = simulateGym(simFoes && simFoes.length ? simFoes : foeRows.filter(f => f.baseStats), false);
          entry.simP = sim ? Math.round(sim.p * 1000) / 1000 : null;
          // The learned handicap corrects the bot's own simulation, so it learns from that one's call.
          entry.botSimP = sim ? Math.round((sim.botP != null ? sim.botP : sim.p) * 1000) / 1000 : null;
          entry.simSrc = sim && sim.game ? "game" : "bot";
        } catch (_) {}
        window.__pokelikeBotFights.push(entry);
        if (entry.boss) rememberJohtoElite(entry.label, enemyTeam);
        saveFights();
        const fmt = r => `${r.name} Lv${r.level} [${r.types.join("/")}] ${r.hp}hp`;
        console.log(`[Pokelike Bot] FIGHT (${entry.node}${entry.label ? " - " + entry.label : ""})\n  enemy: ${entry.enemy.map(fmt).join(" | ")}\n  mine:  ${entry.mine.map(fmt).join(" | ")}`);
        const done = (cb, result) => typeof cb === "function" ? function (...a) {
          try {
            entry.result = result; entry.mineAfter = (state.team || []).map(m => `${m.name} ${m.currentHp}/${m.maxHp}`); saveFights();
            if (entry.x && window.__pokelikeBrain) window.__pokelikeBrain.learnFight(entry.x, result === "win");
            try { learnHandicap(foeRows, entry.boss, entry.botSimP != null ? entry.botSimP : entry.simP, result === "win"); } catch (_) {}
            console.log(`[Pokelike Bot] fight result: ${result}${entry.pWin != null ? ` (predicted win ${(entry.pWin * 100).toFixed(0)}%)` : ""}`);
          } catch (_) {}
          return cb.apply(this, a);
        } : cb;
        rest[1] = done(rest[1], "win");
        rest[2] = done(rest[2], "loss");
      } catch (e) { console.warn("[Pokelike Bot] fight log failed", e); }
      return orig.call(this, enemyTeam, ...rest);
    };
  }
  function removeFightLogger() {
    if (window.__pokelikeBotOrigRunBattleScreen) {
      window.runBattleScreen = window.__pokelikeBotOrigRunBattleScreen;
      delete window.__pokelikeBotOrigRunBattleScreen;
    }
  }

  function createBot() {
    let running = false;
    let timer = null;
    let lastKey = "";
    let lastChangeAt = Date.now();
    let lastActionAt = 0;
    let note = "starting";
    let defeats = 0;
    let chosen = null; // node picked before a lead swap
    // Evolution: after an evolution item (or a level-up evolution) the game plays an animation. Wait for it
    // (pressing its skip button when there is one) so fights don't start with the old form.
    let evoWait = null; // { uid, name, species, until }
    const EVO_SKIP_RE = /^\s*(skip|continue|ok|okay|done|next|close|nice|great|tap)\b/i;
    function evolutionOverlay() {
      // Only overlays: not markers inside the team bar or a normal screen.
      // (an evolution *screen* counts too: e.g. #evolution-screen, while normal screens don't)
      const els = [...document.querySelectorAll("[class*='evol' i],[id*='evol' i]")].filter(visible)
        .filter(e => !e.closest("#team-bar, .team-slot") && !ignoredOverlays.has(e))
        .filter(e => { const sc = e.closest("[id$='-screen']"); return !sc || /evol/i.test(sc.id); });
      if (els.length) return els[0];
      // Fallback: a fixed overlay whose text talks about evolving.
      return [...document.querySelectorAll("body > div")].filter(visible).find(e => {
        const st = getComputedStyle(e);
        return (st.position === "fixed" || st.position === "absolute") && /\bevolv/i.test(e.innerText || "") && !e.closest("[id$='-screen']");
      }) || null;
    }
    const ignoredOverlays = new WeakSet();
    let overlaySeen = null;
    function handleEvolution() {
      const ov = evolutionOverlay();
      if (ov && overlaySeen?.el !== ov) overlaySeen = { el: ov, at: Date.now() };
      if (ov && Date.now() - overlaySeen.at > 20000) {
        // Still there after 20 s: not an animation; stop treating it as one.
        console.log("[Pokelike Bot] ignoring a long-lived 'evolution' element. If evolutions misbehave, send Claude:\n" + ov.outerHTML.slice(0, 1500));
        ignoredOverlays.add(ov); overlaySeen = null;
        return null;
      }
      if (ov) {
        const scope = ov.closest("[class*='overlay'],[class*='modal'],[id*='modal']") || ov;
        const btn = [...scope.querySelectorAll("button,[role=button]")].filter(visible).find(b => EVO_SKIP_RE.test(norm(b.innerText)))
          || findButtonAnywhere(/^\s*skip\b/i);
        if (btn && Date.now() - lastActionAt > 500) { lastActionAt = Date.now(); clickEl(btn); return `evolution: pressed "${norm(btn.innerText).slice(0, 15)}"`; }
        // No button: the animation skips on a click, so click the animation itself.
        if (!btn && Date.now() - lastActionAt > 600 && Date.now() - overlaySeen.at > 400) { lastActionAt = Date.now(); clickEl(scope); return "evolution: clicked to skip"; }
        return "evolution playing, waiting";
      }
      if (evoWait) {
        const m = (state.team || []).find(x => x && (x._uid === evoWait.uid || x === evoWait.ref));
        const changed = !m || m.name !== evoWait.name || m.speciesId !== evoWait.species;
        if (changed || Date.now() > evoWait.until) {
          if (changed && m) console.log(`[Pokelike Bot] ${evoWait.name} evolved into ${m.name}`);
          evoWait = null;
          lastActionAt = Date.now(); // give the screen a moment to settle
          return "evolution done";
        }
        // Don't sit through the animation: after a moment, press any skip/continue button that shows up.
        if (Date.now() - lastActionAt > 700) {
          const btn = findButtonAnywhere(/^\s*(skip|continue|ok|okay|done|next|close|nice|great|tap)\b/i);
          if (btn) { lastActionAt = Date.now(); clickEl(btn); return `evolution: pressed "${norm(btn.innerText).slice(0, 15)}"`; }
        }
        return `waiting for ${evoWait.name} to evolve`;
      }
      return null;
    }
    let pending = null; // node the bot (or you) entered, waiting to see what it gave
    let countedDefeat = false;

    // Status badge, bottom-left, styled like the game's own HUD panels (copied from a visible .hud-box, so it
    // uses the game's font, colours and border); the tone shows as the coloured stripe and title.
    function gameLook(el) {
      const src = [...document.querySelectorAll(".hud-box, .game-modal")].find(e => e.offsetParent !== null);
      const cs = src && getComputedStyle(src), body = getComputedStyle(document.body);
      const solid = c => c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent" ? c : null;
      el.style.fontFamily = body.fontFamily || "monospace";
      el.style.background = (cs && solid(cs.backgroundColor)) || "rgba(18,19,28,.94)";
      el.style.color = (cs && cs.color) || body.color || "#f2f2f2";
      el.style.border = cs && cs.borderTopWidth !== "0px" ? `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}` : "2px solid #3b4060";
      el.style.borderRadius = (cs && cs.borderTopLeftRadius) || "6px";
      el.style.boxShadow = (cs && cs.boxShadow !== "none" && cs.boxShadow) || "0 3px 0 rgba(0,0,0,.55)";
    }
    function badge(text, tone) {
      let b = document.getElementById("pokelike-bot-badge");
      if (b && !b.querySelector("[data-t]")) { b.remove(); b = null; } // an old-style badge from an earlier version
      if (!b) {
        b = document.createElement("div");
        b.id = "pokelike-bot-badge";
        b.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:2147483647;padding:8px 10px 8px 12px;font-size:11px;line-height:1.45;pointer-events:none;white-space:pre-line;max-width:340px;image-rendering:pixelated";
        b.innerHTML = '<div data-t style="font-size:9px;letter-spacing:1px;text-transform:uppercase;margin-bottom:3px"></div><div data-b></div>';
        document.documentElement.appendChild(b);
        b._styledAt = 0;
      }
      if (Date.now() - (b._styledAt || 0) > 10000) { gameLook(b); b._styledAt = Date.now(); } // the game may switch theme
      const col = tone === "good" ? "#00ff4a" : tone === "warn" ? "#ffcb05" : "#7fb2ff";
      b.style.borderLeft = `4px solid ${col}`;
      const t = b.querySelector("[data-t]");
      t.textContent = `Pokelike bot v${VERSION}${tone === "warn" ? " · stopped" : ""}`;
      t.style.color = col;
      b.querySelector("[data-b]").textContent = text;
    }

    function beep() {
      try {
        const a = new AudioContext(), o = a.createOscillator(), g = a.createGain();
        o.connect(g); g.connect(a.destination); o.frequency.value = 660; g.gain.value = 0.06; o.start();
        setTimeout(() => { o.stop(); a.close(); }, 400);
      } catch (_) {}
    }

    function halt(reason, tone = "warn", extra) {
      running = false;
      clearTimeout(timer);
      badge(`Bot stopped: ${reason}`, tone);
      console.log(`[Pokelike Bot] stopped: ${reason}`, extra || "");
      beep();
    }

    function learn(screen) {
      const root = document.getElementById(screen);
      const items = clickablesIn(root).map(describe);
      const overlays = clickablesIn(document.body).filter(el => !el.closest("[id$='-screen']")).map(describe);
      console.group(`[Pokelike Bot] UNKNOWN SCREEN "${screen}" - please send this to Claude`);
      console.log(JSON.stringify({ screen, text: norm(root?.innerText).slice(0, 600), clickables: items, overlays, pageText: norm(document.body.innerText).slice(0, 600) }, null, 1));
      console.groupEnd();
      halt(`don't know screen "${screen}" yet (see console)`, "warn");
    }

    function act(screen) {
      const root = document.getElementById(screen);
      const items = clickablesIn(root);
      const next = items.find(el => NEXT_BTN_RE.test(norm(el.innerText)) || /next|continue|confirm|ok/i.test(el.id));
      if (next) { clickEl(next); return `clicked "${norm(next.innerText).slice(0, 20) || next.id}"`; }
      return null;
    }

    // Item pop-ups (title in .equip-item-name, one row per Pokemon, plus a cancel/close button):
    // - usable items (TM, Rare Candy, Moon Stone, Sacred Ash): use it on the Pokemon that gains most;
    // - held items ("give this item to..."): equip it on the Pokemon that gains most, or keep it in the bag.
    // Works on any screen. Returns null when no such pop-up is open.
    // The tutor's upgrade stays for the whole run, so the choice is not only about the next gym:
    // weight = half the next gym (lead role x matchup), half the next 3 gyms after it (matchup), times how good
    // a carry the Pokemon is (fast + hard-hitting final form, as for catches).
    function tutorWeights(usable) {
      const team = (state.team || []).filter(Boolean);
      const gyms = gymList().concat(eliteList());
      const start = Math.min(gymStart(), Math.max(gyms.length - 1, 0));
      const later = gyms.slice(start + 1, start + 4).map(g => (g.team && g.team.length ? g.team : [{ types: [g.type], level: (team[0]?.level || 20) + 5 }]));
      const laterW = team.map(() => 0);
      later.forEach((foes, k) => {
        const cur = team.map(m => strengthVs(m, foes));
        const best = Math.max(...cur, 0.05);
        cur.forEach((v, i) => { laterW[i] += (1 / (1 + k)) * Math.max(v, 0.05) / best; });
      });
      const wSum = later.reduce((a, _, k) => a + 1 / (1 + k), 0) || 1;
      return usable.map(h => {
        const m = team[h.idx];
        const wNext = h.weightRaw != null ? h.weightRaw : h.lead ? 1 : 0.4;
        const wLater = later.length ? laterW[h.idx] / wSum : wNext;
        const carry = m ? carryScore({ id: m.speciesId, name: m.name, baseStats: statsOf(m.speciesId) }) : 0;
        let carryF = Math.max(0.4, Math.min(1.9, 1 + 0.35 * carry));
        // Tower: the carry fights most of every battle, so move upgrades go to it first (a run cleared a whole
        // stage with Aerodactyl still on Rock Throw while backups got Earthquake).
        if (isTower()) { const tc = towerCarry(); carryF *= tc && m === tc ? 3 : 0.6; }
        return { ...h, wNext, wLater, carry, weight: (0.5 * wNext + 0.5 * wLater) * carryF };
      });
    }
    // Move Tutor pop-up: one "-> NEW MOVE" button per Pokemon that can still upgrade (data-tutor = team slot),
    // "Already mastered!" for the rest, and #btn-skip-tutor. Teach the Pokemon that gains most.
    function handleMoveTutor() {
      const btns = [...document.querySelectorAll("button[data-tutor]")].filter(visible);
      const skip = document.getElementById("btn-skip-tutor");
      if (!btns.length && !(skip && visible(skip))) return null;
      const b = window.__pokelikeBrain;
      if (!b) return "Move Tutor: waiting for you";
      const rows = holderRows();
      const offered = new Set(btns.map(x => Number(x.dataset.tutor)));
      const usable = tutorWeights(rows.filter(h => offered.has(h.idx)).map(h => ({ ...h, canTm: true })));
      const r = usable.length ? b.scoreItem("tm_normal", usable, itemContext()) : { score: 0, holder: null };
      lastActionAt = Date.now();
      if (r.holder == null || r.score <= 0) {
        if (skip) { clickEl(skip); return "Move Tutor: nobody can upgrade, skipped"; }
        return "Move Tutor: waiting for you";
      }
      const btn = btns.find(x => Number(x.dataset.tutor) === r.holder);
      clickEl(btn);
      const h = rows[r.holder];
      const gymT = nextGym()?.type;
      console.log(`[Pokelike Bot] Move Tutor (next gym: ${gymT || "?"}) -> ` + usable.map(u => `${u.name} ${(b.scoreItem("tm_normal", [u], itemContext()).score).toFixed(1)} (next gym ${u.wNext.toFixed(2)}, later gyms ${u.wLater.toFixed(2)}, carry ${u.carry.toFixed(2)})`).join(" | ") + ` => ${h.name} ${norm(btn.innerText)}`);
      return `Move Tutor: taught ${h.name} ${norm(btn.innerText).replace(/^→\s*/, "")}`;
    }

    const CLOSE_RE = /^\s*(cancel|close|keep( in bag)?|back|later|not now|skip|no|×|✕|x)\s*$/i;
    let modalStuckSince = 0;
    function handleItemModal() {
      const b = window.__pokelikeBrain;
      if (!b) return null;
      const title = [...document.querySelectorAll(".equip-item-name")].filter(visible)[0];
      if (!title) { modalStuckSince = 0; return null; }
      const scope = title.closest("[class*='modal'],[class*='overlay'],[id*='modal']") || title.parentElement?.parentElement?.parentElement || document.body;
      if (/discard/i.test(scope.id || "")) return "bag full: choose what to discard";
      const name = norm(title.innerText);
      const id = itemIdByName(name);
      if (!id) {
        if (!modalStuckSince) modalStuckSince = Date.now();
        if (Date.now() - modalStuckSince > 5000) {
          console.log(`[Pokelike Bot] unknown pop-up "${name}". Send this to Claude:\n` + scope.outerHTML.slice(0, 3000));
          modalStuckSince = Date.now() + 60000;
        }
        return `pop-up "${name}": not known yet, waiting for you`;
      }
      const usable = b.isUsable(id);
      const closeBtn = [...scope.querySelectorAll("button,[role=button],span,div")].filter(visible).find(e => CLOSE_RE.test(e.innerText || e.getAttribute("aria-label") || ""));
      const rows = holderRows();
      const r = b.scoreItem(id, itemRowsFor(id, rows), itemContext());
      let target = r.holder != null ? rows[r.holder] : null;
      let worth = usable ? r.score > 0 : r.score > 0.5;
      // Tower: Rare Candy always goes to the carry. Levels on a backup (even a fresh low-level catch, where +3
      // levels look like a big gain) do far less than levels on the Pokemon that fights most of every battle.
      const candyCarry = isTower() && id === "rare_candy" ? rows.find(h => (state.team || []).filter(Boolean)[h.idx] === towerCarry()) : null;
      if (candyCarry) { target = candyCarry; worth = true; }
      const verb = usable ? "use" : "equip";
      if (!target || !worth) {
        if (closeBtn) { lastActionAt = Date.now(); clickEl(closeBtn); console.log(`[Pokelike Bot] ${name}: nobody gains enough, closed (value ${r.score.toFixed(1)})`); return `${name}: kept / cancelled`; }
        return `${name} pop-up: nothing worth doing, waiting for you`;
      }
      // Find the target's row: the smallest element with its name, then climb to the block that holds a button.
      const nm = String(target.name).toLowerCase();
      const others = rows.filter(h => h.idx !== target.idx).map(h => String(h.name).toLowerCase());
      const hasName = e => norm(e.innerText).toLowerCase().includes(nm);
      const leaf = [...scope.querySelectorAll("*")].filter(visible).filter(e => hasName(e) && ![...e.children].some(hasName))[0];
      let click = null;
      for (let el = leaf; el && el !== scope.parentElement; el = el.parentElement) {
        const t = norm(el.innerText).toLowerCase();
        if (others.some(o => o !== nm && t.includes(o))) break; // climbed past this Pokemon's row
        const btn = [...el.querySelectorAll("button")].filter(visible).find(x => !CLOSE_RE.test(x.innerText));
        if (btn) { click = btn; break; }
        if (getComputedStyle(el).cursor === "pointer") { click = el; break; }
      }
      if (!click) {
        if (!modalStuckSince) modalStuckSince = Date.now();
        if (Date.now() - modalStuckSince > 5000) {
          console.log("[Pokelike Bot] item pop-up: can't find the row for " + target.name + ". Send this to Claude:\n" + scope.outerHTML.slice(0, 3000));
          modalStuckSince = Date.now() + 60000;
        }
        return `${name} pop-up: can't find the row for ${target.name}`;
      }
      // A row the game greys out (pointer-events: none, e.g. a fainted Pokemon for a Moon Stone) can't be picked:
      // close the pop-up instead of waiting on it.
      if ([click, click.closest("[data-idx]")].some(e => e && getComputedStyle(e).pointerEvents === "none")) {
        if (closeBtn) { lastActionAt = Date.now(); clickEl(closeBtn); console.log(`[Pokelike Bot] ${name}: ${target.name} can't take it here, closed`); return `${name}: ${target.name} can't take it, closed`; }
        return `${name} pop-up: ${target.name} can't take it, waiting for you`;
      }
      if (/holding/i.test(click.innerText || "")) {
        if (closeBtn) { lastActionAt = Date.now(); clickEl(closeBtn); return `${name}: already on ${target.name}`; }
      }
      // Remember the Pokemon as it is before an evolution item, to wait until it has changed.
      const before = usable && (id === "moon_stone" || id === "rare_candy") ? (state.team || [])[target.idx] : null;
      const snap = before ? { uid: before._uid, ref: before, name: before.name, species: before.speciesId } : null;
      lastActionAt = Date.now();
      clickEl(click);
      if (snap && (before.name !== snap.name || before.speciesId !== snap.species)) {
        console.log(`[Pokelike Bot] ${snap.name} evolved into ${before.name}`);
      } else if (snap) {
        // Rare Candy only evolves sometimes, so it waits less.
        evoWait = { ...snap, until: Date.now() + (id === "moon_stone" ? 5000 : 2500) };
      }
      console.log(`[Pokelike Bot] ${verb} ${name} -> ${target.name} Lv${target.level} (value ${r.score.toFixed(1)})`);
      return `${verb} ${name} on ${target.name}`;
    }

    // Wonder Trade: offer the member whose swap is worth most, then take the best mystery offer, or decline.
    let tradeClickedAt = 0;
    function handleTradeScreen(idleFor) {
      const skip = document.getElementById("btn-skip-trade") || findButtonAnywhere(/\b(skip|no thanks|decline|leave|cancel|don.?t trade|keep)\b/i);
      const decline = why => {
        if (!skip) return idleFor > 3000 ? "learn" : "wonder trade: looking for decline";
        tradeClickedAt = Date.now(); lastActionAt = Date.now(); clickEl(skip);
        console.log(`[Pokelike Bot] wonder trade -> decline (${why})`);
        return `wonder trade: declined (${why})`;
      };
      if (Date.now() - tradeClickedAt < 2000) return "wonder trade: waiting";
      if (localStorage.getItem(AUTO_CATCH_KEY) === "0" || !window.__pokelikeBrain) return decline("auto catch off");
      if (state.isEndlessMode || state.challengeEndless2) return decline("not story mode");
      const team = state.team || [];
      const offerCards = [...document.querySelectorAll("#trade-screen .trade-mystery-card")].filter(visible);
      const saved = state.savedTrade;
      if (offerCards.length) {
        // Step 2: the offers for the member we picked. Only the shown type is used.
        // savedTrade = { nodeId, <member index>, offers }: the index is the one whole-number field.
        let i = -1;
        if (saved) for (const [k, v] of Object.entries(saved)) if (k !== "nodeId" && Number.isInteger(v) && v >= 0 && v < team.length) { i = v; break; }
        if (i < 0 || !team[i]) return decline("unknown member");
        const keep = keepValue(i);
        // Peek: the rolled offers are stored in savedTrade (the one array field), in the same order as the cards.
        const offers = saved ? Object.values(saved).find(v => Array.isArray(v)) || [] : [];
        const rows = offerCards.map((el, k) => {
          const tEl = el.querySelector(".trade-mystery-type");
          const type = cap(norm(tEl ? tEl.innerText : "").split(/\s+/)[0] || "");
          const level = Number((norm(el.innerText).match(/(\d+)/) || [])[1]) || 0;
          const o = offers[k];
          if (o && o.speciesId) {
            const v = speciesValue(i, o.speciesId, o.level || level, o.types);
            return { el, type, level, v: v + TRADE_LEVEL_BONUS, n: 1, name: o.name + (o.isShiny ? " *" : "") };
          }
          const ov = offerValue(i, type || null);
          return { el, type, level, v: ov.v + TRADE_LEVEL_BONUS, n: ov.n };
        }).sort((a, b) => b.v - a.v);
        const best = rows[0];
        console.log(`[Pokelike Bot] wonder trade offers for ${team[i].name} (keep ${keep.toFixed(2)}) -> ` +
          rows.map(r => `${r.name || r.type || "?"} Lv${r.level} ${r.v.toFixed(2)}${r.name ? "" : ` (${r.n} species)`}`).join(" | "));
        if (best.v - keep < TRADE_MARGIN / 2) return decline(`best offer ${best.name || best.type} ${best.v.toFixed(2)} vs keep ${keep.toFixed(2)}`);
        tradeClickedAt = Date.now(); lastActionAt = Date.now(); clickEl(best.el);
        return `wonder trade: ${team[i].name} -> ${best.name || "mystery " + best.type} Lv${best.level}`;
      }
      // Step 1: pick the member to offer (or decline). Expected gain of a best-of-3 pick ~ mean + 0.3.
      const list = document.getElementById("trade-team-list") || document.querySelector("#trade-screen ul");
      const members = [...(list?.querySelectorAll("li") || [])].filter(visible);
      if (!members.length) return idleFor > 3000 ? decline("no team list") : "wonder trade: loading";
      const rows = team.map((m, i) => {
        if (!m || !members[i] || isCarryAt(i)) return null; // never trade the tower carry away
        const keep = keepValue(i), ov = offerValue(i, null);
        return { i, name: m.name, keep, offer: ov.v + TRADE_LEVEL_BONUS + 0.3, gain: ov.v + TRADE_LEVEL_BONUS + 0.3 - keep };
      }).filter(Boolean).sort((a, b) => b.gain - a.gain);
      console.log(`[Pokelike Bot] wonder trade -> ` + rows.map(r => `${r.name} keep ${r.keep.toFixed(2)} vs offer ~${r.offer.toFixed(2)} (gain ${r.gain.toFixed(2)})`).join(" | "));
      const best = rows[0];
      if (!best || best.gain < TRADE_MARGIN) return decline(best ? `best gain ${best.gain.toFixed(2)} (${best.name})` : "no members");
      tradeClickedAt = Date.now(); lastActionAt = Date.now(); clickEl(members[best.i]);
      return `wonder trade: offering ${best.name}`;
    }

    // Replace screen (after catching with a full team): release the member chosen on the catch screen.
    // Its cards are in team order (#swap-choices); anything unexpected cancels, which keeps the old team.
    const REPLACE_MARGIN = 0.6, REPLACE_PER_LEVEL = 0.2;
    let pendingRelease = null, releasedAt = 0;
    // After a won legendary fight the game opens this same screen (doLegendaryNode -> showSwapScreen) to add the
    // legendary to the team: take it - with room through the add button, with a full team in place of the
    // member worth least (never the tower carry).
    let legendaryAt = 0;
    const ADD_RE = /\b(add|take|join|catch|obtain|recruit|claim|accept)\b/i;
    // A legendary is not always better than what we have: with a full team it must beat the member it replaces
    // (that member's own worth, plus the traits it gives - fainted members still count for traits), else cancel.
    // With room it is simply added: one more member, nobody lost.
    function traitWorth(types, counts, adding) {
      if (!isTower()) return 0;
      let v = 0;
      for (const t of types || []) {
        const n = counts[t] || 0, w = traitW(t), waiting = relicsWaitingOn(t);
        // adding: the next copy reaches a tier when n+1 is even; removing: losing it drops a tier when n is even
        const tier = adding ? (n + 1) % 2 === 0 : n > 0 && n % 2 === 0;
        v += tier ? 0.8 * w + 0.3 * waiting : 0.15 * w;
      }
      return v;
    }
    function handleLegendarySwap(idleFor, root, cancel) {
      const team = (state.team || []).filter(Boolean);
      const items = clickablesIn(root || document.body).filter(el => el !== cancel && !/cancel|skip|back|release none|don.?t|leave/i.test(norm(el.innerText) + " " + el.id));
      const add = items.find(el => ADD_RE.test(norm(el.innerText) + " " + el.id) && !el.querySelector(".poke-card"));
      // With room on the team the game adds the legendary when its own card (#swap-incoming) is clicked.
      const incoming = document.querySelector("#swap-incoming .poke-card");
      const addEl = add || (team.length < 6 && incoming && visible(incoming) ? incoming : null);
      if (team.length < 6 && addEl) { legendaryAt = 0; lastActionAt = Date.now(); clickEl(addEl); logDecision("legendary", [], "added"); return `legendary: added to the team (${norm(addEl.innerText).slice(0, 20) || addEl.id})`; }
      const list = document.getElementById("swap-choices") || root;
      let cards = [...(list?.querySelectorAll(".poke-card") || [])].filter(visible);
      const all = [...(root?.querySelectorAll(".poke-card") || [])].filter(visible);
      if (cards.length > team.length) cards = cards.slice(cards.length - team.length); // the legendary's own card comes first
      if (cards.length !== team.length) return idleFor > 4000 ? "learn" : "legendary: reading the team";
      // The legendary: the card that isn't one of the team's.
      const legEl = all.find(el => !cards.includes(el) && !cards.some(c => c.contains(el)));
      const legName = norm(legEl?.querySelector(".poke-name")?.innerText || "");
      const legDex = dexEntry(legName);
      const legLevel = Number((norm(legEl?.querySelector(".poke-level")?.innerText || "").match(/(\d+)/) || [])[1]) || Math.round(team.reduce((a, m) => a + (m.level || 5), 0) / Math.max(1, team.length));
      const b = window.__pokelikeBrain;
      const bail = why => { legendaryAt = 0; lastActionAt = Date.now(); if (cancel) clickEl(cancel); logDecision("legendary", [], `kept team (${why})`); return cancel ? `legendary: kept our team (${why})` : "legendary: waiting for you"; };
      if (!legDex || !b) return idleFor > 4000 ? bail(`can't read the legendary "${legName}"`) : "legendary: reading the offer";
      let bs = legDex.baseStats || statsOf(legDex.id);
      const legend = { name: legDex.name, types: legDex.types || [], level: legLevel, bst: finalBst(legDex.id), carry: carryScore(legDex), bs };
      const { gyms, next } = gymsAndNext();
      const rows = tradeTeamRows();
      const counts = teamTypeCounts(team);
      const carry = isTower() ? towerCarry() : null;
      const legendRelics = (state.passives || []).filter(p => p && /^legend_/.test(p.id)).length;
      const opts = [];
      let best = null;
      team.forEach((m, i) => {
        if (carry && m === carry) return;
        const rest = rows.filter((_, k) => k !== i);
        const after = { ...counts }; for (const t of m.types || []) after[t] = Math.max(0, (after[t] || 0) - 1);
        const gain = b.scoreCatch(legend, rest.length ? rest : [{ types: [] }], gyms, next, typeMult).score + traitWorth(legend.types, after, true)
          + 0.5 * legendRelics + (legEl && cardIsShiny(legEl) ? shinyBonus() : 0)
          - (keepValue(i) + traitWorth(m.types, counts, false)) - REPLACE_PER_LEVEL * Math.max(0, (m.level || 5) - legLevel);
        opts.push({ n: `${legend.name} for ${m.name}`, v: gain });
        if (!best || gain > best.gain) best = { i, gain };
      });
      console.log(`[Pokelike Bot] legendary ${legend.name} L${legLevel}: ` + opts.map(o => `${o.n} ${o.v >= 0 ? "+" : ""}${o.v.toFixed(2)}`).join(" | "));
      if (!best || best.gain < REPLACE_MARGIN) return bail(best ? `best swap ${best.gain.toFixed(2)}` : "no member to swap");
      const target = cards[best.i].querySelector(".poke-card") || cards[best.i];
      legendaryAt = 0; releasedAt = Date.now(); lastActionAt = Date.now();
      logDecision("legendary", opts, `in for ${team[best.i].name}`);
      clickEl(target);
      return `legendary: ${legend.name} joined in place of ${team[best.i].name}`;
    }
    function handleSwapScreen(idleFor) {
      const root = document.getElementById("swap-screen");
      const cancel = document.getElementById("btn-cancel-swap") || findButtonAnywhere(/\b(cancel|keep|skip|back|release none|don.?t)\b/i);
      // (Only after a legendary node: the screen's "swap-event" look is also used for other events.)
      if (!pendingRelease && ((legendaryAt && Date.now() - legendaryAt < 240000) || state.currentNode?.type === "legendary")) {
        if (Date.now() - lastActionAt < 800) return "legendary: waiting";
        return handleLegendarySwap(idleFor, root, cancel);
      }
      const bail = why => {
        pendingRelease = null;
        if (cancel) { lastActionAt = Date.now(); clickEl(cancel); console.log(`[Pokelike Bot] replace screen -> cancel (${why})`); return `replace: cancelled (${why})`; }
        return idleFor > 4000 ? "learn" : `replace: looking for cancel (${why})`;
      };
      if (Date.now() - releasedAt < 2500) return "replace: waiting";
      if (!pendingRelease || Date.now() - pendingRelease.at > 60000) return bail("no replacement planned");
      const team = state.team || [];
      let idx = pendingRelease.uid != null ? team.findIndex(m => m && m._uid === pendingRelease.uid) : -1;
      if (idx < 0) idx = team.findIndex(m => m && m.name === pendingRelease.name);
      if (idx < 0) return bail("member not found");
      const list = document.getElementById("swap-choices") || root;
      let cards = [...(list?.querySelectorAll(".poke-card") || [])].filter(visible);
      if (cards.length !== team.length) cards = [...(list?.children || [])].filter(visible);
      const card = cards.length === team.length ? cards[idx] : cards.find(el => new RegExp("\\b" + pendingRelease.name + "\\b", "i").test(norm(el.innerText)));
      if (!card || !new RegExp(pendingRelease.name, "i").test(norm(card.innerText))) return bail(`no card for ${pendingRelease.name}`);
      const target = card.querySelector(".poke-card") || card;
      releasedAt = Date.now(); lastActionAt = Date.now();
      console.log(`[Pokelike Bot] replace screen -> releasing ${pendingRelease.name}`);
      const name = pendingRelease.name; pendingRelease = null;
      clickEl(target);
      return `replace: released ${name}`;
    }

    // Catch screen: catch the Pokemon that helps the run most. Free while the team has room (< 6);
    // with a full team it flees instead, because a catch would open the replace-a-member screen.
    let caughtAt = 0;
    // Relic screen (#passive-choices): pick the relic that suits the team best. When the relic slots are full the
    // same screen lists the relics we own (click one to drop it for the new one) and a skip button.
    let relicClickedAt = 0;
    function handlePassiveScreen() {
      if (Date.now() - relicClickedAt < 1500) return "relic: picking...";
      const root = document.getElementById("passive-choices") || document.getElementById("passive-screen");
      if (!root) return null;
      const all = [...root.children].filter(visible);
      const skip = all.find(el => /choice-skip-cell/.test(el.className)) || findButtonAnywhere(/^\s*(skip|no thanks|decline)\b/i);
      const cards = all.filter(el => el !== skip && el.querySelector(".item-name")).map(el => {
        const r = relicOfCard(el);
        const pv = relicPickValue(r);
        return { el, r, name: r?.name || norm(el.querySelector(".item-name").innerText), v: pv.v, hand: pv.hand, m: pv.m };
      });
      const tag = c => `${c.name} ${c.v.toFixed(2)}${c.m != null ? ` (hand ${c.hand.toFixed(1)}, fight ${c.m.toFixed(1)})` : ""}`;
      if (relicMeasureCtx && cards.some(c => c.m != null)) console.log(`[Pokelike Bot] relics measured with the game's engine vs ${relicMeasureCtx.boss || "the next boss"}${relicMeasureCtx.stress ? ` played ${relicMeasureCtx.stress > 0 ? "+" : ""}${relicMeasureCtx.stress} levels (a contest shows more)` : ""}${relicMeasureCtx.plan ? `, on the planned team (${relicMeasureCtx.plan})` : ""} (Power Bracer = 4.5)`);
      if (!cards.length) return skip ? null : "relic: loading";
      const owned = new Set((state.passives || []).map(p => p.id));
      const mine = cards.filter(c => c.r?.id && owned.has(c.r.id));
      const click = (el, what) => { relicClickedAt = Date.now(); lastActionAt = Date.now(); clickEl(el); return what; };
      if (mine.length) {
        // Replace mode: the one card that isn't ours is the new relic.
        const offer = cards.find(c => !mine.includes(c));
        const worst = mine.filter(c => !c.r?.curse).sort((a, b) => a.v - b.v)[0];
        console.log(`[Pokelike Bot] relic slots full -> new ${offer ? tag(offer) : "?"} vs ` + mine.map(tag).join(" | "));
        const opts = (offer ? [{ n: "NEW " + offer.name + (offer.m != null ? "~" : ""), v: offer.v }] : []).concat(mine.map(c => ({ n: c.name + (c.m != null ? "~" : ""), v: c.v })));
        if (offer && worst && offer.v > worst.v + 0.5) { logDecision("relic-replace", opts, `${offer.name} for ${worst.name}`); return click(worst.el, `relic: dropped ${worst.name} for ${offer.name}`); }
        if (skip) { logDecision("relic-replace", opts, "kept"); return click(skip, `relic: kept ours, skipped ${offer ? offer.name : "the new one"}`); }
        return "relic: waiting for you";
      }
      const ranked = cards.slice().sort((a, b) => b.v - a.v);
      console.log(`[Pokelike Bot] relic -> ` + ranked.map(c => `${c.r?.id ? c.r.id + " " : ""}${tag(c)}`).join(" | ") + ` => ${ranked[0].v > 0 || !skip ? ranked[0].name : "skip"}`);
      const opts = ranked.map(c => ({ n: c.name + (c.m != null ? "~" : ""), v: c.v }));
      const first = !(state.passives || []).length;
      if (ranked[0].v <= 0 && skip) { logDecision(first ? "relic-start" : "relic", opts, "skip"); return click(skip, "relic: none worth it, skipped"); }
      logDecision(first ? "relic-start" : "relic", opts, ranked[0].name, { carry: towerCarry()?.name });
      return click(ranked[0].el, `relic: ${ranked[0].name}`);
    }

    // Rerolling a catch card costs nothing, so reroll every card that isn't the best one (the best is kept), a few
    // times per catch node, before choosing. Returns a note if it rerolled, else null.
    let rerollAt = 0, rerollKey = null, rerollCount = {};
    function tryReroll(cards, scoreOf) {
      const key = `${state.runSeed}:${state.currentNode?.id}`;
      if (rerollKey !== key) { rerollKey = key; rerollCount = {}; }
      const scored = cards.map((c, i) => ({ c, i, v: scoreOf(c) }));
      const best = scored.reduce((a, x) => (x.v > a.v ? x : a), scored[0]);
      const total = Object.values(rerollCount).reduce((a, n) => a + n, 0);
      if (total >= REROLL_MAX_PER_NODE) return null;
      const pick = scored.filter(x => x !== best && !x.c.shiny && (rerollCount[x.i] || 0) < REROLL_MAX_PER_CARD)
        .sort((a, b) => a.v - b.v).find(x => cardRerollBtn(x.c.el));
      if (!pick) return null;
      rerollCount[pick.i] = (rerollCount[pick.i] || 0) + 1;
      rerollAt = Date.now(); lastActionAt = Date.now();
      clickEl(cardRerollBtn(pick.c.el));
      logDecision("reroll", scored.map(x => ({ n: x.c.name, v: x.v })), pick.c.name);
      console.log(`[Pokelike Bot] catch: rerolled ${pick.c.name} (${pick.v.toFixed(2)}), keeping ${best.c.name} (${best.v.toFixed(2)}) as the best so far`);
      return `catch: rerolled ${pick.c.name}`;
    }

    function handleCatchScreen() {
      const b = window.__pokelikeBrain;
      if (localStorage.getItem(AUTO_CATCH_KEY) === "0" || !b) return "waiting for you (catch)";
      if (Date.now() - caughtAt < 2500) return "catching...";
      if (Date.now() - rerollAt < 1200) return "catch: rerolling...";
      const cards = catchCards();
      const skip = findButtonAnywhere(/\b(skip|flee)\b/i);
      if (!cards.length) return skip ? "catch: no readable cards, waiting for you" : "catch: loading";
      const teamFull = (state.team || []).length >= 6;
      if (teamFull) {
        // Full team: catch only if an offer is clearly better than our weakest member, then release that member
        // on the next screen. A catch comes in at the map's level and stays that far behind (every member gains
        // the same levels), so each level below the member it replaces counts against it.
        const team6 = state.team || [];
        const { gyms, next } = gymsAndNext();
        const rows = tradeTeamRows();
        // Never the tower carry: the run is built around it (relics, items, passives).
        // Hand gain for every member it could replace; the two best are also played on the game's engine
        // (catchMeasured with the card in that member's place) and the two are blended.
        const handGains = c => team6.map((m, i) => {
          if (isCarryAt(i)) return null;
          const v = catchTotal(b.scoreCatch(c, rows.filter((_, k) => k !== i), gyms, next, typeMult), c) - REPLACE_PER_LEVEL * Math.max(0, (m.level || 5) - c.level);
          return { c, i, v, hand: v - keepValue(i) };
        }).filter(Boolean);
        const options = c => handGains(c).sort((x, y) => y.hand - x.hand).map((o, k) => {
          const pv = k < 2 ? catchPickValue(o.hand, c, o.i) : { v: o.hand, m: null };
          return { ...o, gain: pv.v, m: pv.m };
        });
        const gainOf = c => Math.max(...options(c).map(o => o.gain), -Infinity);
        const rr = tryReroll(cards, gainOf);
        if (rr) return rr;
        let best = null;
        for (const c of cards) for (const o of options(c)) if (!best || o.gain > best.gain) best = o;
        if (best) console.log(`[Pokelike Bot] catch with a full team -> best: ${best.c.name} Lv${best.c.level} for ${team6[best.i].name} Lv${team6[best.i].level} (offer ${best.v.toFixed(2)} vs keep ${(best.v - best.hand).toFixed(2)}, hand gain ${best.hand.toFixed(2)}${best.m != null ? `, fight ${best.m.toFixed(2)}` : ""}, gain ${best.gain.toFixed(2)})`);
        if (best) logDecision("catch-swap", [{ n: `${best.c.name} L${best.c.level} for ${team6[best.i].name}${best.m != null ? "~" : ""}`, v: best.gain }], best.gain >= REPLACE_MARGIN ? best.c.name : "fled");
        if (best && best.gain >= REPLACE_MARGIN) {
          pendingRelease = { uid: team6[best.i]._uid ?? null, name: team6[best.i].name, idx: best.i, at: Date.now() };
          caughtAt = Date.now(); lastActionAt = Date.now();
          clickEl(best.c.el);
          b.recordCatch(best.c.name, best.c.types);
          return `catch: ${best.c.name}, replacing ${team6[best.i].name}`;
        }
        if (skip) { caughtAt = Date.now(); lastActionAt = Date.now(); clickEl(skip); return "catch: team full, nothing better, fled"; }
        return "catch: team full, waiting for you";
      }
      const team = (state.team || []).filter(Boolean).map(m => ({ name: m.name, types: m.types || [], level: m.level, bst: finalBst(m.speciesId) }));
      const gyms = gymList().concat(eliteList()); // the Elite Four and the Champion count as later "gyms"
      const next = Math.min(gymStart(), Math.max(gyms.length - 1, 0));
      const scoreOf = c => catchPickValue(catchTotal(b.scoreCatch(c, team, gyms, next, typeMult), c), c).v;
      const rr = tryReroll(cards, scoreOf);
      if (rr) return rr;
      const ranked = cards.map(c => { const r = b.scoreCatch(c, team, gyms, next, typeMult); const tb = towerTraitBonus(c.types, c.traitInfo, c); const pv = catchPickValue(catchTotal(r, c), c); return { c, r: { ...r, score: pv.v, hand: pv.hand, m: pv.m, traits: tb } }; }).sort((x, y) => y.r.score - x.r.score);
      if (catchMeasureCtx && ranked.some(x => x.r.m != null)) console.log(`[Pokelike Bot] catches played on the game's engine vs ${catchMeasureCtx.list.map(c => `${c.name}${c.add ? ` (us +${c.add} levels)` : ""}`).join(" and ")} (Power Bracer = ${CATCH_PB_POINTS})`);
      console.log(`[Pokelike Bot] catch (next gym: ${gyms[next]?.type || "?"}) -> ` + ranked.map(({ c, r }) =>
        `${c.name}${c.shiny ? " SHINY" : ""} [${c.types.join("/")}] ${r.score.toFixed(2)}${r.m != null ? ` (hand ${r.hand.toFixed(2)}, fight ${r.m.toFixed(2)})` : ""} (carry ${(r.carry || 0).toFixed(2)}, potential ${r.potential.toFixed(2)}, coverage ${r.coverage.toFixed(2)}, defense ${r.defense.toFixed(2)}, learned ${r.learned.toFixed(2)}${r.traits ? `, traits ${r.traits.toFixed(2)}` : ""}${c.traitInfo ? ` [${c.traitInfo.map(x => `${x.type} ${x.have}/${x.next}${x.isNew ? " NEW T" + x.tier : ""}`).join(", ")}]` : ""})`).join(" | ") + ` => ${ranked[0].c.name}`);
      const best = ranked[0];
      logDecision("catch", ranked.map(({ c, r }) => ({ n: `${c.name}${c.shiny ? "*" : ""}${r.m != null ? "~" : ""} L${c.level}${r.traits ? " t" + r.traits.toFixed(2) : ""}`, v: r.score })), best.c.name, { rerolls: Object.values(rerollCount).reduce((a, n) => a + n, 0) });
      caughtAt = Date.now(); lastActionAt = Date.now();
      clickEl(best.c.el);
      b.recordCatch(best.c.name, best.c.types);
      return `catch: ${best.c.name} (${best.c.types.join("/")})${best.c.newDex ? ", new for the Pokedex" : ""}`;
    }

    // Item screen: score every offered item (held items by what they add to the Pokemon that gains most,
    // usable ones by what they do now) and take the best, or skip if nothing is worth a bag slot.
    let itemClickedAt = 0;
    function itemCards() {
      const root = document.getElementById("item-screen");
      return [...(root?.querySelectorAll(".item-card") || [])].filter(visible).map(el => {
        const name = norm(el.querySelector(".item-name")?.innerText || "");
        return { el, name, id: itemIdByName(name), usable: !!el.querySelector(".item-tag--usable") };
      }).filter(c => c.name);
    }
    function handleItemScreen() {
      const b = window.__pokelikeBrain;
      if (localStorage.getItem(ITEM_AUTO_KEY) === "0" || !b) return "waiting for you (item)";
      if (Date.now() - itemClickedAt < 2500) return "taking item...";
      const cards = itemCards();
      const skip = document.getElementById("btn-skip-item") || findButtonAnywhere(/\bskip\b/i);
      if (!cards.length) return skip ? "item: no readable cards, waiting for you" : "item: loading";
      const rows = holderRows(), ctx = itemContext();
      const ranked = cards.map(c => {
        if (!c.id) return { c, r: { score: -1, holder: null, learned: 0 } };
        return { c, r: b.scoreItem(c.id, itemRowsFor(c.id, rows), ctx) };
      }).sort((x, y) => y.r.score - x.r.score);
      const best = ranked[0];
      const full = bagFull();
      const take = best.r.score > 1 && !full;
      console.log(`[Pokelike Bot] item -> ` + ranked.map(({ c, r }) =>
        `${c.name}${c.usable ? " (usable)" : ""} ${r.score.toFixed(1)}${r.holder != null ? " for " + rows[r.holder]?.name : ""}${r.learned ? ` learned ${r.learned.toFixed(2)}` : ""}`).join(" | ")
        + ` => ${take ? best.c.name : full ? "skip (bag full)" : "skip"}`);
      itemClickedAt = Date.now(); lastActionAt = Date.now();
      if (take) {
        clickEl(best.c.el);
        b.recordItem(best.c.id);
        return `item: took ${best.c.name}`;
      }
      if (skip) { clickEl(skip); return "item: skipped"; }
      return "item: nothing worth taking, waiting for you";
    }

    // Bag: equip held items on the Pokemon that gains most, use usable items when they help.
    // One action per tick, only on the map with no pop-up open.
    const bagTried = {};
    function manageBag() {
      const b = window.__pokelikeBrain;
      if (localStorage.getItem(ITEM_AUTO_KEY) === "0" || !b) return null;
      const bag = state.items || [];
      if (!bag.length) return null;
      if ([...document.querySelectorAll("#item-equip-modal, .item-equip-overlay, .equip-item-name")].some(visible)) return "pop-up open, waiting";
      const rows = holderRows(), ctx = itemContext();
      for (let i = 0; i < bag.length; i++) {
        const it = bag[i];
        const id = it?.id;
        if (!id || Date.now() - (bagTried[id] || 0) < 10000) continue;
        const r = b.scoreItem(id, itemRowsFor(id, rows), ctx);
        if (r.holder == null) continue;
        if (!b.isUsable(id)) {
          if (r.score <= 0.5 || typeof equipItemFromBag !== "function") continue;
          bagTried[id] = Date.now();
          const ok = equipItemFromBag(i, r.holder);
          console.log(`[Pokelike Bot] equip ${it.name || id} -> ${rows[r.holder].name} (gain ${r.score.toFixed(1)})${ok ? "" : " FAILED"}`);
          return ok ? `equipped ${it.name || id} on ${rows[r.holder].name}` : null;
        }
        // Usable: Sacred Ash waits until it really matters.
        if (id === "sacred_ash" && !rows.some(h => h.fainted || (h.lead && h.hpFrac < 0.3))) continue;
        if (r.score <= 1 || typeof openUsableItemModal !== "function") continue;
        bagTried[id] = Date.now();
        try { openUsableItemModal(it, i); } catch (e) { console.warn("[Pokelike Bot] could not open", id, e); continue; }
        lastActionAt = Date.now();
        return `opening ${it.name || id} for ${rows[r.holder].name}`;
      }
      return null;
    }

    function tick() {
      if (!running) return;
      timer = setTimeout(tick, OPTIONS.tickMs);

      const bad = unsafeReason();
      if (bad) return halt(`unsafe mode: ${bad}`);
      const hasState = typeof state === "object" && !!state;

      const screen = screenId();
      if (screen !== "title-screen" && screen !== "trainer-screen") regionClickedOn = null;
      if (screen !== "starter-screen") starterPick = null; // a fresh random pick at the next starter screen
      if (screen === "gameover-screen") {
        if (!countedDefeat) {
          countedDefeat = true; defeats++;
          if (pending && hasState) { window.__pokelikeBrain?.recordNode(pending.key, nodeOutcome(pending.before, snapTeam(), true)); pending = null; }
          window.__pokelikeBrain?.recordRun("death");
        }
      } else countedDefeat = false;
      if (pending && hasState && (screen === "map-screen" || screen === "badge-screen") && state.map?.nodes?.[pending.id]?.visited) {
        window.__pokelikeBrain?.recordNode(pending.key, nodeOutcome(pending.before, snapTeam(), false));
        pending = null;
      }
      if (pending && (screen === "title-screen" || screen === "starter-screen")) pending = null;
      const badges = hasState ? (state.badges || 0) : 0;
      const key = `${screen}|${badges}|${hasState ? state.currentNode?.id : ""}|${hasState ? state.team?.map(m => m.currentHp).join(",") : ""}`;
      if (key !== lastKey) { lastKey = key; lastChangeAt = Date.now(); }
      const idleFor = Date.now() - lastChangeAt;

      // Learning credit: a run counts as a "badge run" once it earns its first badge (then keeps playing).
      if (hasState && badges >= 1 && localStorage.getItem("pokelikeBotBadgeRun") !== String(state.runSeed)) {
        localStorage.setItem("pokelikeBotBadgeRun", String(state.runSeed));
        window.__pokelikeBrain?.recordRun("badge");
      }
      if (hasState && badges >= targetBadges() && screen !== "title-screen" && screen !== "trainer-screen") {
        return halt(`reached ${badges} badge(s)`, "good");
      }

      if (screen === "endless-stage-complete") {
        // A tower stage cleared: log it, then Play Again (the same stage) unless auto restart is off.
        if (towerRun) { towerRun = false; logDecision("tower-end", [], "won", { bosses: towerLearnRecord(), at: lastTowerTag?.at, relics: lastTowerTag?.relics, traits: lastTowerTag?.traits, team: lastTeam }); }
        if (localStorage.getItem(AUTO_KEY) === "0") return halt("tower stage cleared - auto restart is off");
        if (Date.now() - lastActionAt < 1500) return;
        const again = findButtonAnywhere(/play again/i);
        if (again) { lastActionAt = Date.now(); clickEl(again); note = "tower stage cleared - Play Again"; }
        else if (idleFor > 4000) return learn(screen);
        else note = "tower stage cleared: looking for Play Again";
        return badge(note);
      }
      if (screen === "win-screen") { if (towerRun) logDecision("tower-end", [], "won", { bosses: towerLearnRecord(), at: lastTowerTag?.at, relics: lastTowerTag?.relics, team: lastTeam }); return halt("run won"); }
      if (hasState && isTower()) towerRun = true;
      else if (hasState && screen === "map-screen") towerRun = false;
      if (hasState && towerHardcore()) return halt("this is a Hardcore tower run - the bot only plays Normal tower runs");
      // The bot doesn't start tower runs itself: when one ends, stop and leave the next start to the player.
      if (screen === "gameover-screen" && towerRun) {
        towerRun = false;
        const f = (window.__pokelikeBotFights || []).slice(-1)[0];
        const prog = towerLearnRecord();
        logDecision("tower-end", [], "lost", { bosses: prog, at: lastTowerTag?.at, relics: lastTowerTag?.relics, traits: lastTowerTag?.traits, team: lastTeam, lastFight: f ? `${f.node}${f.label ? ":" + f.label : ""} ${f.result}` : null });
        if (localStorage.getItem(AUTO_KEY) === "0") return halt("tower run over - auto restart is off");
        // fall through: the game-over handler below clicks Play Again / Continue, then the menu walker
        // takes it back into the tower
      }
      if (hasState && screen === "map-screen") { try { localStorage.setItem(MODE_KEY, isTower() ? "tower" : "story"); } catch (_) {} }
      // Tower mode: between runs, find the way back into a Normal tower run.
      if (localStorage.getItem(MODE_KEY) === "tower" && localStorage.getItem(AUTO_KEY) !== "0"
          && (!screen || screen === "title-screen" || !document.getElementById(screen))
          && Date.now() - lastActionAt >= 800) {
        const t = towerMenuStep();
        if (t) { lastActionAt = Date.now(); note = t; return badge(note); }
        if (screen !== "title-screen") {
          if (idleFor > 6000) return learn(screen || "tower-menu");
          note = "tower: looking for the way back in"; return badge(note);
        }
      }
      if (hasState && isTower()) { try { towerLearnTrack(); } catch (_) {} lastTowerTag = towerTag(); lastTeam = (state.team || []).map(m => `${m.name} L${m.level}${m.heldItem ? " @" + (m.heldItem.name || m.heldItem.id) : ""}`); }
      if (screen === "title-screen" || screen === "trainer-screen") {
        if (localStorage.getItem(AUTO_KEY) === "0") { note = "waiting for you to start a run"; return badge(`Bot on - ${note}`); }
        if (defeats >= OPTIONS.maxAutoRuns) return halt(`${defeats} runs in a row ended before reaching the map, stopping`);
        if (Date.now() - lastActionAt < 800) return;
        const items = clickablesIn(document.getElementById(screen));
        const text = el => norm(el.innerText) + " " + el.id;
        // Pick the region first (once per visit to this screen), then start the run.
        const towerMode = localStorage.getItem(MODE_KEY) === "tower";
        const regionBtn = !towerMode && REGION_BTN_RE[region()] && regionClickedOn !== screen
          ? items.find(el => REGION_BTN_RE[region()].test(text(el)) && !AVOID_TITLE_RE.test(text(el)) && !/silver[_ ]?powder/i.test(text(el)))
          : null;
        if (regionBtn) { regionClickedOn = screen; lastActionAt = Date.now(); clickEl(regionBtn); note = `${screen.replace("-screen", "")}: region ${region()}`; return badge(note); }
        const pick = screen === "title-screen"
          ? items.find(el => NEW_RUN_RE.test(text(el)) && !AVOID_TITLE_RE.test(text(el)))
          : items.find(el => /confirm|start|go\b|begin|next/i.test(text(el)) && !AVOID_TRAINER_RE.test(text(el))) || items.find(el => !AVOID_TRAINER_RE.test(text(el)));
        if (pick) { lastActionAt = Date.now(); clickEl(pick); note = `${screen.replace("-screen", "")}: ${norm(pick.innerText).slice(0, 24) || pick.id || "clicked"}`; }
        else if (idleFor > 4000) return learn(screen);
        else note = `${screen.replace("-screen", "")}: looking for the new run button`;
        return badge(`Bot on (v${VERSION}) - defeats ${defeats}\n${note}`);
      }
      if (screen === "gameover-screen" && Date.now() - lastActionAt >= 800) {
        const cont = findButtonAnywhere(PLAY_AGAIN_RE) || findContinueAnywhere() || findButtonAnywhere(NEXT_BTN_RE) || findButtonAnywhere(/\b(title|menu|home|ok)\b/i);
        if (cont) { lastActionAt = Date.now(); clickEl(cont); note = `run ended: ${norm(cont.innerText).slice(0, 20) || cont.id || "continue"}`; }
        else if (idleFor > 4000) return learn(screen);
        else note = "run ended: looking for Play Again";
        return badge(`Bot on (v${VERSION}) - defeats ${defeats}\n${note}`);
      }
      if (!hasState && screen !== "starter-screen") { note = "no run yet"; return badge(`Bot on - ${note}`); }

      if (hasState && Date.now() - lastActionAt >= 800) {
        const ev = handleEeveeChoice();
        if (ev) { note = ev; return badge(note); }
      }
      if (hasState) {
        const evoNote = handleEvolution();
        if (evoNote) { note = evoNote; return badge(note); }
      }
      if (hasState && Date.now() - lastActionAt >= 600) {
        const tmNote = handleMoveTutor() || handleItemModal();
        if (tmNote) { note = tmNote; return badge(note); }
      }
      if (screen === "item-screen" && hasState) { note = handleItemScreen(); return badge(note); }
      if (screen === "catch-screen" && hasState) { note = handleCatchScreen(); return badge(note); }
      if (screen === "swap-screen" && hasState && !state.savedTrade) {
        // A trade-release screen (endless modes) shares this screen; the bot declines those (cancel).
        note = handleSwapScreen(idleFor);
        if (note === "learn") return learn(screen);
        return badge(note);
      }
      if (HUMAN_SCREENS.has(screen)) { note = `waiting for you (${screen.replace("-screen", "")})`; return badge(`Bot on - ${note}`); }

      if (Date.now() - lastActionAt < 400) return;

      const stuckLimit = screen === "battle-screen" ? OPTIONS.battleStuckMs : OPTIONS.stuckMs;
      if (idleFor > stuckLimit) return learn(screen);

      if (screen === "map-screen") {
        const confirmNote = handleResetConfirm();
        if (confirmNote) { note = confirmNote; return badge(note); }
        // A pop-up (item, Move Tutor...) is open over the map: never click map nodes behind it.
        if ([...document.querySelectorAll("#item-equip-modal, .item-equip-overlay, .equip-item-name")].some(visible)) {
          note = "pop-up open"; return badge(note);
        }
        const rerollNote = maybeRerollMap0(window.__pokelikeBrain);
        if (rerollNote) { note = rerollNote; return badge(note); }
        const bagNote = manageBag();
        if (bagNote) { note = bagNote; return badge(note); }
        // Re-use the node chosen before a lead swap, so the swap and the click go together.
        let node = chosen && Date.now() - chosen.at < 5000 && getAccessibleNodes(state.map).find(n => n.id === chosen.id) || pickNode();
        chosen = null;
        if (!node) return halt("no accessible map nodes");
        const foes = nodeFoes(node, window.__pokelikeBrain);
        if (!foes) lastArrange = { nodeId: node.id, text: node.type === "question" ? "not checked (? node: fight unknown until clicked)" : "not checked (no foe info)" };
        else if (typeof swapPartyLeadWith !== "function") lastArrange = { nodeId: node.id, text: "not checked (game swap function missing)" };
        if (foes && typeof swapPartyLeadWith === "function" && chosenArranged !== `${state.runSeed}:${state.currentMap}:${node.id}`) {
          const what = node.type === "boss" ? `${nextGym()?.elite ? "Elite Four" : "gym"} (${nextGym()?.type || "?"})` : node.type === "trainer" ? `trainer (${(trainerTypes(node) || []).join("/") || "?"})` : foes.label || (RIVAL_TYPES.has(node.type) ? node.type : "wild battle");
          chosenArranged = `${state.runSeed}:${state.currentMap}:${node.id}`;
          let changed = false, itemsMoved = false, orderMoved = false;
          try { itemsMoved = changed = arrangeItemsFor(foes, what); } catch (e) { console.warn("[Pokelike Bot] item swap error", e); }
          try { orderMoved = arrangeFor(foes, what); changed = orderMoved || changed; } catch (e) { console.warn("[Pokelike Bot] order error", e); }
          lastArrange = { nodeId: node.id, text: `${orderMoved ? "reordered" : "kept order"}${itemsMoved ? ", items moved" : ""} vs ${what}` };
          if (changed) {
            chosen = { id: node.id, at: Date.now() };
            lastActionAt = Date.now();
            note = `team order set for ${what}`;
            return badge(note);
          }
          if (node.type !== "battle") console.log(`[Pokelike Bot] order for ${what}: keeping ${(state.team || []).map(m => m.name).join(" > ")}`);
        }
        lastActionAt = Date.now();
        defeats = 0; // the run is playing normally, so earlier defeats were ordinary losses, not a broken loop
        note = `map -> ${node.type} ${node.id}`;
        if (node.type === "legendary") legendaryAt = Date.now();
        pending = { id: node.id, key: window.__pokelikeBrain ? window.__pokelikeBrain.nodeKey(node.type, tmWouldHelp()) : node.type, before: snapTeam(), at: Date.now() };
        if (isTower() && node.type === "boss") {
          // In the tower, click the node on the map like a player. Calling onNodeClick directly runs the story
          // version of the node: a boss then becomes story gym #currentMap (Lt. Surge on tower map 2), not the
          // tower boss.
          const el = nodeElement(node);
          if (!el) { pending = null; console.warn("[Pokelike Bot] tower: can't find the map node to click", node.id, nodeElementDebug()); return halt(`tower: can't find map node ${node.id} on screen (see console)`); }
          clickEl(el);
        } else Promise.resolve(onNodeClick(node)).catch(e => console.warn("[Pokelike Bot] onNodeClick error", e));
      } else if (screen === "battle-screen") {
        // Battles play themselves; but if the battle has been still for a while, a button may be waiting
        // (continue after the result, a level-up / evolution note...). Never press run / flee / forfeit.
        // After a loss (whole team fainted) the result waits for a click: react quickly then.
        const teamDown = hasState && (state.team || []).length > 0 && (state.team || []).every(m => !m || m.currentHp <= 0);
        const btn = idleFor > (teamDown ? 1500 : 5000) && (findButtonAnywhere(PLAY_AGAIN_RE)
          || findButtonAnywhere(/^\s*(continue|next|ok|okay|done|close|got it|confirm|results?|game over|back|fight|start|go)\b/i));
        if (btn && !/\b(run|flee|forfeit|give up|surrender|quit)\b/i.test(norm(btn.innerText))) {
          lastActionAt = Date.now(); clickEl(btn);
          note = `battle: clicked "${norm(btn.innerText).slice(0, 20)}"`;
          console.log(`[Pokelike Bot] battle screen was still for ${(idleFor / 1000) | 0}s, clicked "${norm(btn.innerText).slice(0, 30)}"`);
        } else note = "battle running";
      } else if (screen === "starter-screen") {
        let towerStart = false;
        try { towerStart = isTower() || (typeof endlessState !== "undefined" && !!endlessState && !!endlessState.active); } catch (_) {}
        if (!starterPick) { const list = defaultStarters(); starterPick = towerStart ? (localStorage.getItem(TOWER_STARTER_KEY) || "Aerodactyl") : (localStorage.getItem(STARTER_KEY) || list[Math.floor(Math.random() * list.length)]); }
        const want = starterPick;
        // Tower: the starter list is the PC (#starter-choices .dex-card, name in .dex-name), filtered by a search
        // box. Click the card whose name is exactly the one we want; if it isn't listed, type its name in the box.
        const pcCards = [...document.querySelectorAll("#starter-choices .dex-card")].filter(visible);
        if (pcCards.length || document.querySelector("#starter-choices .pc-box")) {
          if (Date.now() - lastActionAt < 800) return;
          const exact = pcCards.find(el => norm(el.querySelector(".dex-name")?.innerText).toLowerCase() === want.toLowerCase());
          if (exact) { lastActionAt = Date.now(); clickEl(exact); note = `tower starter: ${want}`; window.__pokelikeBrain?.newRun(); }
          else {
            const box = document.querySelector("#starter-choices input[type='search'], #starter-choices input");
            if (box && box.value !== want) {
              box.focus(); box.value = want;
              box.dispatchEvent(new Event("input", { bubbles: true })); box.dispatchEvent(new Event("change", { bubbles: true }));
              lastActionAt = Date.now(); note = `tower starter: searching for ${want}`;
            } else if (idleFor > 4000) return halt(`tower starter: ${want} isn't in your PC list - pick a starter yourself, or set another with localStorage.setItem("${TOWER_STARTER_KEY}", "Name")`);
            else note = `tower starter: looking for ${want}`;
          }
          return badge(`Bot on (v${VERSION})\n${note}`);
        }
        const cards = clickablesIn(document.getElementById(screen));
        const card = cards.find(el => new RegExp(want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(haystack(el)));
        if (card) { lastActionAt = Date.now(); clickEl(card); note = `starter: ${want}`; window.__pokelikeBrain?.newRun(); }
        else {
          const confirm = cards.find(el => NEXT_BTN_RE.test(norm(el.innerText)) || /confirm|next|continue/i.test(el.id));
          if (confirm) { lastActionAt = Date.now(); clickEl(confirm); note = "starter: confirm"; }
          else if (idleFor > 3000) return learn(screen);
          else note = `starter: looking for ${want}`;
        }
      } else if (screen === "gameover-screen") {
        // Run ended: press Continue, then wait on the title/starter screens for the next run.
        const items = clickablesIn(document.getElementById(screen));
        const cont = findButtonAnywhere(PLAY_AGAIN_RE) || findContinueAnywhere() || items.find(el => /continue/i.test(norm(el.innerText)) || /continue/i.test(el.id)) || items.find(el => NEXT_BTN_RE.test(norm(el.innerText)));
        if (cont) { lastActionAt = Date.now(); clickEl(cont); note = `run ended: ${norm(cont.innerText).slice(0, 20) || "continue"}`; }
        else if (idleFor > 3000) return learn(screen);
        else note = "run ended: looking for continue";
      } else if (screen === "passive-screen") {
        const r = handlePassiveScreen();
        if (r) note = r;
        else { const did = act(screen); if (did) { lastActionAt = Date.now(); note = `relic: ${did}`; } else if (idleFor > 4000) return learn(screen); else note = "relic: looking"; }
      } else if (screen === "trade-screen") {
        note = handleTradeScreen(idleFor);
        if (note === "learn") return learn(screen);
      } else if (screen === "elite-prep-screen") {
        // Before an Elite Four fight: put the best answer to this opponent in front, then press the fight button.
        const foe = isTower() ? nextGym() : eliteList()[state.eliteIndex || 0];
        const key = isTower() ? `${state.runSeed}:tower:${(() => { try { return `${endlessState.stageNumber}-${endlessState.regionNumber}-${endlessState.mapIndexInRegion}`; } catch (_) { return "?"; } })()}` : `${state.runSeed}:${state.eliteIndex || 0}`;
        if (foe && elitePrepDone !== key && isTower()) {
          // Tower boss: one fight, HP comes back at the next map. Best items and order for this team.
          elitePrepDone = key;
          const tFoes = foe.team.map(f => ({ ...f }));
          let changed = false;
          try { changed = arrangeItemsFor(tFoes, `${foe.name} (${foe.type})`); } catch (e) { console.warn("[Pokelike Bot] item swap error", e); }
          try { changed = arrangeFor(tFoes, `${foe.name} (${foe.type})`) || changed; } catch (e) { console.warn("[Pokelike Bot] order error", e); }
          if (changed) { lastActionAt = Date.now(); note = `tower boss prep: lead ${state.team[0]?.name}`; return; }
        }
        if (foe && elitePrepDone !== key) {
          elitePrepDone = key;
          let changed = false;
          const eFoes = foe.team.map(f => ({ ...f, moveTier: 2 }));
          try { changed = arrangeItemsFor(eFoes, `${foe.name} (${foe.type})`); } catch (e) { console.warn("[Pokelike Bot] item swap error", e); }
          try {
            const idx = state.eliteIndex || 0;
            const fights = eliteList().slice(idx).map(g => g.team.map(f => ({ ...f, moveTier: 2 })));
            const g = gauntletOrder(fights);
            const cur = (state.team || []).map((m, i) => i);
            if (g && !g.order.every((i, k) => i === cur[k])) {
              const names = g.order.map(i => state.team[i].name);
              if (applyOrder(g.order)) {
                changed = true;
                console.log(`[Pokelike Bot] elite order for ${foe.name}: ${names.join(" > ")} (sim wins ${g.wins}/${fights.length} in a row, this fight: ${g.first ? g.first.ours.join(", ") : "?"})`);
              }
            } else if (!g) changed = arrangeFor(eFoes, `${foe.name} (${foe.type})`) || changed;
            else console.log(`[Pokelike Bot] elite order for ${foe.name}: keeping (sim wins ${g.wins}/${fights.length} in a row)`);
          } catch (e) { console.warn("[Pokelike Bot] order error", e); }
          if (changed) { lastActionAt = Date.now(); note = `elite prep: lead ${state.team[0]?.name}`; return; }
          console.log(`[Pokelike Bot] order for ${foe.name} (${foe.type}): keeping ${(state.team || []).map(m => m.name).join(" > ")}`);
        }
        if (Date.now() - lastActionAt < 800) return;
        const root = document.getElementById("elite-prep-screen");
        const btns = [...(root?.querySelectorAll("button") || [])].filter(visible);
        const fight = btns.find(el => /\b(fight|battle|start|ready|go|challenge)\b/i.test(norm(el.innerText))) || btns.find(el => /primary/.test(el.className));
        if (fight) { lastActionAt = Date.now(); clickEl(fight); note = `elite: fight ${foe ? foe.name : ""}`; }
        else if (idleFor > 4000) return learn(screen);
        else note = "elite prep: looking for the fight button";
      } else if (screen === "transition-screen") {
        note = "between Elite Four battles"; // the game moves on by itself after 2 seconds
        if (idleFor > 8000) { const b = findContinueAnywhere() || findButtonAnywhere(NEXT_BTN_RE); if (b) { lastActionAt = Date.now(); clickEl(b); } }
      } else if (screen === "badge-screen") {
        const btn = document.getElementById("btn-next-map");
        const next = btn && visible(btn) ? btn : findButtonAnywhere(/next\s*map|continue/i);
        if (next) { lastActionAt = Date.now(); clickEl(next); note = `badge ${badges} - next map`; }
        else if (idleFor > 4000) return learn(screen);
        else note = "badge screen: looking for Next Map";
      } else {
        const did = act(screen);
        if (did) { lastActionAt = Date.now(); note = `${screen}: ${did}`; }
        else if (idleFor > 4000) return learn(screen);
        else note = `${screen}: looking`;
      }
      const learned = window.__pokelikeBrain ? window.__pokelikeBrain.raw() : null;
      badge(`Bot on (v${VERSION}) - badges ${badges}${Number.isFinite(targetBadges()) ? "/" + targetBadges() : " (to the Champion)"}, defeats ${defeats}\n${note}\nHP ${(hpRatio() * 100) | 0}%` +
        (learned ? `\n${brain() ? "learning" : "fixed rules"}: ${learned.fights} fights, ${learned.runs.n} runs` : ""));
    }

    return {
      start() {
        if (running) return; running = true; installFightLogger();
        try { const used = window.__pokelikeBrain?.backfill(withBaseStats(loadFights()), typeMult); if (used) console.log(`[Pokelike Bot] learned from ${used} earlier fight(s)`); } catch (_) {} lastChangeAt = Date.now(); console.log(`[Pokelike Bot] v${VERSION} started`); timer = setTimeout(tick, 200); },
      stop(reason = "disabled") { running = false; removeFightLogger(); clearTimeout(timer); document.getElementById("pokelike-bot-badge")?.remove(); console.log(`[Pokelike Bot] ${reason}`); },
      fights() { return window.__pokelikeBotFights || loadFights(); },
      routes() { try { return JSON.parse(localStorage.getItem(ROUTES_KEY) || "[]"); } catch (_) { return []; } },
      clearRoutes() { localStorage.removeItem(ROUTES_KEY); },
      clearFights() { window.__pokelikeBotFights = []; localStorage.removeItem(FIGHTS_KEY); localStorage.removeItem(DECISIONS_KEY); },
      towerLearned() { const d = towerLearn(); return { runs: d.runs, avgBosses: d.runs ? +(d.prog / d.runs).toFixed(2) : 0, relics: Object.fromEntries(Object.keys(d.relics).map(k => [k, +towerLearned("relics", k).toFixed(2)])), traits: Object.fromEntries(Object.keys(d.traits).map(k => [k, +towerLearned("traits", k).toFixed(2)])) }; },
      resetTowerLearn() { localStorage.removeItem(TOWER_LEARN_KEY); },
      // The current tower run at a glance (for the copied log): where, carry, team, traits, relics with scores.
      version: VERSION,
      // Rank the starters in your PC as tower carries (open the tower's starter screen first). For each: its final
      // form, final stats, and the bot's carry score (attack + speed of the final form, like catches use).
      starters() {
        const cards = [...document.querySelectorAll("#starter-choices .dex-card")];
        if (!cards.length) { console.log("[Pokelike Bot] open the tower starter screen (the PC list) first"); return null; }
        const names = [...new Set(cards.map(el => norm(el.querySelector(".dex-name")?.innerText || "")).filter(Boolean))];
        const rows = names.map(n => {
          const d = dexEntry(n);
          if (!d) return { name: n, note: "not in the Pokedex data" };
          let fid = d.id;
          try { if (typeof resolveEvoForLevel === "function") { const f = resolveEvoForLevel(d.id, 100); if (typeof f === "number") fid = f; } } catch (_) {}
          const fin = statsOf(fid) || d.baseStats || {};
          const fe = window.__POKEDEX__?.[fid] || d;
          const atk = Number(fin.atk) || 0, sp = Number(fin.special) || 0, spe = Number(fin.speed) || 0;
          const bulk = (Number(fin.hp) || 0) + (Number(fin.def) || 0) + (Number(fin.spdef ?? fin.special) || 0);
          return { name: n, final: fe.name || n, types: (fe.types || d.types || []).join("/"), atk, spatk: sp, speed: spe,
            bulk, bst: finalBst(d.id) || 0, carry: +carryScore({ id: d.id, name: n, baseStats: d.baseStats }).toFixed(2) };
        }).sort((a, b) => (b.carry ?? -9) - (a.carry ?? -9) || (b.bst || 0) - (a.bst || 0));
        console.table(rows);
        const text = rows.map((r, i) => r.note ? `${r.name}: ${r.note}` : `${i + 1}. ${r.name}${r.final !== r.name ? " -> " + r.final : ""} [${r.types}] carry ${r.carry} | atk ${r.atk} spatk ${r.spatk} spe ${r.speed} bulk ${r.bulk} bst ${r.bst}`).join("\n");
        try { navigator.clipboard.writeText(text); } catch (_) {}
        console.log(text);
        return rows;
      },
      // Read-only: saves the game's battle code (damage, stats, passives, relics, items, statuses...) as a file,
      // with the obfuscated text lookups (vbW(0x41d2) -> "speciesId") resolved, plus the constant tables those
      // functions use. Nothing is called except the game's own text-lookup functions. Send the file to Claude.
      //   __pokelikeBot.dumpBattleCode()            battle-related functions
      //   __pokelikeBot.dumpBattleCode(["fnName"])  also these names
      // The whole game (not only battles) for the offline tower simulator: every non-native function, the constants
      // they use, and the Pokedex. Several MB.
      dumpGameCode() { return this.dumpBattleCode([], { all: true }); },
      dumpBattleCode(extra = [], opts = {}) {
        const WANT = /battle|damage|calc|stat|stage|trait|passive|relic|poison|status|crit|heal|held|item|move|attack|turn|fight|burn|freez|paraly|sleep|flinch|execute|faint|speed|level|exp|endless|tower|buff|nerf|boss|trainer|mega|weather|splash|drain|recoil|dodge|effect|hit|tier|shiny|berry|gem|plate|memory|tera|zmove|ability|accuracy|miss|priority|switch|ko\b|onKo|team|enemy|foe|power|tm|tutor/i;
        const UI = /^(render|draw|show|hide|update.*(ui|hud|screen|display)|anim|play(sound|music|sfx)|sfx|toast|tooltip|open.*modal|close.*modal|build.*html|.*html$)/i;
        const look = name => {
          // The bot wraps runBattleScreen (its fight log): dump the game's own one.
          if (name === "runBattleScreen" && typeof window.__pokelikeBotOrigRunBattleScreen === "function") return window.__pokelikeBotOrigRunBattleScreen;
          try { return new Function(`return typeof ${name} !== "undefined" ? ${name} : undefined`)(); } catch (_) { return window[name]; }
        };
        const decoders = {};
        const decoderOf = name => {
          if (name in decoders) return decoders[name];
          let f = null;
          try {
            const g = look(name);
            const src = typeof g === "function" ? Function.prototype.toString.call(g) : "";
            // Obfuscator text lookups are short and work on hex offsets; anything touching game state is skipped.
            if (src && src.length < 2000 && /0x[0-9a-f]+/i.test(src) && !/state|document|localStorage|window|fetch/.test(src)) {
              const probe = g(0x1f4);
              if (typeof probe === "string") f = g;
            }
          } catch (_) {}
          return (decoders[name] = f);
        };
        const deob = src => {
          const alias = {};
          const take = (m, a, b) => { alias[a] = b; return m; };
          src.replace(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*(?=[,;])/g, take);
          src.replace(/,\s*([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*(?=[,;])/g, take);
          const fnFor = n => { let k = n; for (let i = 0; i < 5 && alias[k]; i++) k = alias[k]; return decoderOf(k); };
          return src.replace(/\b([A-Za-z_$][\w$]*)\(\s*(0x[0-9a-f]+|\d+)\s*(?:,\s*(['"])([^'"]*)\3\s*)?\)/gi, (m, n, num, q, key) => {
            const f = fnFor(n);
            if (!f) return m;
            try { const v = key != null ? f(Number(num), key) : f(Number(num)); return typeof v === "string" ? JSON.stringify(v) : m; } catch (_) { return m; }
          }).replace(/\[\s*"([A-Za-z_$][\w$]*)"\s*\]/g, ".$1");
        };
        const isNative = f => /\[native code\]/.test(Function.prototype.toString.call(f));
        const names = new Set(extra);
        for (const k of Object.getOwnPropertyNames(window)) {
          if (/^__pokelike|^webkit|^on[a-z]/.test(k) || (!opts.all && (UI.test(k) || !WANT.test(k)))) continue;
          let v; try { v = window[k]; } catch (_) { continue; }
          if (typeof v === "function" && !isNative(v)) names.add(k);
        }
        const out = [`// Pokelike battle code, dumped by Pokelike bot v${VERSION} on ${new Date().toISOString()}`,
          `// ${location.host}. Obfuscated text lookups resolved where possible. Read-only dump, for working out the game's maths.`];
        const consts = new Set(), done = [];
        // Also the _helpers the dumped code calls (_immuneTo decides when a move turns into Struggle), a few rounds deep.
        let queue = [...names].sort();
        const seen = new Set(queue);
        for (let round = 0; round < 4 && queue.length; round++) {
          const more = [];
          for (const n of queue) {
            const f = look(n);
            if (typeof f !== "function" || isNative(f)) continue;
            let src; try { src = deob(Function.prototype.toString.call(f)); } catch (_) { continue; }
            out.push(`\n// ===== ${n}\n${src}`);
            done.push(n);
            for (const c of src.match(/(?<![\w$])_?[A-Z][A-Z0-9_]{3,}\b/g) || []) consts.add(c);
            for (const h of src.match(/\b_[A-Za-z][\w$]*(?=\s*\()/g) || []) if (!seen.has(h)) { seen.add(h); more.push(h); }
          }
          queue = more.sort();
        }
        // Text patterns keep their source (JSON would write {}): a marker, put back as new RegExp(...) below.
        // Functions inside them (tables of text helpers) are written as code, not as a string of their source.
        let res = [];
        const cfun = (k, v) => (typeof v === "function" ? `@@RE${res.push(v) - 1}@@` : v instanceof RegExp ? `@@RE${res.push(v) - 1}@@` : v);
        const reBack = j => j.replace(/"@@RE(\d+)@@"/g, (m, i) => (typeof res[i] === "function" ? `(${deob(Function.prototype.toString.call(res[i]))})` : `new RegExp(${JSON.stringify(res[i].source)}, ${JSON.stringify(res[i].flags)})`));
        let nConst = 0;
        for (const c of [...consts].sort()) {
          const v = look(c);
          if (v == null || typeof v === "function" || v === JSON || v === Math) continue;
          // Sets and Maps keep their contents (JSON would write {}).
          const val = v instanceof Set ? [...v] : v instanceof Map ? [...v.entries()] : v;
          res = [];
          let json; try { json = JSON.stringify(val, cfun, 1); } catch (_) { continue; }
          if (json) json = reBack(json);
          if (!json || json.length > (opts.all ? 8000000 : 400000)) continue;
          out.push(`\n// ===== const ${c}\nconst ${c} = ${v instanceof Set ? `new Set(${json})` : v instanceof Map ? `new Map(${json})` : json};`);
          nConst++;
        }
        if (opts.all) {
          // The Pokedex the game loaded (data/pokedex.json): species, types, base stats.
          let dex = null;
          try { dex = window.__POKEDEX__ || look("_staticPokedex"); } catch (_) {}
          if (dex) { try { out.push(`\n// ===== pokedex\nwindow.__POKEDEX__ = ${JSON.stringify(dex)};`); } catch (_) {} }
        }
        const text = out.join("\n");
        const resolved = Object.values(decoders).filter(Boolean).length;
        try {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
          a.download = `pokelike-${opts.all ? "game" : "battle"}-code-${new Date().toISOString().slice(0, 10)}.js`;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        } catch (e) { console.warn("[Pokelike Bot] download failed, use the returned text", e); }
        console.log(`[Pokelike Bot] battle code: ${done.length} functions, ${nConst} constant tables, ${Math.round(text.length / 1024)} KB, text lookups ${resolved ? "resolved (" + resolved + " lookup function" + (resolved > 1 ? "s" : "") + ")" : "NOT resolved"}. Downloaded - send the file to Claude.`);
        return { functions: done.length, constants: nConst, kb: Math.round(text.length / 1024), decoders: resolved };
      },
      // Passive weights: hand-set (x carry fit) vs measured with the game's engine on the next boss, and what is used.
      // Next boss win chance on the game's engine with our team N levels higher (what route planning uses).
      // The build the bot is aiming for: passives, teammate slots, and what it adds (Power Bracer units).
      buildPlan() {
        const p = buildPlan();
        if (!p) { console.log("[Pokelike Bot] no build plan (not in the tower, the engine can't be used, or nothing beats the team now)"); return null; }
        console.log(`[Pokelike Bot] build plan: ${p.label} | slots ${JSON.stringify(p.slots)} | +${p.value.toFixed(2)} Bracers vs ${p.vs.join(" and ")} | open: ${JSON.stringify(planMissing(p))}`);
        return p;
      },
      // Foes in the region's bosses ahead that the carry's move barely hurts (0x means Struggle), and who covers them.
      coverage() {
        const carry = towerCarry(), walls = carryWalls();
        if (!carry || !walls.length) { console.log("[Pokelike Bot] coverage: the carry's move hits every boss foe ahead at x1 or better"); return []; }
        const mates = (state.team || []).filter(m => m && m !== carry);
        const rows = walls.map(x => {
          const best = mates.map(m => ({ m, c: counterOf(m, x.foe) })).sort((a, z) => z.c - a.c)[0];
          return { boss: x.boss, foe: `${x.foe.name} (${(x.foe.types || []).join("/")}) L${x.foe.level}`, carryHit: rawEff(moveTypeOf(carry, x.foe), x.foe.types), wall: +x.w.toFixed(2), cover: best && best.c > 0 ? `${best.m.name} ${best.c.toFixed(2)}` : "none" };
        });
        console.table(rows);
        return rows;
      },
      // Passives vs levels on the game's engine: what one more level of each passive is worth against the next
      // boss, in levels (at the level where the fight is closest to a coin flip).
      passiveVsLevels() {
        const curve = engineBossCurve(), gains = enginePassiveGains();
        if (!curve || !gains) { console.log("[Pokelike Bot] needs the tower and the game's engine"); return null; }
        const lg = p => { const q = Math.min(Math.max(p, 1e-3), 1 - 1e-3); return Math.log(q / (1 - q)); };
        const at = passiveGainCache.at;
        const perLv = (lg(curveAt(curve, at + 2)) - lg(curveAt(curve, Math.max(0, at - 2)))) / (at + 2 - Math.max(0, at - 2));
        const rows = Object.entries(gains).sort((a, b) => b[1] - a[1]).map(([t, z]) => ({ passive: t, logit: +z.toFixed(2), levels: perLv > 0.01 ? +(z / perLv).toFixed(1) : null }));
        console.log(`[Pokelike Bot] next boss at +${at} levels (closest to 50%); one level = ${perLv.toFixed(2)} logit; a catch node now = ${(engineCatchNodeZ(0) || 0).toFixed(2)} logit`);
        console.table(rows);
        return rows;
      },
      bossCurve() {
        const pts = engineBossCurve();
        if (!pts) { console.log("[Pokelike Bot] no engine curve (not in the tower, or the engine can't be used)"); return null; }
        console.table(pts.map(([lv, p]) => ({ levels: "+" + lv, win: Math.round(100 * p) + "%" })));
        return pts;
      },
      passiveWeights() {
        const rows = Object.keys(TRAIT_W).map(t => {
          const hand = (TRAIT_W[t] ?? 1) * traitFit(t);
          let m = null; try { m = passiveMeasured(t); } catch (_) {}
          return { passive: t, hand: +hand.toFixed(2), measured: m == null ? "-" : +m.toFixed(2), learned: +towerLearned("traits", t).toFixed(2), used: +traitW(t).toFixed(2) };
        }).sort((a, b) => b.used - a.used);
        console.log(`[Pokelike Bot] passive weights${relicMeasureCtx ? " (measured vs " + (relicMeasureCtx.boss || "the next boss") + (relicMeasureCtx.stress ? ` at ${relicMeasureCtx.stress > 0 ? "+" : ""}${relicMeasureCtx.stress} levels` : "") + ")" : " (no engine measurement: hand weights)"}`);
        console.table(rows);
        return rows;
      },
      towerSnapshot() {
        if (typeof state !== "object" || !state || !isTower()) return null;
        const t = towerTag();
        return { ...t, cleared: Number(state.endlessMapsCleared) || 0, seed: state.runSeed,
          team: (state.team || []).filter(Boolean).map(m => `${m.name} L${m.level}${m.isShiny ? "*" : ""}${m.heldItem ? " @" + (m.heldItem.name || m.heldItem.id) : ""}`) };
      },
      // Relics in the game's pool that have no hand-set score here (they get a rough guess by category).
      // Copies "id | name | types | description" lines to the clipboard.
      relicGaps() {
        const pool = typeof PASSIVE_ITEM_POOL !== "undefined" ? PASSIVE_ITEM_POOL : [];
        const need = typeof PASSIVE_REQUIRED_TYPE !== "undefined" ? PASSIVE_REQUIRED_TYPE : {};
        const syn = typeof PASSIVE_SYNERGY_TYPES !== "undefined" ? PASSIVE_SYNERGY_TYPES : {};
        const lines = pool.filter(r => r && r.id && !r.retired && !RELIC_TABLE[r.id])
          .map(r => `${r.id} | ${r.name} | ${need[r.id] ? "needs " + need[r.id] : (syn[r.id] || []).join("/") || "-"} | ${String(r.desc || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim()}`);
        const text = lines.join("\n");
        try { if (typeof copy === "function") copy(text); else navigator.clipboard.writeText(text); } catch (_) {}
        console.log(`[Pokelike Bot] ${lines.length} of ${pool.length} relics have no hand-set score (copied):\n${text}`);
        return lines.length;
      },
      decisions() { try { return JSON.parse(localStorage.getItem(DECISIONS_KEY) || "[]"); } catch (_) { return []; } },
      brain() { return window.__pokelikeBrain?.summary(); },
      resetBrain() { window.__pokelikeBrain?.reset(); },
      plan() { try { const p = gymPlan(); const bf = bossNode() && nodeFoes(bossNode(), window.__pokelikeBrain); return { gym: p.gym && p.gym.type, sim: simulateGym(bf, false), simHealed: simulateGym(bf, true), team: (state.team || []).map((m, i) => ({ name: m.name, ...p.rows[i] })) }; } catch (e) { return String(e); } },
      status() { return { running, screen: screenId(), note, badges: state?.badges, target: targetBadges() }; }
    };
  }

  window.__pokelikeBot?.stop?.("reloaded");
  window.__pokelikeBot = createBot();
  window.__pokelikeBot.start();
})();
