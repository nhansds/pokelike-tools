// Offline Battle Tower simulator: the game's own code (tests/.engine/pokelike-game-code-*.js, made with
// __pokelikeBot.dumpGameCode()) runs in a headless page on a bare skeleton of its screens, with the Pokedex served
// locally, and the bot (bot_brain.js + bot_play.js) plays it through the page exactly as it does in the browser.
//   node tests/sim/tower-sim.js [runs=1] [stage=4] [starterId=642]
// Prints each run's progress (bosses beaten, where it ended) and a summary.
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");
const { enginePath, engineScript } = require("../real-engine");

const REPO = path.join(__dirname, "..", "..");

// Page skeleton: one .screen per screen the game shows, the other ids the game looks up placed in the screen their
// name starts with (catch-choices in catch-screen), the rest at the top level.
function skeleton(src) {
  const ids = new Set([...src.matchAll(/getElementById['"]?\]?\(\s*['"]([A-Za-z0-9_-]+)['"]\s*\)/g)].map(m => m[1]));
  const screens = new Set([...src.matchAll(/showScreen\(\s*['"]([a-z0-9-]+)['"]\s*[,)]/g)].map(m => m[1]));
  for (const id of ids) if (/-screen$/.test(id)) screens.add(id);
  const inside = {};
  const top = [];
  for (const id of ids) {
    if (screens.has(id)) continue;
    const s = [...screens].find(x => id.startsWith(x.replace(/-(screen|select)$/, "") + "-"));
    if (s) (inside[s] = inside[s] || []).push(id); else top.push(id);
  }
  // The game's fixed buttons (static HTML in the real page, wired by the code): in their screen, with their label.
  const BTN = {
    "btn-continue-battle": ["battle-screen", "Continue"], "btn-auto-battle": ["battle-screen", "Auto"],
    "btn-cancel-swap": ["swap-screen", "Cancel"], "btn-elite-prep-continue": ["elite-prep-screen", "Fight!"],
    "btn-next-map": ["badge-screen", "Next Map"], "btn-play-again": ["gameover-screen", "Play Again"],
    "btn-retry": ["gameover-screen", "Retry"], "btn-gameover-menu": ["gameover-screen", "Main Menu"],
    "btn-skip-catch": ["catch-screen", "Skip"], "btn-skip-item": ["item-screen", "Skip"], "btn-skip-shiny": ["shiny-screen", "Skip"],
    "btn-skip-trade": ["trade-screen", "Skip"], "btn-trade-continue": ["trade-screen", "Continue"],
    "btn-stage-again": ["endless-stage-complete", "Play Again"], "btn-stage-continue": ["endless-stage-complete", "Continue"],
    "btn-stage-home": ["endless-stage-complete", "Home"], "btn-win-tower": ["win-screen", "Continue"], "btn-gift-back": ["gift-screen", "Back"],
  };
  // Overlays that hold other elements of the page (hiding the overlay hides them).
  const NEST = { "eevee-choice-overlay": ["evo-choice-title", "eevee-choices"], "evo-overlay": ["evo-msg", "evo-sprite"] };
  const nested = new Set(Object.values(NEST).flat());
  top.splice(0, top.length, ...top.filter(x => !nested.has(x)).map(x => (NEST[x] ? `<div id="${x}">${NEST[x].map(c => `<div id="${c}"></div>`).join("")}</div>` : x)));
  for (const k of Object.keys(inside)) inside[k] = inside[k].filter(x => !nested.has(x)).map(x => (NEST[x] ? `<div id="${x}">${NEST[x].map(c => `<div id="${c}"></div>`).join("")}</div>` : x));
  for (const k of Object.keys(inside)) inside[k] = inside[k].filter(x => !BTN[x]);
  top.splice(0, top.length, ...top.filter(x => !BTN[x]));
  for (const [id, [scr, label]] of Object.entries(BTN)) { screens.add(scr); (inside[scr] = inside[scr] || []).push(`<button id="${id}" class="btn-primary">${label}</button>`); }
  const div = id => (id.startsWith("<") ? id : `<div id="${id}"></div>`);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    .screen{display:none} .screen.active{display:block} body{width:1200px}
  </style></head><body>
  ${[...screens].map(s => `<div id="${s}" class="screen">${(inside[s] || []).map(div).join("")}</div>`).join("\n")}
  ${top.map(div).join("")}
  </body></html>`;
}

// Every identifier the game's code names that the page does not have yet: declared empty, as the game's own
// top-level let/const variables (not in the dump) would be before use.
function identifiers(src) {
  const out = new Set();
  for (const m of src.matchAll(/(?<![.\w$'"])([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  return [...out];
}

async function openSim(opts = {}) {
  const file = opts.file || enginePath("game");
  if (!file || !/-game-code/.test(file)) throw new Error("no game code dump in tests/.engine (make one with __pokelikeBot.dumpGameCode())");
  const src = fs.readFileSync(file, "utf8");
  const dexStart = src.indexOf("window.__POKEDEX__ = ");
  const dexJson = dexStart >= 0 ? src.slice(dexStart + "window.__POKEDEX__ = ".length, src.indexOf("\n", dexStart)).replace(/;\s*$/, "") : "{}";
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [], logs = [];
  page.on("pageerror", e => errors.push(String(e.stack || e.message).split("\n").slice(0, 4).join(" / ")));
  page.on("console", m => { const t = m.text(); if (opts.verbose || /\[sim\]/.test(t)) console.log(t.slice(0, 400)); logs.push(t); });
  const html = skeleton(src);
  await page.route("http://sim.test/**", r => {
    const u = r.request().url();
    if (u === "http://sim.test/" ) return r.fulfill({ contentType: "text/html", body: html });
    if (/data\/pokedex\.json$/.test(u)) return r.fulfill({ contentType: "application/json", body: dexJson });
    return r.fulfill({ status: 404, body: "" });
  });
  await page.route(/^https?:\/\/(?!sim\.test)/, r => r.abort());
  if (opts.clock) await page.clock.install({ time: new Date("2026-12-11T12:00:00Z") });
  await page.goto("http://sim.test/");
  await page.addScriptTag({ content: engineScript(file) });
  // Names the code calls that are not in the dump (closures, UI helpers the dumper could not reach): empty
  // functions that note each call (window.__simStubCalls), so a missing piece shows instead of crashing the run.
  const called = new Set([...src.matchAll(/(?<![.\w$'"])([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]));
  // Missing variables the code uses as a Set or a Map (the game's own `let _ckConfirmed = new Set()`): start empty.
  const asSet = new Set([...src.matchAll(/(?<![.\w$'"])(_[A-Za-z][\w$]*)(?:\.|\[['"])(?:has|add)\b/g)].map(m => m[1]));
  const asArr = new Set([...src.matchAll(/(?<![.\w$'"])(_[A-Za-z][\w$]*)(?:\.|\[['"])(?:push|shift|splice)\b/g)].map(m => m[1]));
  const asMap = new Set([...src.matchAll(/(?<![.\w$'"])(_[A-Za-z][\w$]*)(?:\.|\[['"])(?:get|set)\b/g)].map(m => m[1]));
  await page.evaluate(([names, called, asSet, asMap, asArr]) => {
    window.__simStubCalls = {};
    const kw = new Set(["if", "for", "while", "switch", "catch", "function", "return", "typeof", "await", "new", "super", "import"]);
    for (const n of names) {
      try {
        if (n in window) continue;
        if (asArr.includes(n)) window[n] = [];
        else if (asMap.includes(n)) window[n] = new Map();
        else if (asSet.includes(n)) window[n] = new Set();
        else if (called.includes(n) && !kw.has(n)) window[n] = (...a) => { window.__simStubCalls[n] = (window.__simStubCalls[n] || 0) + 1; return undefined; };
        else window[n] = undefined;
      } catch (_) {}
    }
  }, [identifiers(src), [...called], [...asSet], [...asMap], [...asArr]]);
  // Sets and Maps the dump wrote as {} (empty ones, or older dumps): rebuilt from how the code uses them.
  const empties = [...src.matchAll(/^const ([A-Za-z_$][\w$]*) = \{\};?$/gm)].map(m => m[1]);
  const kinds = {};
  for (const n of empties) {
    const use = re => new RegExp(`\\b${n.replace(/\$/g, "\\$")}(?:\\.|\\[['"])(${re})\\b`).test(src);
    if (use("get|set|entries|values|keys|size")) kinds[n] = "Map"; else if (use("has|add|delete")) kinds[n] = "Set";
  }
  await page.evaluate(kinds => { for (const [n, k] of Object.entries(kinds)) { const v = window[n]; if (v && !(v instanceof Map || v instanceof Set) && !Object.keys(v).length) window[n] = k === "Map" ? new Map() : new Set(); } }, kinds);
  await page.evaluate(seed => {
    // The game's own top-level state, as it starts.
    window.runGeneration = 0; window._nodeClickBusy = false; window.state = {}; window.endlessState = {};
    window._staticPokedex = window.__POKEDEX__;
    window._itemTooltip = { hide() {}, show() {} };
    window._mapTooltip = { hide() {}, show() {} };
    window._traitTooltip = { hide() {}, show() {} };
    window.soulLink = {}; window._pcState = {}; window._battleTeams = null; window.battleSpeedMultiplier = 1;
    window._hoverEnabled = false; window._lang = "en"; window._langReady = true; window._pokeUidCounter = 1;
    window.AudioManager = { init() {}, applySettings() {}, play() {} };
    window.showToast = () => {};
    // No achievements, toasts or unlock pop-ups in the sim (they only draw and save).
    window.achievementsSuppressed = () => true;
    window.showAchievementToast = () => {};
    window._EN_GENERIC_TRAINER_KEYS = window._EN_GENERIC_TRAINER_KEYS || {};
    window._ITEM_SPRITE_BASE = window._ITEM_SPRITE_BASE || "img/items/";
    window._ITEM_SPRITE_REMOTE = window._ITEM_SPRITE_REMOTE || "https://items.invalid/";
    // The fight screen. Dumps before 0.5.45 hold the bot's wrapper in its place, not the game's: a stand-in that
    // does what the screen does without drawing it. runBattle plays the fight on copies of the team, HP and held
    // items come back, the survivors gain levels (applyLevelGain, +2) and evolve (checkAndEvolveTeam), then the
    // node's onWin/onLose runs, or (tower trainer fights) the awaited result is the win.
    if (typeof window.runBattleScreen !== "function" || window.__simStubCalls && /__simStubCalls/.test(String(window.runBattleScreen))) {
      window.__simStandInBattle = true;
      window.runBattleScreen = async function (enemies, isBoss, onWin, onLose, sprite, _x, _gain, _endless, cfgIn) {
        showScreen("battle-screen");
        const passives = state.passives || [];
        let cfg = cfgIn;
        // Fights that bring no config (wild, trainers): both sides' type passives as the game works them out for
        // its other map fights (doSubMapBoss): ours from the team now against these foes, theirs from their team.
        if (!cfg && typeof buildTraitsConfig === "function" && typeof computeTraitTiers === "function") {
          const ours = state.isEndlessMode ? computeTraitTiers(state.team, 0, passives, enemies) : {};
          const theirs = state.isEndlessMode ? computeTraitTiers(enemies, 0, []) : {};
          cfg = buildTraitsConfig(ours, theirs, [...passives, ...(state.runBuffs || [])]);
        }
        const mine = state.team.map(m => { const c = structuredClone({ ...m, _runOrigin: undefined }); c._runOrigin = m; return c; });
        const res = runBattle(mine, enemies, state.items || [], [], null, cfg, passives);
        (res.pTeam || []).forEach((c, i) => { const m = c && (c._runOrigin || state.team[i]); if (!m) return; m.currentHp = Math.max(0, c.currentHp); if ("heldItem" in c) m.heldItem = c.heldItem; });
        window.__simLastBattle = { won: !!res.playerWon, boss: !!isBoss, foes: enemies.map(e => `${e.name} L${e.level}`) };
        await new Promise(r => setTimeout(r, 300));
        if (res.playerWon) {
          applyLevelGain(state.team, enemies, null, 0, false, null, Infinity, passives);
          try { await checkAndEvolveTeam(); } catch (e) { console.log("[sim] evolve failed: " + e.message); }
        }
        if (res.playerWon ? onWin : onLose) { (res.playerWon ? onWin : onLose)(); return undefined; }
        return !!res.playerWon;
      };
    }
    // Dumps before 0.5.46 wrote text patterns as {}: the keyword colouring rules (text only) are left out.
    if (Array.isArray(window.KEYWORD_TYPE_RULES) && KEYWORD_TYPE_RULES.some(r => !(r[0] instanceof RegExp))) window.KEYWORD_TYPE_RULES = [];
    localStorage.setItem("poke_trainer", "boy");
    // Anti-cheat seeding and tab claims (not in the dump): seeded and always granted.
    let n = seed >>> 0;
    window.pkFreshSeed = async () => { n = (Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) + 0x1234567) >>> 0; return n; };
    window.pkReseed = async () => {};
    // The run-verification helpers as they behave when no verification is active (closures, not in the dump).
    window.pkDecide = async (name, v) => v;
    window.pkEvent = () => {};
    window.pkExternal = async () => null;
    window.pkRandom = () => Math.random();
    window.pkSeedSync = () => (Math.random() * 4294967296) >>> 0;
    window.pkUid = p => `${p}-${(Math.random() * 4294967296 >>> 0).toString(36)}`;
    window.pkGhostClick = () => false; window.pkIsLocalTap = () => false; window.pkDropPendingDecisions = () => {};
    // Math.random seeded too, so a run is the same each time for the same seed.
    let m = (seed * 2654435761) >>> 0;
    Math.random = () => { m = (m + 0x6D2B79F5) >>> 0; let t = m; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    window.claimRunForThisTab = () => true;
  }, opts.seed || 1);
  return { browser, page, errors, logs };
}

// Loads the bot into the sim page (as the extension would) and starts it.
async function loadBot(page, opts = {}) {
  await page.evaluate(o => {
    localStorage.setItem("pokelikeBotMode", "tower");
    if (o.starter) localStorage.setItem("pokelikeBotTowerStarter", o.starter);
    for (const [k, v] of Object.entries(o.ls || {})) localStorage.setItem(k, v);
  }, opts);
  // Tower starters come from the player's Hall of Fame: one entry holding the starter (as the game's dev helper does).
  if (opts.starter) {
    const ok = await page.evaluate(async name => {
      const id = Object.entries(window.__POKEDEX__).find(([, d]) => (d.name || "").toLowerCase() === name.toLowerCase())?.[0];
      if (!id) return false;
      const d = await fetchPokemonById(Number(id));
      const m = createInstance(d, 50, false, 2);
      // Legendaries are offered only once hatched from an egg (the PC adds them from egg entries).
      localStorage.setItem("poke_hall_of_fame", JSON.stringify([{ savedAt: Date.now(), date: new Date().toISOString(), runNumber: 1, endless: false, source: "egg", team: [m] }]));
      return true;
    }, opts.starter);
    if (!ok) throw new Error(`starter ${opts.starter} is not in the Pokedex`);
  }
  await page.addScriptTag({ path: path.join(REPO, "bot_brain.js") });
  await page.addScriptTag({ path: path.join(REPO, "bot_play.js") });
}

const status = () => {
  const s = window.state || {}, e = window.endlessState || {};
  return { screen: window._currentScreenId, region: e.regionNumber, map: e.mapIndexInRegion, bosses: e.bigBossesCleared,
    node: s.currentNode?.type || s.currentNode?.id, team: (s.team || []).map(m => `${m.name} L${m.level} ${m.currentHp}/${m.maxHp}`).join(", "),
    passives: (s.towerPassives && s.passives) ? Object.keys(s.passives).length : undefined };
};

// Plays one tower run: the game starts a stage-`stage` run, the bot plays it. Returns where it ended.
async function playRun(page, { stage = 4, maxSteps = 20000, stepMs = Number(process.env.STEP_MS) || 250, log = console.log } = {}) {
  await page.evaluate(stage => { window.__simErr = null; startEndlessRun(stage).catch(e => { window.__simErr = String(e && e.stack || e); }); }, stage);
  let last = "", same = 0, lastTeam = "";
  for (let k = 0; k < maxSteps; k++) {
    await page.clock.runFor(stepMs);
    const st = await page.evaluate(status);
    const err = await page.evaluate(() => window.__simErr);
    if (st.team) lastTeam = st.team;
    if (err) return { ...st, lastTeam, end: "error", err };
    const key = `${st.screen}|${st.region}|${st.map}|${st.node}|${st.team}`;
    if (key !== last) { log(`  ${JSON.stringify(st)}`); last = key; same = 0; } else if (++same * stepMs > 100000) return { ...st, lastTeam, end: "stuck" };
    if (st.screen === "gameover-screen") return { ...st, lastTeam, end: "lost" };
    if (st.screen === "endless-stage-complete" || st.screen === "win-screen") return { ...st, lastTeam, end: "won" };
  }
  return { ...(await page.evaluate(status)), end: "steps" };
}

async function main() {
  const runs = Number(process.argv[2]) || 1, stage = Number(process.argv[3]) || 4, starter = process.argv[4] || "Thundurus";
  const { browser, page, errors } = await openSim({ verbose: process.env.VERBOSE === "1", seed: Number(process.env.SEED) || 1, clock: true });
  await loadBot(page, { starter });
  const out = [];
  for (let r = 0; r < runs; r++) {
    const t0 = Date.now();
    const res = await playRun(page, { stage, log: process.env.VERBOSE === "1" ? console.log : () => {} });
    res.beaten = res.end === "won" ? 9 : Math.min(9, ((res.region || 1) - 1) * 3 + (res.map || 0));
    console.log(`run ${r + 1}: ${res.end} after ${res.beaten} bosses (region ${res.region} map ${res.map}) in ${((Date.now() - t0) / 1000).toFixed(0)}s | ${res.lastTeam || res.team}${res.err ? "\n  " + res.err : ""}`);
    out.push(res);
    if (res.end === "error" || res.end === "stuck") break;
  }
  console.log("stubs called: " + JSON.stringify(await page.evaluate(() => window.__simStubCalls)));
  const done = out.filter(r => r.end === "won" || r.end === "lost");
  if (done.length) console.log(`${done.length} runs: average ${(done.reduce((a, r) => a + r.beaten, 0) / done.length).toFixed(2)} bosses beaten`);
  if (errors.length) console.log("page errors:\n  " + [...new Set(errors)].slice(0, 20).join("\n  "));
  await browser.close();
}

if (require.main === module) main();
module.exports = { openSim, skeleton, loadBot, playRun };
