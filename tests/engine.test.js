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
  add(479, "Rotom", ["Electric", "Ghost"], bs(50, 50, 77, 91, 95, 77));
  add(398, "Staraptor", ["Normal", "Flying"], bs(85, 120, 70, 100, 50, 60));
  add(407, "Roserade", ["Grass", "Poison"], bs(60, 70, 65, 90, 125, 105));
  add(419, "Floatzel", ["Water"], bs(85, 105, 55, 115, 85, 50));
  add(475, "Gallade", ["Psychic", "Fighting"], bs(68, 125, 65, 80, 65, 115));
  state.isEndlessMode = true; state.currentMap = 2; state.badges = 0; state.passives = []; state.items = []; state.runBuffs = [];
  window.endlessState = { active: true, stageNumber: 4, regionNumber: 1, mapIndexInRegion: extra.mapIdx || 0, currentRegion: { trainers: [
    { archetype: { name: "Koga", type: "Poison" }, level: 7, moveTier: 2, fixedForms: true, speciesIds: [406, 451, 434, 453], levelOffsets: [0, 1, 2, 3] },
    { archetype: { name: "Aaron", type: "Bug" }, level: 22, moveTier: 2, fixedForms: true, speciesIds: [413, 413, 413, 414, 416, 469], levelOffsets: [0, 0, 0, 3, 4, 5] },
    { archetype: { name: "Clemont", type: "Electric" }, level: 25, moveTier: 2, fixedForms: true, speciesIds: [479, 479, 479, 479, 479, 479], levelOffsets: [0, 0, 0, 0, 0, 5],
      slotTypes: [["Electric", "Water"], ["Electric", "Fire"], ["Electric", "Grass"], ["Electric", "Flying"], ["Electric", "Ice"], null],
      heldItems: extra.noBossItems ? null : ["metronome", "metronome", "metronome", "metronome", "metronome", null], traitBonus: extra.traitBonus || 0 },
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

test("Relics on the real engine: Power Bracer is the 4.5 yardstick; a Ghost-only relic counts only if the build plan has Ghost teammates", async (page, check) => {
  await setup(page, { mapIdx: 1 });
  const r = await page.evaluate(member => {
    const mk = eval(member);
    const t = mk(642, 24); t._isStarter = true; state.team = [t, mk(403, 24)]; state.passives = [];
    const rel = id => PASSIVE_ITEM_POOL.find(x => x.id === id);
    const ghost = PASSIVE_ITEM_POOL.find(x => /Ghost Pok/.test(x.desc || "") && !x.curse && !x.retired);
    return { bracer: __t.relicMeasured(rel("power_bracer")), ghost: ghost ? [ghost.id, __t.relicMeasured(ghost)] : null, plan: __t.buildPlan(), stubs: window.__engineStubs };
  }, member);
  const ghostPlanned = !!(r.plan && r.plan.slots.Ghost);
  check(Math.abs(r.bracer - 4.5) < 1e-6 && r.ghost && (ghostPlanned ? r.ghost[1] > 0.3 : Math.abs(r.ghost[1]) < 1), JSON.stringify({ ...r, stubs: undefined }));
});

// Our side as in the logs: held items from the game's ITEM_POOL, relics from its PASSIVE_ITEM_POOL.
const team6 = `(mk, lvl) => { const it = id => ({ ...ITEM_POOL.find(x => x.id === id) });
  const t = mk(642, lvl + 2); t._isStarter = true; t.heldItem = it("scope_lens");
  const r = mk(407, lvl); r.heldItem = it("miracle_seed"); const st = mk(398, lvl); st.heldItem = it("assault_vest");
  return [t, r, st, mk(419, lvl), mk(475, lvl), mk(403, lvl)]; }`;
const relics = `ids => ids.map(id => ({ ...PASSIVE_ITEM_POOL.find(x => x.id === id), enabled: true }))`;
// Win share, with margin to tell two all-won (or all-lost) results apart.
const score = `x => x ? x.wonShare * 10 + x.margin : null`;

test("Boss held items count: Clemont's Metronomes make the fight harder", async (page, check) => {
  const r = {};
  for (const noBossItems of [false, true]) {
    await setup(page, { mapIdx: 2, noBossItems });
    r[noBossItems ? "plain" : "items"] = await page.evaluate(([member, team6, score]) => {
      const mk = eval(member), sc = eval(score);
      state.team = eval(team6)(mk, 25); state.passives = [];
      const g = __t.nextGym();
      return { s: sc(__t.gameSim(g.team, true, [0, 1, 2, 3, 4, 5], g.trainer)), held: g.team.map(f => f.heldItem?.id || "-").join(",") };
    }, [member, team6, score]);
  }
  check(r.items.held.startsWith("metronome") && r.plain.held.startsWith("-") && r.items.s < r.plain.s, JSON.stringify(r));
});

test("Boss passives count: Clemont gets Electric from six Rotoms, and a trait bonus makes him harder", async (page, check) => {
  const r = {};
  for (const traitBonus of [0, 2]) {
    await setup(page, { mapIdx: 2, traitBonus });
    r["b" + traitBonus] = await page.evaluate(([member, team6, score]) => {
      const mk = eval(member), sc = eval(score);
      state.team = eval(team6)(mk, 25); state.passives = [];
      const g = __t.nextGym();
      return { tiers: __t.bossTraitTiers(g.team, g.trainer), s: sc(__t.gameSim(g.team, true, [0, 1, 2, 3, 4, 5], g.trainer)) };
    }, [member, team6, score]);
  }
  check(r.b0.tiers.Electric >= 3 && r.b2.tiers.Electric === r.b0.tiers.Electric + 2 && r.b2.s < r.b0.s, JSON.stringify(r));
});

test("Our held items and relics count: Thundurus without its items and relics does worse vs Clemont", async (page, check) => {
  await setup(page, { mapIdx: 2 });
  const r = await page.evaluate(([member, team6, relics, score]) => {
    const mk = eval(member), sc = eval(score), rl = eval(relics);
    const g = __t.nextGym(), order = [0, 1, 2, 3, 4, 5];
    state.team = eval(team6)(mk, 24); state.passives = rl(["power_bracer", "onhit_ramp", "eot_atk"]);
    const full = sc(__t.gameSim(g.team, true, order, g.trainer));
    const noRelics = sc(__t.gameSim(g.team, true, order, g.trainer, { passives: [] }));
    state.team.forEach(m => { m.heldItem = null; });
    const noItems = sc(__t.gameSim(g.team, true, order, g.trainer));
    return { full, noRelics, noItems };
  }, [member, team6, relics, score]);
  check(r.full > r.noRelics && r.full > r.noItems, JSON.stringify(r));
});

test("Measuring with items and relics on both sides: owned Power Bracer = 4.5, other relics and passives get a number", async (page, check) => {
  await setup(page, { mapIdx: 2, traitBonus: 1 });
  const r = await page.evaluate(([member, team6, relics]) => {
    const mk = eval(member), rl = eval(relics);
    state.team = eval(team6)(mk, 24); state.passives = rl(["power_bracer", "st_flying_memory"]);
    const rel = id => PASSIVE_ITEM_POOL.find(x => x.id === id);
    return { bracer: __t.relicMeasured(rel("power_bracer")), herb: __t.relicMeasured(rel("onhit_ramp")), glasses: __t.relicMeasured(rel("eot_atk")),
      water: __t.passiveMeasured("Water"), electric: __t.passiveMeasured("Electric"), ctx: (c => c && { base: c.base, pbGain: c.pbGain, stress: c.stress, boss: c.boss })(__t.relicMeasureContext()) };
  }, [member, team6, relics]);
  check(Math.abs(r.bracer - 4.5) < 1e-6 && r.herb != null && r.glasses != null && r.water != null && r.electric != null, JSON.stringify(r));
});

test("Full-team catch with items and relics: a swap is measured, the carry is never the one replaced", async (page, check) => {
  await setup(page, { mapIdx: 2 });
  const r = await page.evaluate(([member, team6, relics]) => {
    const mk = eval(member), rl = eval(relics);
    state.team = eval(team6)(mk, 24); state.passives = rl(["power_bracer", "eot_atk"]);
    const card = { id: 390, name: "Chimchar", level: 24, types: ["Fire"] };
    const swaps = [1, 2, 3, 4, 5].map(i => __t.catchMeasured(card, i));
    return { swaps, carry: __t.isCarryAt(0), ctx: __t.catchMeasureContext()?.list.map(c => [c.name, c.add]) };
  }, [member, team6, relics]);
  check(r.carry && r.swaps.every(v => v != null) && r.ctx && r.ctx.length >= 1, JSON.stringify(r));
});

test("Build plan: chosen on real fights vs the region's bosses, catches of a planned type get credit, others not", async (page, check) => {
  await setup(page, { mapIdx: 1 });
  const r = await page.evaluate(member => {
    const mk = eval(member);
    const t = mk(642, 24); t._isStarter = true; state.team = [t, mk(403, 18)]; state.passives = [];
    const plan = __t.buildPlan();
    if (!plan) return { plan };
    const want = Object.keys(plan.slots)[0];
    const other = ["Fire", "Water", "Grass", "Ice", "Dragon", "Fairy", "Psychic", "Ghost", "Dark", "Rock", "Ground", "Steel"].find(x => !plan.slots[x]);
    const yes = __t.buildCatchBonus({ id: 1, name: "x", level: 18, types: [want] });
    const no = __t.buildCatchBonus({ id: 1, name: "y", level: 18, types: [other] });
    return { label: plan.label, value: plan.value, slots: plan.slots, want, other, yes, no, team: __t.planTeam(plan.slots).map(m => m.name) };
  }, member);
  const slots = r.slots ? Object.values(r.slots).reduce((a, b) => a + b, 0) : 0;
  check(r.label && r.value > 0.15 && slots >= 1 && slots <= 5 && r.yes > 0 && r.no === 0 && r.team.length >= 2, JSON.stringify(r));
});

// Crasher Wake as the next boss: Quagsire (Water/Ground) is immune to Thundurus's Electric move.
const wakeRegion = `() => { const add = (id, name, types, b) => { __POKEDEX__[id] = { id, name, types, baseStats: b }; };
  add(130, "Gyarados", ["Water", "Flying"], { hp: 95, atk: 125, def: 79, speed: 81, special: 60, spdef: 100 });
  add(195, "Quagsire", ["Water", "Ground"], { hp: 95, atk: 85, def: 85, speed: 35, special: 65, spdef: 65 });
  endlessState.mapIndexInRegion = 0;
  endlessState.currentRegion.trainers = [{ archetype: { name: "Crasher Wake", type: "Water" }, level: 47, moveTier: 2, fixedForms: true, speciesIds: [130, 195, 419], levelOffsets: [0, 0, 3] }]; }`;

test("Immune targets take Struggle: Thundurus damages Quagsire (Water/Ground) on the real engine, just slowly", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(([member, wakeRegion]) => {
    const mk = eval(member); eval(wakeRegion)();
    const g = __t.nextGym(), q = g.team.filter(f => f.name === "Quagsire");
    const t = mk(642, 60, 2); t._isStarter = true; state.team = [t];
    const x = __t.gameSim(q, true, [0], g.trainer);
    return { theirs: x && x.theirs, eff: __t.rawEff("Electric", ["Water", "Ground"]) };
  }, [member, wakeRegion]);
  check(r.eff === 0 && r.theirs && !/Quagsire 100%/.test(r.theirs[0]), JSON.stringify(r));
});

test("Coverage: vs Crasher Wake a Grass catch covers Quagsire for the Electric carry, an Electric one doesn't; the cover is kept", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(([member, wakeRegion]) => {
    const mk = eval(member); eval(wakeRegion)();
    const t = mk(642, 48, 2); t._isStarter = true; state.team = [t, mk(403, 44, 2), mk(398, 44, 2)];
    const walls = __t.carryWalls().map(w => [w.foe.name, w.w]);
    const grass = __t.coverCatchBonus({ id: 407, name: "Roserade", level: 44, types: ["Grass", "Poison"] });
    const elec = __t.coverCatchBonus({ id: 403, name: "Shinx", level: 44, types: ["Electric"] });
    state.team.push(mk(407, 44, 2));
    return { walls, grass, elec, keepRose: __t.coverKeepBonus(3), keepShinx: __t.coverKeepBonus(1), keepCarry: __t.coverKeepBonus(0) };
  }, [member, wakeRegion]);
  check(r.walls.some(w => w[0] === "Quagsire" && w[1] === 1) && r.grass > 0.3 && r.elec === 0 && r.keepRose > 0.3 && r.keepShinx === 0 && r.keepCarry === 0, JSON.stringify(r));
});

test("Tower boss forms and abilities: Aaron's wormadam-sandy (slug) and 10005 (sprite id) read as Bug/Ground and Bug/Steel with their own stats; slot abilities go on", async (page, check) => {
  await setup(page, { mapIdx: 1 });
  const r = await page.evaluate(() => {
    const tr = endlessState.currentRegion.trainers[1];
    tr.speciesIds = [413, "wormadam-sandy", 10005, 414, 416, 469];
    tr.slotAbilities = [null, null, null, null, null, "beast_boost"];
    const g = __t.nextGym();
    return g.team.map(f => [f.name, (f.types || []).join("/"), f.baseStats && f.baseStats.def, f._megaAbility || null]);
  });
  check(r[1][1] === "Bug/Ground" && r[1][2] === 105 && r[2][1] === "Bug/Steel" && r[2][2] === 95 && r[0][1] === "Bug/Grass" && r[5][3] === "beast_boost", JSON.stringify(r));
});

test("Passives vs levels: vs Aaron the engine prices one more passive level in levels, and a catch node below a sure passive level", async (page, check) => {
  await setup(page, { mapIdx: 1 });
  const r = await page.evaluate(member => {
    const mk = eval(member);
    const t = mk(642, 16, 2); t._isStarter = true; state.team = [t, mk(398, 14, 2), mk(403, 14, 2)];
    const gains = __t.enginePassiveGains(), node = __t.engineCatchNodeZ(0);
    const curve = __t.engineBossCurve();
    return { gains, node, curve };
  }, member);
  const g = r.gains || {}, vals = Object.values(g);
  check(vals.length >= 15 && vals.every(v => v >= 0) && Math.max(...vals) > 0.1 && r.node > 0 && r.node < Math.max(...vals), JSON.stringify(r));
});

run({ realEngine: file });
