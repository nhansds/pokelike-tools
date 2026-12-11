// Loads bot_brain.js and bot_play.js into a headless page with a small fake game: a type chart, a Pokedex,
// trainer pools, gyms and Silver. The bot's internal functions are exposed as window.__t so scenarios can
// call the route planner, the fight simulation and the Elite Four ordering directly.
// Needs Playwright (npm i playwright, then npx playwright install chromium).
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const REPO = path.join(__dirname, "..");
const EXPOSE = ["isCarryAt", "enginePassiveGains", "engineCatchNodeZ", "carryWalls", "coverScore", "coverCatchBonus", "coverKeepBonus", "counterOf", "rawEff", "moveTypeOf", "keepValue", "buildPlan", "planTeam", "planMissing", "buildCatchBonus", "buildKeepBonus", "standIn", "isRunLongRelic", "relicValueBase", "TRAIT_W", "traitFit", "finalBst", "carryScore", "catchTotal", "typeMult", "CATCH_PB_POINTS", "relicMeasureContext", "catchCandidate", "catchMeasured", "catchPickValue", "catchMeasureContext", "collectStage", "dexBonus", "shinyBonus", "nextGym", "engineBossCurve", "curveAt", "shiftLevel", "passiveMeasured", "traitW", "relicPickValue", "relicMeasured", "gameSim", "bossTraitTiers", "levelNeedFactor", "traitMods", "foeTraitTiers", "itemRowsFor", "itemSynergies", "keepValue", "dexIsNew", "catchTotal", "map0Eval", "maybeRerollMap0", "nodeFoes", "simulateGym", "foesFight", "bestOrder", "planRoute", "decisionContext", "pickNodeLearned",
  "gauntletOrder", "simOnce", "fightCap", "eliteList", "nextGym", "towerBosses", "gymList", "gymStart", "relicValue", "relicOfCard", "towerTraitBonus", "towerCarry", "cardTraitInfo", "createBot", "towerLearnTrack", "towerLearnRecord", "towerLearned", "cardIsShiny", "catchCards", "towerCatchNodeValue"];

function fakeGame() {
  const C = { Normal:{Rock:.5,Ghost:0,Steel:.5}, Fire:{Fire:.5,Water:.5,Grass:2,Ice:2,Bug:2,Rock:.5,Dragon:.5,Steel:2}, Water:{Fire:2,Water:.5,Grass:.5,Ground:2,Rock:2,Dragon:.5}, Electric:{Water:2,Electric:.5,Grass:.5,Ground:0,Flying:2,Dragon:.5}, Grass:{Fire:.5,Water:2,Grass:.5,Poison:.5,Ground:2,Flying:.5,Bug:.5,Rock:2,Dragon:.5,Steel:.5}, Ice:{Fire:.5,Water:.5,Grass:2,Ice:.5,Ground:2,Flying:2,Dragon:2,Steel:.5}, Fighting:{Normal:2,Ice:2,Poison:.5,Flying:.5,Psychic:.5,Bug:.5,Rock:2,Ghost:0,Dark:2,Steel:2,Fairy:.5}, Poison:{Grass:2,Poison:.5,Ground:.5,Rock:.5,Ghost:.5,Steel:0,Fairy:2}, Ground:{Fire:2,Electric:2,Grass:.5,Poison:2,Flying:0,Bug:.5,Rock:2,Steel:2}, Flying:{Electric:.5,Grass:2,Fighting:2,Bug:2,Rock:.5,Steel:.5}, Psychic:{Fighting:2,Poison:2,Psychic:.5,Dark:0,Steel:.5}, Bug:{Fire:.5,Grass:2,Fighting:.5,Poison:.5,Flying:.5,Psychic:2,Ghost:.5,Dark:2,Steel:.5,Fairy:.5}, Rock:{Fire:2,Ice:2,Fighting:.5,Ground:.5,Flying:2,Bug:2,Steel:.5}, Ghost:{Normal:0,Psychic:2,Ghost:2,Dark:.5}, Dragon:{Dragon:2,Steel:.5,Fairy:0}, Dark:{Fighting:.5,Psychic:2,Ghost:2,Dark:.5,Fairy:.5}, Steel:{Fire:.5,Water:.5,Electric:.5,Ice:2,Rock:2,Steel:.5,Fairy:2}, Fairy:{Fire:.5,Fighting:2,Poison:.5,Dragon:2,Dark:2,Steel:.5} };
  window.TYPE_CHART = C;
  const bs = (hp, atk, def, speed, special, spdef) => ({ hp, atk, def, speed, special, spdef });
  const dex = {
    1:["Bulbasaur",["Grass","Poison"],bs(45,49,49,45,65,65)], 2:["Ivysaur",["Grass","Poison"],bs(60,62,63,60,80,80)], 3:["Venusaur",["Grass","Poison"],bs(80,82,83,80,100,100)],
    4:["Charmander",["Fire"],bs(39,52,43,65,60,50)], 5:["Charmeleon",["Fire"],bs(58,64,58,80,80,65)], 6:["Charizard",["Fire","Flying"],bs(78,84,78,100,109,85)],
    7:["Squirtle",["Water"],bs(44,48,65,43,50,64)], 8:["Wartortle",["Water"],bs(59,63,80,58,65,80)], 9:["Blastoise",["Water"],bs(79,83,100,78,85,105)],
    16:["Pidgey",["Normal","Flying"],bs(40,45,40,56,35,35)], 17:["Pidgeotto",["Normal","Flying"],bs(63,60,55,71,50,50)],
    25:["Pikachu",["Electric"],bs(35,55,40,90,50,50)], 26:["Raichu",["Electric"],bs(60,90,55,110,90,80)],
    38:["Ninetales",["Fire"],bs(73,76,75,100,81,100)], 59:["Arcanine",["Fire"],bs(90,110,80,95,100,80)], 77:["Ponyta",["Fire"],bs(50,85,55,90,65,65)],
    12:["Butterfree",["Bug","Flying"],bs(60,45,50,70,90,80)], 15:["Beedrill",["Bug","Poison"],bs(65,90,40,75,45,80)], 123:["Scyther",["Bug","Flying"],bs(70,110,80,105,55,80)],
    81:["Magnemite",["Electric","Steel"],bs(25,35,70,45,95,55)], 88:["Grimer",["Poison"],bs(80,80,50,25,40,50)], 100:["Voltorb",["Electric"],bs(40,30,50,100,55,55)],
    92:["Gastly",["Ghost","Poison"],bs(30,35,30,80,100,35)], 94:["Gengar",["Ghost","Poison"],bs(60,65,60,110,130,75)],
    120:["Staryu",["Water"],bs(30,45,55,85,70,55)], 121:["Starmie",["Water","Psychic"],bs(60,75,85,115,100,85)],
    74:["Geodude",["Rock","Ground"],bs(40,80,100,20,30,30)], 95:["Onix",["Rock","Ground"],bs(35,45,160,70,30,45)],
    65:["Alakazam",["Psychic"],bs(55,50,45,120,135,95)], 135:["Jolteon",["Electric"],bs(65,65,60,130,110,95)], 76:["Golem",["Rock","Ground"],bs(80,120,130,45,55,65)],
    87:["Dewgong",["Water","Ice"],bs(90,70,80,70,70,95)], 131:["Lapras",["Water","Ice"],bs(130,85,80,60,85,95)], 68:["Machamp",["Fighting"],bs(90,130,80,55,65,85)],
    150:["Mewtwo",["Psychic"],bs(106,110,90,130,154,90)], 142:["Aerodactyl",["Rock","Flying"],bs(80,105,65,130,60,75)], 99:["Kingler",["Water"],bs(55,130,115,75,50,50)],
  };
  const D = {};
  for (const [id, [name, types, baseStats]] of Object.entries(dex)) D[id] = { name, types, baseStats };
  window.__POKEDEX__ = D; window.getStaticPokedexEntry = id => D[id];
  window.TRAINER_BATTLE_CONFIG = { fireSpitter: { pool: [6, 38, 59, 77] }, bugCatcher: { pool: [12, 15, 123] }, Scientist: { pool: [81, 88, 100] }, aceTrainer: {} };
  window.trainerSpecialtyTypes = k => ({ fireSpitter: new Set(["fire"]), bugCatcher: new Set(["bug"]), Scientist: new Set(["electric", "poison"]) })[k] || null;
  window.trainerFightLevel = n => n.lvl; window.getLevelForNode = n => n.lvl;
  const MV = { Grass:["Magical Leaf","Energy Ball","Solar Beam"], Electric:["Spark","Thunderbolt","Thunder"], Ground:["Bulldoze","Earthquake","Precipice Blades"], Water:["Aqua Jet","Waterfall","Wave Crash"], Fire:["Ember","Flamethrower","Fire Blast"], Bug:["Bug Bite","X-Scissor","Megahorn"], Poison:["Poison Sting","Poison Jab","Gunk Shot"], Ghost:["Lick","Shadow Ball","Astral Barrage"], Flying:["Peck","Aerial Ace","Sky Attack"], Psychic:["Psybeam","Psychic","Psystrike"], Rock:["Rock Throw","Rock Slide","Stone Edge"], Normal:["Tackle","Body Slam","Hyper Beam"], Ice:["Ice Shard","Ice Beam","Blizzard"], Fighting:["Karate Chop","Cross Chop","Close Combat"] };
  const PW = [50, 85, 115];
  window.getBestMove = (types, b, id, tier) => { const t = types[0]; return { name: (MV[t] || ["x", "y", "z"])[Math.min(2, tier)], type: t, power: PW[Math.min(2, tier)], isSpecial: (b.special || 0) > (b.atk || 0) }; };
  window.getMoveForPokemon = m => window.getBestMove(m.types, m.baseStats, m.speciesId, m.moveTier || 0);
  window.getMoveTierForMap = m => (m <= 1 ? 0 : m <= 4 ? 1 : 2);
  window.state = { team: [], currentMap: 0, badges: 0, map: { nodes: {}, edges: [] } };
  window.getAccessibleNodes = () => [];
  window.swapPartyLeadWith = i => { [state.team[0], state.team[i]] = [state.team[i], state.team[0]]; };
  // Helpers for scenarios (run in the page).
  window.mon = (id, level, hpFrac = 1, tier = 0) => {
    const d = D[id]; const max = Math.floor(2 * d.baseStats.hp * level / 100) + level + 10;
    return { name: d.name, speciesId: id, level, maxHp: max, currentHp: Math.round(max * hpFrac), types: d.types, baseStats: d.baseStats, moveTier: tier };
  };
  window.foe = (id, level) => ({ speciesId: id, name: D[id].name, types: D[id].types, baseStats: D[id].baseStats, level });
  // Build a map from a list of paths, each a list of node specs like "trainer:fireSpitter@12" or "silver".
  // All paths start from the accessible nodes and end at one gym ("boss").
  window.buildMap = (paths, bossLvl = 20) => {
    const nodes = { z: { id: "z", type: "boss", lvl: bossLvl } }, edges = [], starts = [];
    paths.forEach((p, pi) => {
      let prev = null;
      p.forEach((spec, k) => {
        const [tl, lvl] = spec.split("@"); const [type, cls] = tl.split(":");
        const id = `p${pi}_${k}`;
        nodes[id] = { id, type, lvl: lvl ? +lvl : 12, ...(cls ? { trainerKey: cls, spriteKey: cls, trainerSprite: cls } : {}) };
        if (prev) edges.push({ from: prev, to: id }); else starts.push(nodes[id]);
        prev = id;
      });
      edges.push({ from: prev, to: "z" });
    });
    state.map = { nodes, edges };
    window.getAccessibleNodes = () => starts;
    return { nodes, starts };
  };
  // Pick the next node like the bot does; returns the start node's path index and the bot's log lines.
  window.pick = () => {
    const logs = [], orig = console.log;
    console.log = (...x) => logs.push(x.join(" "));
    let n;
    try { n = window.__t.pickNodeLearned(window.__pokelikeBrain); } finally { console.log = orig; }
    return { path: n ? +String(n.id).replace(/^p(\d+)_.*/, "$1") : null, type: n && n.type, log: logs.filter(l => /route/.test(l)).join("\n") };
  };
}

async function openGame(opts = {}) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  // A real origin (not about:blank) so localStorage works; nothing leaves the machine.
  await page.route("http://bot.test/**", r => r.fulfill({ contentType: "text/html", body: "<div id='map-screen' class='screen active'></div>" }));
  await page.goto("http://bot.test/");
  await page.evaluate(fakeGame);
  // The game's real battle engine over the fakes (tests/real-engine.js), for tests that ask for it.
  if (opts.realEngine) await page.addScriptTag({ content: require("./real-engine").engineScript(opts.realEngine) });
  await page.addScriptTag({ path: path.join(REPO, "bot_brain.js") });
  const src = fs.readFileSync(path.join(REPO, "bot_play.js"), "utf8")
    .replace(/window\.__pokelikeBot\.start\(\);\s*\}\)\(\);\s*$/, `window.__t = { ${EXPOSE.join(", ")} }; })();`);
  if (!src.includes("window.__t =")) throw new Error("could not expose the bot's internals: the end of bot_play.js changed");
  await page.addScriptTag({ content: src });
  return { browser, page, errors };
}

// Tiny test runner: test(name, async page => ...) with check(cond, msg).
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
async function run(opts = {}) {
  const { browser, page, errors } = await openGame(opts);
  let fail = 0;
  for (const t of tests.filter(t => !process.env.ONLY || t.name.includes(process.env.ONLY))) {
    // Fresh state per test: clear what the bot remembers between calls.
    await page.evaluate(() => { localStorage.clear(); window.SILVER_ENCOUNTERS = undefined; window.GYM_LEADERS = undefined; window.ELITE_4 = undefined; });
    const notes = [];
    const check = (cond, msg) => { notes.push(`${cond ? "  ok  " : "  FAIL"} ${msg}`); if (!cond) fail++; };
    try { await t.fn(page, check); } catch (e) { notes.push(`  FAIL threw: ${e.message}`); fail++; }
    console.log(`${t.name}\n${notes.join("\n")}`);
  }
  if (errors.length) { console.log(`page errors:\n  ${errors.join("\n  ")}`); fail += errors.length; }
  await browser.close();
  console.log(fail ? `\n${fail} check(s) failed` : "\nall checks passed");
  process.exitCode = fail ? 1 : 0;
}

module.exports = { test, run, openGame };
