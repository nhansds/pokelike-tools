// The bot's engine-based decisions, checked on the game's REAL battle engine (tests/real-engine.js).
// Needs the game's battle code dump in tests/.engine/ (or POKELIKE_ENGINE=path); skipped without it.
// Run: node tests/engine.test.js
const { test, run } = require("./harness");
const { enginePath } = require("./real-engine");

const file = enginePath();
if (!file) {
  console.log("skipped: no battle code dump (put it in tests/.engine/ or set POKELIKE_ENGINE)");
  process.exit(0);
}

// Sinnoh species from the logs (real base stats), and a stage 4 tower region: Koga L7-10, Aaron L22-27.
const setup = (page, extra = {}) => page.evaluate(extra => {
  const bs = (hp, atk, def, speed, special, spdef) => ({ hp, atk, def, speed, special, spdef });
  const add = (id, name, types, b) => { window.__POKEDEX__[id] = { id, name, types, baseStats: b }; };
  add(642, "Thundurus", ["Electric", "Flying"], bs(79, 115, 70, 111, 125, 80));
  add(406, "Budew", ["Grass", "Poison"], bs(40, 30, 35, 55, 50, 70));
  add(451, "Skorupi", ["Poison", "Bug"], bs(40, 50, 90, 65, 30, 55));
  add(434, "Stunky", ["Poison", "Dark"], bs(63, 63, 47, 74, 41, 41));
  add(453, "Croagunk", ["Poison", "Fighting"], bs(48, 61, 40, 50, 61, 40));
  add(413, "Wormadam", ["Bug", "Grass"], bs(60, 59, 85, 36, 79, 105));
  add(414, "Mothim", ["Bug", "Flying"], bs(70, 94, 50, 66, 94, 50));
  add(416, "Vespiquen", ["Bug", "Flying"], bs(70, 80, 102, 40, 80, 102));
  add(469, "Yanmega", ["Bug", "Flying"], bs(86, 76, 86, 95, 116, 56));
  add(390, "Chimchar", ["Fire"], bs(44, 58, 44, 61, 58, 44));
  add(403, "Shinx", ["Electric"], bs(45, 65, 34, 45, 40, 34));
  state.isEndlessMode = true; state.currentMap = 2; state.badges = 0; state.passives = []; state.items = []; state.runBuffs = [];
  window.endlessState = { active: true, stageNumber: 4, regionNumber: 1, mapIndexInRegion: extra.mapIdx || 0, currentRegion: { trainers: [
    { archetype: { name: "Koga", type: "Poison" }, level: 7, moveTier: 2, fixedForms: true, speciesIds: [406, 451, 434, 453], levelOffsets: [0, 1, 2, 3] },
    { archetype: { name: "Aaron", type: "Bug" }, level: 22, moveTier: 2, fixedForms: true, speciesIds: [413, 413, 413, 414, 416, 469], levelOffsets: [0, 0, 0, 3, 4, 5] },
  ] } };
  window.screenId = () => "map-screen";
}, extra);
// A team member as the game makes one (HP from the game's calcHp).
const member = `(id, lvl, tier = 1) => { const d = __POKEDEX__[id]; const hp = calcHp(d.baseStats.hp, lvl);
  return { name: d.name, speciesId: id, types: [...d.types], baseStats: { ...d.baseStats }, level: lvl, maxHp: hp, currentHp: hp, moveTier: tier, heldItem: null, _uid: id * 100 + lvl }; }`;

test("Real engine loads: runBattle, traits and the relic pool come from the game's code", async (page, check) => {
  const r = await page.evaluate(() => ({ runBattle: typeof runBattle, traits: typeof buildTraitsConfig, relics: Array.isArray(window.PASSIVE_ITEM_POOL) ? PASSIVE_ITEM_POOL.length : 0, bad: window.__engineBad }));
  check(r.runBattle === "function" && r.traits === "function" && r.relics > 100, JSON.stringify(r));
});

test("Calibration vs the logs: Thundurus alone beats Koga at L11 (won in game), much less at L8", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(member => {
    const mk = eval(member);
    const g = __t.nextGym();
    const at = lv => { const t = mk(642, lv); t._isStarter = true; state.team = [t]; return __t.gameSim(g.team, true, [0], g.trainer)?.wonShare; };
    return { name: g.name, l11: at(11), l8: at(8), stubs: window.__engineStubs };
  }, member);
  check(r.name === "Koga" && r.l11 >= 0.9 && r.l8 < r.l11, JSON.stringify(r));
});

test("Level curve on the real engine: Thundurus L16 vs Aaron is lost now, levels turn it", async (page, check) => {
  await setup(page, { mapIdx: 1 });
  const r = await page.evaluate(member => {
    const mk = eval(member);
    const t = mk(642, 16); t._isStarter = true; state.team = [t, mk(403, 16), mk(390, 16)];
    return { curve: __t.engineBossCurve(), stubs: window.__engineStubs };
  }, member);
  const c = r.curve || [];
  check(c.length > 2 && c[0][1] < 0.3 && c[c.length - 1][1] > c[0][1] + 0.4, JSON.stringify(r));
});

test("Catches on the real engine: vs Aaron (Bug/Grass) a Fire catch is measured above a Grass one", async (page, check) => {
  await setup(page, { mapIdx: 1 });
  const r = await page.evaluate(member => {
    const mk = eval(member);
    const t = mk(642, 22); t._isStarter = true; state.team = [t, mk(403, 22)];
    const card = (id, lvl) => ({ id, name: __POKEDEX__[id].name, level: lvl, types: __POKEDEX__[id].types });
    return { fire: __t.catchMeasured(card(390, 22)), grass: __t.catchMeasured(card(406, 22)), ctx: __t.catchMeasureContext()?.list.map(c => [c.name, c.add]), stubs: window.__engineStubs };
  }, member);
  check(r.fire != null && r.grass != null && r.fire > r.grass, JSON.stringify(r));
});

test("Relics on the real engine: Power Bracer is the 4.5 yardstick; a Ghost-only relic does nothing for an Electric team", async (page, check) => {
  await setup(page, { mapIdx: 1 });
  const r = await page.evaluate(member => {
    const mk = eval(member);
    const t = mk(642, 24); t._isStarter = true; state.team = [t, mk(403, 24)]; state.passives = [];
    const rel = id => PASSIVE_ITEM_POOL.find(x => x.id === id);
    const ghost = PASSIVE_ITEM_POOL.find(x => /Ghost Pok/.test(x.desc || "") && !x.curse && !x.retired);
    return { bracer: __t.relicMeasured(rel("power_bracer")), ghost: ghost ? [ghost.id, __t.relicMeasured(ghost)] : null, stubs: window.__engineStubs };
  }, member);
  check(Math.abs(r.bracer - 4.5) < 1e-6 && r.ghost && Math.abs(r.ghost[1]) < 1, JSON.stringify(r));
});

run({ realEngine: file });
