// Route planner, fight simulation and Elite Four scenarios, run in a headless page against a fake game.
// Run: node tests/planner.test.js
const { test, run } = require("./harness");

// Gym 2 (index 1): Water, Staryu L18 / Starmie L21. Silver on map 1: Staryu L13 / Starmie L14.
const setup = (page, extra = {}) => page.evaluate(extra => {
  window.GYM_LEADERS = [
    { type: "Rock", team: [foe(74, 12), foe(95, 14)] },
    { type: "Water", moveTier: 0, team: [foe(120, 18), foe(121, 21)] },
    { type: "Electric", moveTier: 1, team: [foe(100, 24), foe(26, 26)] },
  ];
  window.SILVER_ENCOUNTERS = [{ team: [foe(120, extra.silverLvl || 13), foe(121, (extra.silverLvl || 13) + 1)] }];
  state.currentMap = extra.map ?? 1; state.badges = state.currentMap; state.silverBeaten = 0;
}, extra);

// ---------- Silver ----------
test("Silver: a healthy team goes for Silver over plain battles", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(2, 16, 1, 1), mon(25, 14, 1, 0)];
    buildMap([["battle", "item", "item"], ["battle", "silver", "item"], ["battle", "item", "item"]]);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path} (${r.type})\n${r.log}`);
});

test("Silver: a team at 70% HP still goes for a beatable Silver", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(2, 16, 0.7, 1), mon(25, 14, 0.7, 0)];
    buildMap([["item", "silver", "pokecenter"], ["trainer:Scientist", "trainer:Scientist", "pokecenter"]]);
    return pick();
  });
  check(r.path === 0, `picked path ${r.path} (${r.type})\n${r.log}`);
});

test("Silver: a team far below Silver's level avoids him", async (page, check) => {
  await setup(page, { silverLvl: 30 });
  const r = await page.evaluate(() => {
    state.team = [mon(1, 10, 1, 0)];
    buildMap([["silver", "item", "pokecenter"], ["battle@8", "item", "pokecenter"]]);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path} (${r.type})\n${r.log}`);
});

test("Silver: a badly hurt team heals at a center first when Silver comes after it", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(2, 16, 0.15, 1), mon(25, 14, 0.15, 0)];
    buildMap([["silver", "item", "item"], ["pokecenter", "silver", "item"]]);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path} (${r.type})\n${r.log}`);
});

// ---------- Healing ----------
test("Heal: low HP before a gym takes the Pokemon Center", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(2, 22, 0.2, 1), mon(25, 20, 0.2, 0)];
    buildMap([["pokecenter"], ["catch"], ["item"]]);
    return pick();
  });
  check(r.type === "pokecenter", `picked ${r.type}\n${r.log}`);
});

test("Heal: a fainted best member is healed before the gym", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(2, 22, 0, 1), mon(16, 18, 1, 0)]; // Ivysaur (Grass, beats Water) fainted
    buildMap([["catch", "item"], ["item", "pokecenter"]]);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path} (${r.type})\n${r.log}`);
});

test("Heal: a healthy team does not waste a node on a center", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(2, 20, 1, 1)];
    buildMap([["pokecenter"], ["trainer:Scientist@14"]]);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path} (${r.type})\n${r.log}`);
});

// ---------- Trainer types and levels ----------
test("Types: a Grass team avoids a Fire trainer for an Electric/Poison one", async (page, check) => {
  await setup(page, { map: 0 });
  const r = await page.evaluate(() => {
    state.team = [mon(1, 10, 1, 0)];
    buildMap([["trainer:fireSpitter@9"], ["trainer:Scientist@9"]], 14);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path}\n${r.log}`);
});

test("Levels: far over-leveled, a bad-type trainer is a safe fight", async (page, check) => {
  await setup(page, { map: 0 });
  const p = await page.evaluate(() => {
    state.team = [mon(2, 30, 1, 1)];
    const { starts } = buildMap([["trainer:fireSpitter@6"]], 14);
    return __t.fightCap(__t.nodeFoes(starts[0], __pokelikeBrain), false);
  });
  check(p > 0.9, `win chance ${(p * 100).toFixed(0)}% against Lv6 Fire trainers at Lv30`);
});

test("Levels: trainers (XP) beat empty nodes when the gym is not yet safe", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(5, 15, 1, 0)]; // Charmeleon: weak to the Water gym, strong against Bug trainers
    buildMap([["item", "item", "pokecenter"], ["trainer:bugCatcher@11", "trainer:bugCatcher@11", "pokecenter"]]);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path}\n${r.log}`);
});

// ---------- Legendary ----------
test("Legendary: a hurt team skips it", async (page, check) => {
  await setup(page);
  const r = await page.evaluate(() => {
    state.team = [mon(3, 40, 0.5, 1), mon(26, 38, 0.5, 1)];
    buildMap([["legendary@40", "pokecenter"], ["battle@25", "pokecenter"]]);
    return pick();
  });
  check(r.path === 1, `picked path ${r.path}\n${r.log}`);
});

// ---------- Simulation ----------
test("Sim: higher level wins the same matchup", async (page, check) => {
  const r = await page.evaluate(() => {
    state.team = [mon(7, 20)];
    const hi = __t.simOnce([foe(16, 14)], false, [0]);
    state.team = [mon(7, 10)];
    const lo = __t.simOnce([foe(16, 18)], false, [0]);
    return { hi: hi.p, lo: lo.p };
  });
  check(r.hi > 0.8 && r.lo < 0.5, `Lv20 vs Lv14: ${(r.hi * 100).toFixed(0)}%, Lv10 vs Lv18: ${(r.lo * 100).toFixed(0)}%`);
});

test("Sim: super-effective lead is put first against a Fire gym", async (page, check) => {
  const r = await page.evaluate(() => {
    state.team = [mon(2, 30, 1, 1), mon(16, 28, 1, 1), mon(8, 28, 1, 1)];
    const best = __t.bestOrder([foe(59, 30), foe(77, 28)], false);
    return state.team[best.order[0]].name;
  });
  check(r === "Wartortle", `lead: ${r}`);
});

test("Sim: fainted members are left out", async (page, check) => {
  const r = await page.evaluate(() => {
    state.team = [mon(8, 40, 0, 1), mon(16, 10, 1, 0)];
    return __t.simOnce([foe(59, 30)], false, [0, 1]);
  });
  check(!r.won && r.ours.length === 1, `fought with: ${r.ours.join(", ")}, won ${r.won}`);
});

// ---------- Elite Four ----------
test("Elite Four: order covers the whole gauntlet with HP carried over", async (page, check) => {
  const r = await page.evaluate(() => {
    window.ELITE_4 = [
      { name: "Lorelei", type: "Ice", team: [foe(87, 54), foe(131, 56)] },
      { name: "Bruno", type: "Fighting", team: [foe(68, 58)] },
      { name: "Agatha", type: "Ghost", team: [foe(94, 56)] },
    ];
    state.currentMap = 8; state.eliteIndex = 0;
    state.team = [mon(76, 60, 1, 2), mon(135, 60, 1, 2), mon(17, 60, 1, 2), mon(65, 60, 1, 2)];
    const fights = __t.eliteList().map(g => g.team.map(f => ({ ...f, moveTier: 2 })));
    const g = __t.gauntletOrder(fights);
    return { lead: state.team[g.order[0]].name, wins: g.wins, n: fights.length };
  });
  check(r.wins === r.n, `sim wins ${r.wins}/${r.n} in a row`);
  check(r.lead !== "Golem", `does not lead Golem into Water/Ice (lead: ${r.lead})`);
});

test("Elite Four: saves the carry the last fight needs instead of spending it early", async (page, check) => {
  const r = await page.evaluate(() => {
    // Fight 1 (Water) is beaten by Jolteon or Venusaur; fight 2 (Water/Ice Lapras) only by a healthy Jolteon.
    window.ELITE_4 = [
      { name: "A", type: "Water", team: [foe(120, 48), foe(121, 50)] },
      { name: "B", type: "Ice", team: [foe(131, 60), foe(131, 60)] },
    ];
    state.currentMap = 8; state.eliteIndex = 0;
    state.team = [mon(135, 60, 1, 2), mon(3, 58, 1, 2)];
    const fights = __t.eliteList().map(g => g.team.map(f => ({ ...f, moveTier: 2 })));
    const g = __t.gauntletOrder(fights);
    const greedy = __t.bestOrder(fights[0], false);
    return { lead: state.team[g.order[0]].name, wins: g.wins, greedyLead: state.team[greedy.order[0]].name };
  });
  check(r.wins === 2, `sim wins ${r.wins}/2 (per-fight best lead would be ${r.greedyLead})`);
  check(r.lead === "Venusaur", `Venusaur takes fight 1, Jolteon is saved for Lapras (lead: ${r.lead})`);
});

run();
