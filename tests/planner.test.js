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

// ---------- First-map reroll ----------
// Johto: the first gym is Falkner-like (Flying), Silver comes on the second map.
const johto = (page, silverLvl = 13) => page.evaluate(silverLvl => {
  state.gen2Mode = true; state.currentMap = 0; state.badges = 0;
  window.JOHTO_GYM_LEADERS = [{ type: "Flying", team: [foe(16, 9), foe(17, 10)] }, { type: "Bug", team: [foe(12, 21), foe(123, 23)] }];
  window.SILVER_ENCOUNTERS = [{ team: [foe(92, silverLvl), foe(16, silverLvl + 1), foe(7, silverLvl + 1)] }];
  window.isRunEmpty = () => true; window.availableResetPowers = () => []; window.resets = 0; window.confirmResetRun = () => { window.resets++; };
}, silverLvl);

test("Reroll: a map full of trainers prepares better for Silver than one with only items", async (page, check) => {
  await johto(page);
  const r = await page.evaluate(() => {
    state.team = [mon(4, 7, 1, 0)];
    buildMap([["trainer:bugCatcher@5", "battle@5", "trainer:bugCatcher@6"]], 10); const rich = __t.map0Eval(__pokelikeBrain);
    buildMap([["item", "item", "catch"]], 10); const poor = __t.map0Eval(__pokelikeBrain);
    return { rich, poor };
  });
  check(r.rich.silver > r.poor.silver, `Silver ready: trainers ${(r.rich.silver * 100).toFixed(0)}% vs items ${(r.poor.silver * 100).toFixed(0)}%`);
  check(r.rich.score > r.poor.score, `score: trainers ${r.rich.score.toFixed(2)} vs items ${r.poor.score.toFixed(2)}`);
});

test("Reroll: a tougher Silver lowers the same map's score", async (page, check) => {
  const at = async lvl => { await johto(page, lvl); return page.evaluate(() => { state.team = [mon(4, 7, 1, 0)]; buildMap([["trainer:bugCatcher@5", "battle@5", "battle@6"]], 10); return __t.map0Eval(__pokelikeBrain); }); };
  const easy = await at(10), hard = await at(22);
  check(easy.silver > hard.silver && easy.score > hard.score, `Silver L10: ready ${(easy.silver * 100).toFixed(0)}% score ${easy.score.toFixed(2)} | Silver L22: ready ${(hard.silver * 100).toFixed(0)}% score ${hard.score.toFixed(2)}`);
});

test("Reroll: a Move Tutor on the path counts toward Silver", async (page, check) => {
  await johto(page, 16);
  const r = await page.evaluate(() => {
    state.team = [mon(4, 7, 1, 0)];
    buildMap([["battle@5", "move_tutor", "battle@6"]], 10); const tutor = __t.map0Eval(__pokelikeBrain);
    buildMap([["battle@5", "item", "battle@6"]], 10); const none = __t.map0Eval(__pokelikeBrain);
    return { tutor, none };
  });
  check(r.tutor.tiers > r.none.tiers && r.tutor.silver >= r.none.silver, `tiers ${r.tutor.tiers.toFixed(1)} vs ${r.none.tiers.toFixed(1)}, Silver ready ${(r.tutor.silver * 100).toFixed(0)}% vs ${(r.none.silver * 100).toFixed(0)}%`);
});

test("Reroll: rerolls a map in the bottom 40%, plays a typical one", async (page, check) => {
  await johto(page);
  const r = await page.evaluate(() => {
    state.team = [mon(4, 7, 1, 0)];
    const logs = [], orig = console.log; console.log = (...x) => logs.push(x.join(" "));
    try {
      localStorage.setItem("pokelikeBotMap0Scores2", JSON.stringify([1.2, 1.3, 1.4, 1.5, 1.5, 1.6, 1.7, 1.8, 1.9, 2.0]));
      buildMap([["item", "item", "catch"]], 10);
      __t.maybeRerollMap0(__pokelikeBrain); const afterPoor = window.resets;
      localStorage.setItem("pokelikeBotMap0Scores2", JSON.stringify([0.1, 0.1, 0.2, 0.2, 0.2, 0.3, 0.3, 0.3, 0.4, 0.4]));
      buildMap([["trainer:bugCatcher@5", "battle@5", "trainer:bugCatcher@6"]], 10);
      __t.maybeRerollMap0(__pokelikeBrain);
      return { afterPoor, afterGood: window.resets, logs: logs.filter(l => /first map/.test(l)) };
    } finally { console.log = orig; }
  });
  check(r.afterPoor === 1, `weak map rerolled\n    ${r.logs[0]}`);
  check(r.afterGood === 1, `typical map played\n    ${r.logs[1]}`);
});

test("Next map: before a Silver map, a hurt team heals before the gym even when the gym is safe", async (page, check) => {
  await page.evaluate(() => {
    state.gen2Mode = true; state.currentMap = 0; state.badges = 0;
    window.JOHTO_GYM_LEADERS = [{ type: "Flying", team: [foe(16, 9), foe(17, 10)] }, { type: "Bug", team: [foe(12, 21), foe(123, 23)] }];
  });
  const r = await page.evaluate(() => {
    state.team = [mon(5, 16, 0.78, 1)];
    buildMap([["pokecenter"], ["item"]], 10);
    return pick();
  });
  check(r.type === "pokecenter", `picked ${r.type}\n${r.log}`);
});

test("Next map: a nearly healthy team still takes an easy trainer (XP) over a top-up", async (page, check) => {
  await page.evaluate(() => {
    state.gen2Mode = true; state.currentMap = 0; state.badges = 0;
    window.JOHTO_GYM_LEADERS = [{ type: "Flying", team: [foe(16, 9), foe(17, 10)] }, { type: "Bug", team: [foe(12, 21), foe(123, 23)] }];
  });
  const r = await page.evaluate(() => {
    state.team = [mon(5, 16, 0.92, 1)];
    buildMap([["pokecenter"], ["trainer:bugCatcher@8"]], 10);
    return pick();
  });
  check(r.path === 1, `picked ${r.type}\n${r.log}`);
});

run();
