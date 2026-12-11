// Tunes the bot's hand-set numbers on the game's REAL battle engine (needs the dump, see tests/README.md).
// Plays boss fights built from the game's own gym leader and Elite Four teams (species, levels, held items),
// as tower bosses with 0-2 passive levels on top, against varied teams (a carry with a held item, 2-5 members,
// 0-2 relics). In each scenario it measures, the same way the bot does in a run:
//   - every fight relic (relicMeasured) next to its hand value (relicValueBase),
//   - one more level of every passive (passiveMeasured) next to TRAIT_W x traitFit,
//   - catch cards (catchMeasured, in Bracer units) next to the hand catch score.
// Writes the raw rows and a summary (per-relic and per-passive ratio measured/hand, catch scale) to a JSON file.
// Run: node tests/tune.js [scenarios=40] [out.json]   (START=n for another set of scenarios)
const fs = require("fs");
const { openGame } = require("./harness");
const { enginePath } = require("./real-engine");

const N = Number(process.argv[2]) || 40;
const OUT = process.argv[3] || "tune-results.json";
const file = enginePath();
if (!file) { console.log("no battle code dump: put it in tests/.engine/ or set POKELIKE_ENGINE"); process.exit(1); }

(async () => {
  const { browser, page, errors } = await openGame({ realEngine: file });
  page.on("console", m => { const t = m.text(); if (/could not be used|Error/.test(t)) console.log("PAGE:", t.slice(0, 700)); });
  // 48 fights per estimate (the bot's default is 12): steadier numbers to tune from.
  await page.evaluate(() => { localStorage.setItem("pokelikeBotSimRuns", "48"); localStorage.setItem("pokelikeBotBuildPlan", "0"); });
  // (No build plan: relics and passives are measured on the scenario's own team, as the hand values see it.)
  // Species from every boss team in the game's data, plus Thundurus.
  const bosses = await page.evaluate(() => {
    const lists = ["GYM_LEADERS", "JOHTO_GYM_LEADERS", "HOENN_GYM_LEADERS", "SINNOH_GYM_LEADERS", "KALOS_GYM_LEADERS", "ELITE_4"]
      .map(n => (Array.isArray(window[n]) ? window[n] : [])).flat();
    for (const g of lists) for (const m of g.team || []) if (m.speciesId && m.baseStats && !__POKEDEX__[m.speciesId])
      __POKEDEX__[m.speciesId] = { id: m.speciesId, name: m.name, types: m.types, baseStats: m.baseStats };
    __POKEDEX__[642] = { id: 642, name: "Thundurus", types: ["Electric", "Flying"], baseStats: { hp: 79, atk: 115, def: 70, speed: 111, special: 125, spdef: 80 } };
    return lists.filter(g => (g.team || []).length >= 2 && g.team.every(m => typeof m.speciesId === "number" && m.baseStats))
      .map(g => ({ name: g.name, type: g.type, moveTier: g.moveTier, team: g.team.map(m => ({ id: m.speciesId, level: m.level, item: m.heldItem?.id || null })) }));
  });
  console.log(`${bosses.length} boss teams; ${N} scenarios`);
  const rows = { relics: [], passives: [], catches: [] };
  const t0 = Date.now();
  // START=<n> begins at scenario n: other teams and relics, to check a tuning on fights it was not fitted to.
  const START = Number(process.env.START) || 0;
  // CARRY=1: carry builds (the carry 8 levels up, the rest chosen to switch passives on).
  const CARRY = process.env.CARRY === "1";
  for (let k = START; k < START + N; k++) {
    const boss = bosses[k % bosses.length];
    const out = await page.evaluate(([boss, k, CARRY]) => {
      // Seeded choices so a run can be repeated.
      let s = 1000 + k * 7919;
      const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
      const pickOne = a => a[Math.floor(rnd() * a.length)];
      const ids = Object.keys(__POKEDEX__).map(Number).filter(id => __POKEDEX__[id].baseStats);
      const bst = id => Object.values(__POKEDEX__[id].baseStats).reduce((a, b) => a + b, 0);
      const strong = ids.filter(id => bst(id) >= 500);
      const it = id => { const x = ITEM_POOL.find(i => i.id === id); return x ? { ...x } : null; };
      const lv0 = Math.min(...boss.team.map(m => m.level));
      const top = Math.max(...boss.team.map(m => m.level));
      // The boss as the game builds a tower trainer: fixed forms, levels as listed, its held items, a trait bonus.
      window.endlessState = { active: true, stageNumber: 4, regionNumber: 1, mapIndexInRegion: 0, currentRegion: { trainers: [{
        archetype: { name: boss.name, type: boss.type }, level: lv0, moveTier: Math.min(2, boss.moveTier ?? 1), fixedForms: true,
        speciesIds: boss.team.map(m => m.id), levelOffsets: boss.team.map(m => m.level - lv0), heldItems: boss.team.map(m => m.item), traitBonus: k % 3 }] } };
      state.isEndlessMode = true; state.items = []; state.runBuffs = []; state.currentMap = 2;
      window.screenId = () => "map-screen";
      const mk = (id, lvl) => { const d = __POKEDEX__[id]; const hp = calcHp(d.baseStats.hp, lvl);
        return { name: d.name, speciesId: id, types: [...d.types], baseStats: { ...d.baseStats }, level: lvl, maxHp: hp, currentHp: hp, moveTier: Math.min(2, boss.moveTier ?? 1), heldItem: null, _uid: 1e6 + id * 100 + lvl }; };
      const carryId = k % 3 === 0 ? 642 : pickOne(strong);
      const carry = mk(carryId, top); carry._isStarter = true;
      carry.heldItem = it(pickOne(["scope_lens", "choice_specs", "choice_band", "leftovers", "expert_belt", "wide_lens", "metronome", "shell_bell", "magnet", "assault_vest"]));
      const size = 2 + Math.floor(rnd() * 4);
      state.team = [carry];
      if (CARRY) {
        // Carry build: the carry does the fighting, 8 levels above the rest, who are there for the passives:
        // pairs of 1-2 build types (one of them the carry's own) so those passives are on.
        const build = [pickOne(carry.types), pickOne(["Fire", "Water", "Dark", "Psychic", "Fairy", "Normal", "Fighting", "Ground", "Rock", "Steel", "Poison", "Ghost", "Dragon", "Ice", "Grass", "Bug", "Flying", "Electric"])];
        for (let tries = 0; state.team.length < Math.max(size, 4) && tries < 400; tries++) {
          const t = build[state.team.length % 2], id = pickOne(ids);
          if (__POKEDEX__[id].types.includes(t) && !state.team.some(m => m.speciesId === id)) state.team.push(mk(id, top - 8));
        }
      } else {
        while (state.team.length < size) { const id = pickOne(ids); if (!state.team.some(m => m.speciesId === id)) state.team.push(mk(id, top - 1 - Math.floor(rnd() * 3))); }
      }
      if (state.team[1] && rnd() < 0.5) state.team[1].heldItem = it(pickOne(["assault_vest", "leftovers", "shell_bell", "rocky_helmet"]));
      const fightRelics = PASSIVE_ITEM_POOL.filter(r => r && r.id && !r.curse && !r.retired && !__t.isRunLongRelic(r));
      const nOwn = Math.floor(rnd() * 3);
      state.passives = [];
      while (state.passives.length < nOwn) { const r = pickOne(fightRelics); if (!state.passives.some(p => p.id === r.id)) state.passives.push({ ...r, enabled: true }); }
      const ctx = __t.relicMeasureContext();
      if (!ctx || !(ctx.pbGain > 0.05)) return { skipped: true, boss: boss.name };
      const relics = [];
      for (const r of fightRelics) {
        if (state.passives.some(p => p.id === r.id)) continue;
        const m = __t.relicMeasured(r);
        if (m != null) relics.push([r.id, +__t.relicValueBase(r).toFixed(3), +m.toFixed(3)]);
      }
      const passives = Object.keys(__t.TRAIT_W).map(t => [t, +(__t.TRAIT_W[t] * __t.traitFit(t)).toFixed(3), __t.passiveMeasured(t)]).filter(x => x[2] != null);
      // Catch cards: species not on the team, at the team's level; hand = the catch score's fight part.
      const b = window.__pokelikeBrain, rowsT = state.team.map(m => ({ name: m.name, types: m.types, level: m.level, bst: __t.finalBst(m.speciesId) }));
      const gyms = __t.gymList();
      const catches = [];
      for (let c = 0; c < 4; c++) {
        const id = pickOne(ids);
        if (state.team.some(m => m.speciesId === id)) continue;
        const d = __POKEDEX__[id];
        const card = { id, name: d.name, level: top - 2, types: [...d.types], bs: d.baseStats, bst: __t.finalBst(id), carry: __t.carryScore({ id, name: d.name, baseStats: d.baseStats }), traitInfo: null, shiny: false, newDex: false };
        let hand = null;
        try { hand = __t.catchTotal(b.scoreCatch(card, rowsT, gyms, 0, __t.typeMult), card); } catch (_) {}
        const m = __t.catchMeasured(card);
        if (hand != null && m != null) catches.push([d.name, +hand.toFixed(3), +(m / __t.CATCH_PB_POINTS).toFixed(4)]);
      }
      return { boss: boss.name, carry: carry.name, item: carry.heldItem?.id, size, own: state.passives.map(p => p.id), stress: ctx.stress, relics, passives, catches };
    }, [boss, k, CARRY]);
    if (out.skipped) { console.log(`#${k} ${out.boss}: no contest, skipped`); continue; }
    rows.relics.push(...out.relics.map(r => [...r, k]));
    rows.passives.push(...out.passives.map(r => [...r, k]));
    rows.catches.push(...out.catches.map(r => [...r, k]));
    console.log(`#${k} vs ${out.boss} (boss ${out.stress >= 0 ? "+" : ""}${out.stress}): ${out.carry} @${out.item}, ${out.size} members, relics [${out.own.join(", ")}] -> ${out.relics.length} relics, ${out.passives.length} passives, ${out.catches.length} catches (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  }
  const med = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : null; };
  const mean = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  // Per relic: mean measured, mean hand, ratio of means (only where the hand value is clearly positive).
  const byRelic = {};
  for (const [id, hand, m] of rows.relics) (byRelic[id] = byRelic[id] || []).push([hand, m]);
  const relicSummary = Object.entries(byRelic).map(([id, xs]) => {
    const hm = mean(xs.map(x => x[0])), mm = mean(xs.map(x => x[1]));
    return { id, n: xs.length, hand: +hm.toFixed(2), measured: +mm.toFixed(2), ratio: hm > 0.2 ? +(mm / hm).toFixed(2) : null };
  }).sort((a, b) => b.measured - a.measured);
  const byType = {};
  for (const [t, hand, m] of rows.passives) (byType[t] = byType[t] || []).push([hand, m]);
  const passiveSummary = Object.entries(byType).map(([t, xs]) => ({ type: t, n: xs.length, hand: +mean(xs.map(x => x[0])).toFixed(2), measured: +mean(xs.map(x => x[1])).toFixed(2) }))
    .sort((a, b) => b.measured - a.measured);
  // Catch scale: Bracer units -> catch points so the measured half spreads like the hand half (equal weight).
  const sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
  const catchScale = rows.catches.length > 5 ? +(sd(rows.catches.map(c => c[1])) / Math.max(1e-6, sd(rows.catches.map(c => c[2])))).toFixed(2) : null;
  const summary = { scenarios: N, relicRows: rows.relics.length, catchScale, relics: relicSummary, passives: passiveSummary };
  fs.writeFileSync(OUT, JSON.stringify({ summary, rows }, null, 1));
  console.log(`\npassives (one more level, Bracer = 1.5):`); console.table(passiveSummary);
  console.log(`catch scale: Bracer = ${catchScale} catch points (now ${await page.evaluate(() => __t.CATCH_PB_POINTS)})`);
  console.log(`relics: top and bottom by measured value (Bracer = 4.5):`); console.table(relicSummary.slice(0, 15)); console.table(relicSummary.slice(-10));
  if (errors.length) console.log("page errors:", errors.slice(0, 5));
  console.log(`written ${OUT}`);
  await browser.close();
})();
