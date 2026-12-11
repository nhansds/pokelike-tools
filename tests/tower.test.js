// Battle Tower ("endless mode") scenarios: bosses as gyms, relic picks, trait-aware catches.
// Run: node tests/tower.test.js
const { test, run } = require("./harness");

// A tower region like the one seen in a real run: Erika (Grass) L7, Misty (Water) L18, Flint (Fire) L24.
const tower = (page, extra = {}) => page.evaluate(extra => {
  state.isEndlessMode = true; state.currentMap = 2; state.badges = 0;
  window.endlessState = { active: true, stageNumber: 1, regionNumber: 1, mapIndexInRegion: extra.mapIdx || 0, currentRegion: { trainers: [
    { archetype: { name: "Erika", type: "Grass" }, level: 7, moveTier: 1, speciesIds: [1, 2], levelOffsets: [0, 1] },
    { archetype: { name: "Misty", type: "Water" }, level: 18, moveTier: 1, speciesIds: [120, 8], levelOffsets: [0, 1] },
    { archetype: { name: "Flint", type: "Fire" }, level: 24, moveTier: 2, speciesIds: [77, 59, 5], levelOffsets: [0, 1, 2] },
  ] } };
  window.PASSIVE_ITEM_POOL = [
    { id: "power_bracer", name: "Power Bracer", desc: "Your Pokémon deal +20% damage with their attacks." },
    { id: "flying_speed", name: "Sky Plate", desc: "Your Flying Pokémon deal bonus damage when faster than the target." },
    { id: "fire_start_atk", name: "Flame Plate", desc: "At fight start the Fire trait triggers a second time." },
    { id: "fire_amp", name: "Flame Plate", retired: true, desc: "Fire Pokémon deal +10% damage per positive ATK stage" },
    { id: "all_half", name: "Lax Incense", desc: "Your Pokémon deal −50% damage and take −50% damage." },
    { id: "iron_ball", name: "Iron Ball", curse: true, desc: "Cursed relic." },
    { id: "st_relic_statue", name: "Relic Statue", desc: "Your Rock Pokémon use DEF instead of ATK." },
    { id: "st_flying_memory", name: "Flying Memory", desc: "On turn 1, if your active Flying Pokémon is faster, it attacks again." },
    { id: "st_charti_berry", name: "Charti Berry", desc: "Your Flying Pokémon take −50% damage from Electric, Ice and Rock moves." },
    { id: "lifesteal", name: "Big Root", desc: "Each time your Pokémon hit an enemy, they heal 20% of the damage dealt." },
    { id: "crit_boost", name: "Muscle Band", desc: "Your Pokémon get +10% crit chance." },
    { id: "def_onhit_all", name: "Hard Stone", desc: "Each time one of your Pokémon takes damage, +1 DEF." },
    { id: "ghost_heal", name: "Bright Powder", desc: "Your Ghost Pokémon have a 25% chance to dodge." },
  ];
  window.PASSIVE_REQUIRED_TYPE = { flying_speed: "Flying", fire_start_atk: "Fire", fire_amp: "Fire" };
  window.PASSIVE_SYNERGY_TYPES = { lifesteal: ["Grass"], crit_boost: ["Dark"], def_onhit_all: ["Rock", "Steel"], power_bracer: [], flying_speed: ["Flying"], fire_start_atk: ["Fire"], all_half: ["Poison", "Grass", "Rock"] };
  window.PASSIVE_ARCHETYPE = { lifesteal: "heal", crit_boost: "crit", def_onhit_all: "defense", power_bracer: "damage", fire_start_atk: "trait", flying_speed: "speed", all_half: "defense" };
  window.ENDLESS_RUN_BUFFS = [{ id: "ec_boost_levels", name: "Power Surge", desc: "Your current Pokémon gain +10 levels right now." }];
}, extra);

test("Tower: the next 'gym' is this map's boss, with its species and levels", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => ({ g: __t.gymList().map(g => g.name), start: __t.gymStart(), team: __t.gymList()[0].team.map(m => `${m.name} L${m.level}`) }));
  check(r.g.join(",") === "Erika,Misty,Flint" && r.start === 0 && r.team.join(",") === "Bulbasaur L7,Ivysaur L8", JSON.stringify(r));
});

test("Tower: on the region's second map the boss is Misty (not a story gym from currentMap)", async (page, check) => {
  await tower(page, { mapIdx: 1 });
  const r = await page.evaluate(() => { window.GYM_LEADERS = [{ type: "Rock", team: [foe(74, 12)] }, { type: "Water", team: [foe(120, 18)] }, { type: "Electric", team: [foe(100, 24)] }];
    return __t.gymList().map(g => g.name); });
  check(r.join(",") === "Misty,Flint", JSON.stringify(r));
});

test("Tower: the boss node fights the tower boss's team", async (page, check) => {
  await tower(page, { mapIdx: 2 });
  const r = await page.evaluate(() => { state.team = [mon(8, 25, 1, 1)]; buildMap([["battle"]], 24); const boss = Object.values(state.map.nodes).find(n => n.type === "boss");
    return (__t.nodeFoes(boss, window.__pokelikeBrain) || []).map(f => `${f.name} L${f.level} t${f.moveTier}`); });
  check(r.join(",") === "Ponyta L24 t2,Arcanine L25 t2,Charmeleon L26 t2", JSON.stringify(r));
});

test("Tower: the first-map reroll never runs in the tower", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => { state.currentMap = 0; state.team = [mon(4, 5, 1, 0)]; buildMap([["item"]], 8); return __t.maybeRerollMap0(window.__pokelikeBrain); });
  check(r === null, String(r));
});

test("Relics: a Flying team values Sky Plate over a Fire relic; Power Bracer beats both; curses and Lax Incense are low", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    state.team = [mon(17, 10, 1, 0), mon(12, 9, 1, 0)];
    const v = id => __t.relicValue(PASSIVE_ITEM_POOL.find(p => p.id === id));
    return { bracer: v("power_bracer"), sky: v("flying_speed"), fire: v("fire_start_atk"), lax: v("all_half"), ball: v("iron_ball") };
  });
  check(r.bracer > r.sky && r.sky > r.fire && r.lax < 1 && r.ball < 0, JSON.stringify(r));
});

test("Relics: cards are matched by name, and same-name relics by description", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const card = (name, desc) => { const d = document.createElement("div"); d.innerHTML = `<div class="item-name">${name}</div><div>${desc}</div>`; document.body.appendChild(d); return d; };
    return [__t.relicOfCard(card("Flame Plate", "At fight start the Fire trait triggers a second time.")).id,
            __t.relicOfCard(card("Power Surge", "Your current Pokémon gain +10 levels right now.")).id,
            __t.relicOfCard(card("Power Bracer", "x")).id];
  });
  check(r.join(",") === "fire_start_atk,ec_boost_levels,power_bracer", r.join(","));
});

test("Traits: in the tower a catch that completes a trait tier gets a bonus; none in story mode", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    state.team = [mon(4, 10, 1, 0), mon(25, 10, 1, 0)]; // Fire 1, Electric 1
    const t = { fire: __t.towerTraitBonus(["Fire"]), water: __t.towerTraitBonus(["Water"]) };
    state.isEndlessMode = false; t.story = __t.towerTraitBonus(["Fire"]);
    return t;
  });
  check(r.fire > r.water && r.story === 0, JSON.stringify(r));
});

test("Carry: relics that power the carry's types beat ones for the rest of the team", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(6, 20, 1, 0); carry._isStarter = true; // Charizard Fire/Flying carry
    state.team = [carry, mon(4, 12, 1, 0), mon(77, 12, 1, 0), mon(120, 12, 1, 0)]; // 3 Fire, 1 Water... carry is Fire/Flying
    const v = id => __t.relicValue(PASSIVE_ITEM_POOL.find(p => p.id === id));
    const a = { carry: __t.towerCarry().name, sky: v("flying_speed"), fire: v("fire_start_atk") };
    carry._isStarter = false; state.team = [mon(8, 25, 1, 0), mon(16, 10, 1, 0)]; // Wartortle carries, a weak Pidgey
    a.carry2 = __t.towerCarry().name; a.sky2 = v("flying_speed");
    return a;
  });
  check(r.carry === "Charizard" && r.sky > 2 && r.fire > 2 && r.carry2 === "Wartortle" && r.sky2 < 1.5, JSON.stringify(r));
});

test("Carry: a catch sharing the carry's type scores higher", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(6, 20, 1, 0); carry._isStarter = true; state.team = [carry, mon(25, 10, 1, 0)];
    return { flying: __t.towerTraitBonus(["Flying"]), water: __t.towerTraitBonus(["Water"]) };
  });
  check(r.flying > r.water, JSON.stringify(r));
});

test("Relics tuned on real carry-build fights: Power Bracer first; Hard Stone (x3) as good as Big Root; Muscle Band above both", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(74, 20, 1, 0); carry._isStarter = true; state.team = [carry]; // Geodude: Rock carry
    const v = id => __t.relicValue(PASSIVE_ITEM_POOL.find(p => p.id === id));
    return { bracer: v("power_bracer"), root: v("lifesteal"), band: v("crit_boost"), stone: v("def_onhit_all") };
  });
  check(r.bracer > r.band && r.band > r.stone && Math.abs(r.stone - r.root) < 0.2, JSON.stringify(r));
});

test("Starting relics: Aerodactyl (ATK 105, DEF 65) takes Flying Memory, not Relic Statue; Onix (DEF 160) wants Relic Statue", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const v = id => __t.relicValue(PASSIVE_ITEM_POOL.find(p => p.id === id));
    const a = mon(142, 5, 1, 0); a._isStarter = true; state.team = [a];
    const out = { aStatue: v("st_relic_statue"), aMemory: v("st_flying_memory"), aCharti: v("st_charti_berry") };
    const o = mon(95, 5, 1, 0); o._isStarter = true; state.team = [o];
    out.oStatue = v("st_relic_statue"); out.oMemory = v("st_flying_memory");
    return out;
  });
  check(r.aMemory > r.aCharti && r.aCharti > r.aStatue && r.aStatue < 0.5 && r.oStatue > 3 && r.oStatue > r.oMemory, JSON.stringify(r));
});

test("Catch cards: reads the game's trait line under each card (wrapped or flat layout)", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const scr = document.createElement("div"); scr.id = "catch-screen"; document.body.appendChild(scr);
    // wrapped: <div><card/><div>traits</div><button>Reroll</button></div>
    const wrap = document.createElement("div");
    wrap.innerHTML = '<div class="poke-card">Pidgey</div><div class="traits"><div>1/2 NORMAL +25% max HP</div><div>2/4 FLYING T1 ▲ NEW +1 Speed at start</div></div><button>Reroll</button>';
    scr.appendChild(wrap);
    // flat: cards and trait lines side by side
    const flat = document.createElement("div");
    flat.innerHTML = '<div class="poke-card" id="a">Magnemite</div><div>1/2 ELECTRIC 20% attack again 1/2 STEEL -15% damage taken</div><button>Reroll</button><div class="poke-card" id="b">Nidoran</div><div>1/2 POISON +1 poison on hit</div>';
    scr.appendChild(flat);
    const a = __t.cardTraitInfo(wrap.querySelector(".poke-card")), b = __t.cardTraitInfo(flat.querySelector("#a")), c = __t.cardTraitInfo(flat.querySelector("#b"));
    const carry = mon(7, 6, 1, 0); carry._isStarter = true; state.team = [carry]; // slow carry: Flying matters
    return { a, b, c, pidgey: __t.towerTraitBonus(["Normal", "Flying"], a), magnemite: __t.towerTraitBonus(["Electric", "Steel"], b) };
  });
  const ok = r.a.length === 2 && r.a[1].type === "Flying" && r.a[1].isNew && r.a[1].tier === 1 && r.b.length === 2 && r.b[0].type === "Electric" && !r.b[0].isNew && r.c.length === 1 && r.pidgey > r.magnemite;
  check(ok, JSON.stringify(r));
});

test("Catch reroll: rerolls the weak cards (never the best), then catches the best offer", async (page, check) => {
  await tower(page);
  await page.evaluate(() => {
    const carry = mon(142, 12, 1, 0); carry._isStarter = true; state.team = [carry];
    state.currentNode = { id: "n1_0" }; state.runSeed = 7;
    document.getElementById("catch-screen")?.remove();
    const scr = document.createElement("div"); scr.id = "catch-screen"; document.body.appendChild(scr);
    window.log = []; window.caught = null;
    // each slot rerolls through a list of species
    const next = { 0: [16, 6], 1: [88, 65], 2: [74, 95] };
    const card = (slot, id) => {
      const w = document.createElement("div"); w.className = "slot";
      const d = window.__POKEDEX__[id];
      w.innerHTML = `<div class="poke-card" style="cursor:pointer"><div class="poke-name">${d.name}</div><div class="poke-level">Lv. 12</div><div class="poke-types">${d.types.map(x => `<span class="type-badge">${x}</span>`).join("")}</div></div><div>1/2 ${d.types[0].toUpperCase()} something</div><button class="reroll">Reroll</button>`;
      w.querySelector(".poke-card").onclick = () => { window.caught = d.name; };
      w.querySelector("button").onclick = () => { const n = next[slot].shift(); window.log.push(`${d.name}->${n ? window.__POKEDEX__[n].name : "none"}`); if (n) w.replaceWith(card(slot, n)); else w.querySelector("button").disabled = true; };
      return w;
    };
    [[0, 25], [1, 7], [2, 92]].forEach(([s, id]) => scr.appendChild(card(s, id)));
    const skip = document.createElement("button"); skip.textContent = "Skip (flee)"; scr.appendChild(skip);
    window._currentScreenId = "catch-screen";
    window.__bt = __t.createBot(); window.__bt.start();
  });
  await page.waitForTimeout(12000);
  const r = await page.evaluate(() => ({ log: window.log, caught: window.caught, dec: window.__bt.decisions().map(d => `${d.kind}:${d.chose}`) }));
  check(r.log.length >= 2 && !!r.caught && r.log.every(x => !x.startsWith(r.caught)) && r.dec.filter(x => x.startsWith("reroll")).length === r.log.length && r.dec.includes(`catch:${r.caught}`), JSON.stringify(r));
});

test("Trait weights: with a slow carry a Flying tier beats a Steel tier; a Flying tier is worth more when Flying Gem is waiting on it", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(7, 12, 1, 0); carry._isStarter = true; state.team = [carry, mon(16, 10, 1, 0), mon(81, 10, 1, 0)]; // slow Squirtle carry
    const fly = [{ type: "Flying", have: 2, next: 4, tier: 1, isNew: true }], steel = [{ type: "Steel", have: 2, next: 4, tier: 1, isNew: true }];
    const a = { fly: __t.towerTraitBonus(["Flying"], fly), steel: __t.towerTraitBonus(["Steel"], steel) };
    state.passives = [{ id: "st_flying_gem" }]; a.flyGem = __t.towerTraitBonus(["Flying"], fly);
    return a;
  });
  check(r.fly > r.steel && r.flyGem > r.fly, JSON.stringify(r));
});

test("Trait weights tuned on real carry-build fights: Normal and Steel above Water; Flying still counts little for a fast carry", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(142, 12, 1, 0); carry._isStarter = true; state.team = [carry, mon(16, 10, 1, 0)]; state.passives = [];
    const b = t => __t.towerTraitBonus([t], [{ type: t, have: 2, next: 4, tier: 1, isNew: true }]);
    return Object.fromEntries(["Water", "Normal", "Steel", "Poison", "Fighting", "Flying"].map(t => [t, b(t)]));
  });
  check(r.Normal > r.Water && r.Steel > r.Water && r.Fighting > r.Water && r.Flying < Math.min(r.Water, r.Normal, r.Steel), JSON.stringify(r));
});

test("Pokedex: a species never caught gets a catch bonus (game's Pokedex first, else the bot's own record)", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    localStorage.removeItem("pokelikeBotDexSeen"); localStorage.removeItem("pokelikeBotDexBonus");
    const carry = mon(142, 12, 1, 0); carry._isStarter = true; state.team = [carry, mon(16, 10, 1, 0)];
    const own = { pidgey: __t.dexIsNew(16), pikachu: __t.dexIsNew(25) };
    window._isDexCaught = id => id === 25;
    const game = { pidgey: __t.dexIsNew(16), pikachu: __t.dexIsNew(25) };
    delete window._isDexCaught;
    const base = { score: 1 }, card = { types: [], traitInfo: [] };
    const bonus = __t.catchTotal(base, { ...card, newDex: true }) - __t.catchTotal(base, card);
    localStorage.setItem("pokelikeBotDexBonus", "0"); const off = __t.catchTotal(base, { ...card, newDex: true }) - __t.catchTotal(base, card);
    localStorage.removeItem("pokelikeBotDexBonus");
    return { own, game, bonus, off };
  });
  check(!r.own.pidgey && r.own.pikachu && r.game.pidgey && !r.game.pikachu && r.bonus > 0.5 && r.off === 0, JSON.stringify(r));
});

test("Shinies: with a good carry a shiny member is kept (worth more), not with a weak or under-levelled carry", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const shiny = mon(16, 20, 1, 0); shiny.isShiny = true;
    const set = (carry) => { carry._isStarter = true; state.team = [carry, shiny, mon(81, 20, 1, 0)]; };
    const diff = () => __t.keepValue(1) - (() => { shiny.isShiny = false; const v = __t.keepValue(1); shiny.isShiny = true; return v; })();
    set(mon(142, 30, 1, 0)); const good = diff();      // Aerodactyl L30
    set(mon(142, 15, 1, 0)); const low = diff();       // Aerodactyl below the team
    set(mon(7, 30, 1, 0)); const weak = diff();        // Squirtle carry
    return { good, low, weak };
  });
  check(r.good >= 2 && r.low === 0 && r.weak === 0, JSON.stringify(r));
});

test("Passive relics: worth more the higher the passive, some when one catch away, little without it", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(142, 20, 1, 0); carry._isStarter = true; state.passives = [];
    const v = team => { state.team = [carry, ...team]; return __t.relicValue({ id: "poison_double" }); };
    return { none: v([mon(16, 20, 1, 0)]), one: v([mon(1, 20, 1, 0)]), t1: v([mon(1, 20, 1, 0), mon(1, 20, 1, 0)]),
      t2: v([mon(1, 20, 1, 0), mon(1, 20, 1, 0), mon(1, 20, 1, 0), mon(1, 20, 1, 0)]) };
  });
  check(r.none < r.one && r.one < r.t1 && r.t1 < r.t2, JSON.stringify(r));
});

test("Rare Candy: in the tower it always goes to the carry, even when a fresh low-level catch would gain more", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(async () => {
    const carry = mon(142, 90, 1, 0); carry._isStarter = true; state.team = [mon(16, 5, 1, 0), carry];
    window.USABLE_ITEM_POOL = [{ id: "rare_candy", name: "Rare Candy" }];
    window.clicks = [];
    const modal = document.createElement("div"); modal.className = "game-modal";
    modal.innerHTML = '<div><div class="equip-item-name">Rare Candy</div></div>'
      + state.team.map(m => `<div class="row"><span>${m.name}</span><button data-n="${m.name}">Use</button></div>`).join("") + '<button>Cancel</button>';
    document.body.appendChild(modal);
    modal.querySelectorAll("button").forEach(b => b.addEventListener("click", () => window.clicks.push(b.dataset.n || b.textContent)));
    window.__bt = __t.createBot(); window.__bt.start();
    await new Promise(res => setTimeout(res, 3000));
    window.__bt.stop && window.__bt.stop();
    modal.remove(); delete window.USABLE_ITEM_POOL;
    return window.clicks;
  });
  check(r[0] === "Aerodactyl", JSON.stringify(r));
});

test("Item pairings: Scope Lens with Dark + crit relics, Quick Claw with the Flying passive, Lagging Tail with Speed relics", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const b = window.__pokelikeBrain;
    const carry = mon(142, 30, 1, 0); carry._isStarter = true;
    state.team = [carry, mon(81, 30, 1, 0)]; state.passives = [];
    const plain = __t.itemSynergies();
    const lens0 = b.heldEffect("scope_lens", { syn: plain }).off;
    state.passives = [{ id: "crit_boost" }, { id: "speed_start" }, { id: "lead_speed" }];
    const s = __t.itemSynergies();
    const lens1 = b.heldEffect("scope_lens", { syn: s }).off;
    const claw0 = b.heldEffect("quick_claw", { slower: 1 }), claw1 = b.heldEffect("quick_claw", { slower: 1, syn: s });
    const tail = b.heldEffect("lagging_tail", { syn: s });
    state.passives = [];
    return { plain, s, lens0, lens1, claw0: claw0.off, claw1: claw1.off, tailOff: tail.off, tailDef: tail.def };
  });
  check(Object.keys(r.plain).every(k => r.plain[k] === 1) && r.lens1 > r.lens0 && r.claw1 < r.claw0 && r.tailOff < 1.2 && r.tailDef === 0.6, JSON.stringify(r));
});

test("Rare Candy reward: in the tower it is rated on the carry, not on a fresh low-level catch", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(142, 60, 1, 0); carry._isStarter = true; state.team = [mon(16, 5, 1, 0), carry];
    const rows = [{ idx: 0, level: 5, weight: 1 }, { idx: 1, level: 60, weight: 1 }];
    const b = window.__pokelikeBrain;
    return { all: b.scoreItem("rare_candy", rows, {}).holder, carry: b.scoreItem("rare_candy", __t.itemRowsFor("rare_candy", rows), {}).holder,
      tm: __t.itemRowsFor("tm_normal", rows).length };
  });
  check(r.all === 0 && r.carry === 1 && r.tm === 2, JSON.stringify(r));
});

test("Simulation counts held items: a foe's Wide Lens lowers our margin, our own Wide Lens raises it", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(142, 20, 1, 0); carry._isStarter = true; state.team = [carry]; state.passives = [];
    const f = () => { const x = foe(65, 20); return { ...x, baseStats: __POKEDEX__[65].baseStats, types: __POKEDEX__[65].types }; };
    const base = __t.simOnce([f()], true, [0]).margin;
    const foeLens = __t.simOnce([{ ...f(), heldItem: { id: "wide_lens" } }], true, [0]).margin;
    const g = () => ({ ...f(), level: 26 }); const hard = __t.simOnce([g()], true, [0]).margin;
    carry.heldItem = { id: "wide_lens" }; const ourLens = __t.simOnce([g()], true, [0]).margin - hard; carry.heldItem = null;
    return { base, foeLens, ourLens };
  });
  check(r.foeLens < r.base && r.ourLens > 0, JSON.stringify(r));
});

test("Boss passives: six Electric foes get Electric level 3 and hit harder; Steel, Fairy, Normal, Flying work as described", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const foes = [1, 2, 3, 4, 5, 6].map(() => ({ types: ["Electric"] }));
    const t = __t.foeTraitTiers(foes), m = __t.traitMods(t), none = __t.traitMods({});
    const x = __t.traitMods({ Steel: 2, Fairy: 1, Normal: 2, Flying: 1, Ground: 1 });
    return { t, off: m.off, none, x };
  });
  check(r.t.Electric === 3 && r.off > 1.5 && r.none.off === 1 && r.none.def === 1 && r.x.def > 1.4 && r.x.foeOff < 1 && r.x.hp === 1.5 && r.x.spd > 1 && r.x.foeSpd < 1, JSON.stringify(r));
});

test("dumpBattleCode: saves battle functions with obfuscated text lookups resolved, plus the constants they use", async (page, check) => {
  const r = await page.evaluate(async () => {
    const sc = document.createElement("script");
    sc.textContent = `function vbQ(n){const t=['speciesId','level','power'];return t[n-0x1f4];}
      const DMG_TABLE_X = { mult: 2 };
      function calcDamageFake(p){const q=vbQ,w=q(0x1f6);return p[q(0x1f4)]*p[q(0x1f5)]*DMG_TABLE_X.mult*w.length;}
      function renderBattleHud(){return 1;}`;
    document.head.appendChild(sc);
    let text = "";
    const orig = URL.createObjectURL; URL.createObjectURL = b => { b.text().then(t => { text = t; }); return "blob:x"; };
    const res = window.__pokelikeBot.dumpBattleCode();
    await new Promise(r => setTimeout(r, 200));
    URL.createObjectURL = orig;
    return { res, has: text.includes('p.speciesId*p.level') && text.includes('w="power"'), konst: text.includes("const DMG_TABLE_X = {"), ui: text.includes("renderBattleHud"), vbq: text.includes("===== vbQ") };
  });
  check(r.has && r.konst && !r.ui && r.res.decoders >= 1, JSON.stringify(r));
});

test("dumpGameCode: the whole game for the simulator: map and UI functions too, plus the Pokedex", async (page, check) => {
  const r = await page.evaluate(async () => {
    const sc = document.createElement("script");
    sc.textContent = `function generateMapFake(n){return { nodes: n };} function renderMapFake(){return 2;}`;
    document.head.appendChild(sc);
    let text = "";
    const orig = URL.createObjectURL; URL.createObjectURL = b => { b.text().then(t => { text = t; }); return "blob:x"; };
    window.__pokelikeBot.dumpGameCode();
    await new Promise(r => setTimeout(r, 300));
    URL.createObjectURL = orig;
    return { map: text.includes("generateMapFake"), ui: text.includes("renderMapFake"), dex: text.includes("window.__POKEDEX__ = {") };
  });
  check(r.map && r.ui && r.dex, JSON.stringify(r));
});

test("Game engine: fights run on copies with the run's random generator put back; boss passives as the game sets them", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    let rngState = 12345;
    const fake = {
      getRngSeed: () => rngState, seedRng: s => { rngState = s; },
      buildTraitsConfig: (a, b) => ({ a, b }),
      computeTraitTiers: (team, f = 0) => { const c = {}; for (const m of team) for (const t of m.types || []) c[t] = (c[t] || 0) + 1; const o = {}; for (const k in c) if (Math.floor(c[k] / 2) + f > 0) o[k] = Math.floor(c[k] / 2) + f; return o; },
      runBattle: (p, e, bag, ei, x, cfg) => { p[0].level = 999; p[0].currentHp = 1; e.forEach(m => { m.currentHp = 0; m.maxHp = 10; }); window.__lastCfg = cfg; return { playerWon: true, pTeam: p, eTeam: e }; },
      TRAIT_DESCRIPTIONS: { Fire: [], Electric: [] },
    };
    Object.assign(window, fake);
    const getRngSeed = fake.getRngSeed;
    const carry = mon(142, 30, 1, 0); carry._isStarter = true; state.team = [carry, mon(16, 30, 1, 0)];
    const foes = [{ ...foe(81, 25), baseStats: __POKEDEX__[81].baseStats, types: ["Electric"] }, { ...foe(81, 26), baseStats: __POKEDEX__[81].baseStats, types: ["Electric"] }];
    const g = __t.gameSim(foes, false, [0, 1], { traitBonus: 1 });
    const all = __t.bossTraitTiers(foes, { allTraits: 2 });
    const res = { p: g && g.p, won: g && g.won, alive: g && g.alive, seed: getRngSeed(), origLevel: carry.level, cfgB: window.__lastCfg && window.__lastCfg.b, allFire: all.Fire };
    for (const k of Object.keys(fake)) delete window[k];
    return res;
  });
  check(r.p > 0.9 && r.won && r.alive[0] === 1 && r.seed === 12345 && r.origLevel === 30 && r.cfgB.Electric === 2 && r.allFire === 2, JSON.stringify(r));
});

test("Game engine: when it runs, its result decides the fight order over the bot's own simulation", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    state.isEndlessMode = false;                                   // story: no carry-lead rule
    state.team = [mon(65, 30, 1, 2), mon(7, 30, 1, 0)];            // the bot's sim prefers Alakazam in front
    const foes = [{ ...foe(16, 28), baseStats: __POKEDEX__[16].baseStats, types: __POKEDEX__[16].types }];
    const botLead = __t.bestOrder(foes, true).order[0];
    let seed = 7;
    const fake = { getRngSeed: () => seed, seedRng: s => { seed = s; }, buildTraitsConfig: () => ({}), computeTraitTiers: () => ({}),
      runBattle: (p, e) => { const won = p[0].speciesId === 7; e.forEach(m => { m.currentHp = won ? 0 : 10; m.maxHp = 10; }); return { playerWon: won, pTeam: p, eTeam: e }; } };
    Object.assign(window, fake);
    const best = __t.bestOrder([{ ...foes[0], level: 29 }], true);
    for (const k of Object.keys(fake)) delete window[k];
    return { botLead, gameLead: best.order[0], game: !!best.sim.game, seed };
  });
  check(r.botLead === 0 && r.gameLead === 1 && r.game && r.seed === 7, JSON.stringify(r));
});

test("Relics measured with the game engine: in-fight relics scaled against Power Bracer, run-long ones keep the hand value", async (page, check) => {
  await tower(page, { mapIdx: 1 });
  const r = await page.evaluate(() => {
    const carry = mon(142, 30, 1, 0); carry._isStarter = true; state.team = [carry, mon(16, 30, 1, 0)]; state.passives = [];
    const BONUS = { power_bracer: 0.2, test_hit: 0.1, test_bad: -0.1 };
    let seed = 99;
    const fake = { getRngSeed: () => seed, seedRng: s => { seed = s; }, buildTraitsConfig: () => ({}), computeTraitTiers: () => ({}),
      runBattle: (p, e, bag, ei, x, cfg, rel) => {
        const b = (rel || []).reduce((t, q) => t + (BONUS[q.id] || 0), 0);
        e.forEach(m => { m.maxHp = 100; m.currentHp = Math.round(100 * (0.6 - b)); });
        return { playerWon: false, pTeam: p, eTeam: e };
      } };
    Object.assign(window, fake);
    const hit = __t.relicPickValue({ id: "test_hit", name: "Hit", desc: "Your Pokemon hit harder." });
    const bad = __t.relicMeasured({ id: "test_bad", name: "Bad", desc: "Worse." });
    const exp = __t.relicPickValue({ id: "exp_share", name: "Exp. Share", desc: "After each fight..." });
    state.passives = [{ id: "test_hit", name: "Hit", desc: "x" }];
    const owned = __t.relicMeasured({ id: "test_hit", name: "Hit", desc: "x" });
    for (const k of Object.keys(fake)) delete window[k];
    state.passives = [];
    return { hit, bad, exp, owned, seed };
  });
  check(Math.abs(r.hit.m - 2.25) < 0.01 && r.bad < 0 && r.exp.m === null && Math.abs(r.owned - 2.25) < 0.01 && r.seed === 99, JSON.stringify(r));
});

test("Passive weights measured with the game engine: one more level of each passive vs Power Bracer; Bug not measured", async (page, check) => {
  await tower(page, { mapIdx: 1 });
  const r = await page.evaluate(() => {
    const carry = mon(142, 31, 1, 0); carry._isStarter = true; state.team = [carry, mon(81, 31, 1, 0)]; state.passives = [];
    let seed = 5;
    const fake = { getRngSeed: () => seed, seedRng: s => { seed = s; }, computeTraitTiers: () => ({}),
      buildTraitsConfig: (a) => ({ a }),
      runBattle: (p, e, bag, ei, x, cfg, rel) => {
        const b = (rel || []).some(q => q.id === "power_bracer") ? 0.2 : 0;
        const fire = 0.3 * ((cfg.a || {}).Fire || 0);
        e.forEach(m => { m.maxHp = 100; m.currentHp = Math.round(100 * (0.7 - b - fire)); });
        return { playerWon: false, pTeam: p, eTeam: e };
      } };
    Object.assign(window, fake);
    const out = { fire: __t.passiveMeasured("Fire"), elec: __t.passiveMeasured("Electric"), bug: __t.passiveMeasured("Bug"), wFire: __t.traitW("Fire"), wElec: __t.traitW("Electric") };
    for (const k of Object.keys(fake)) delete window[k];
    out.seed = seed;
    return out;
  });
  check(Math.abs(r.fire - 2.25) < 0.01 && r.elec === 0.1 && r.bug === null && r.wFire > r.wElec && r.seed === 5, JSON.stringify(r));
});

test("Engine level curve and stressed measurement: more levels raise the boss chance; an easy boss is played higher for relics", async (page, check) => {
  await tower(page, { mapIdx: 1 });
  const r = await page.evaluate(() => {
    const carry = mon(142, 33, 1, 0); carry._isStarter = true; state.team = [carry, mon(81, 33, 1, 0)]; state.passives = [];
    let seed = 5, n = 0;
    const fake = { getRngSeed: () => seed, seedRng: s => { seed = s; }, computeTraitTiers: () => ({}),
      buildTraitsConfig: (a) => ({ a }),
      // Win share depends on our level minus theirs (+6 with Power Bracer); the seed spreads the runs.
      runBattle: (p, e, bag, ei, x, cfg, rel) => {
        n++;
        const gap = Math.min(...p.map(m => m.level)) - Math.max(...e.map(m => m.level)) + ((rel || []).some(q => q.id === "power_bracer") ? 6 : 0);
        const u = (seed % 1000) / 1000;
        const won = u < 1 / (1 + Math.exp(-gap / 3));
        e.forEach(m => { m.currentHp = won ? 0 : m.maxHp; });
        return { playerWon: won, pTeam: p, eTeam: e };
      } };
    Object.assign(window, fake);
    const shifted = __t.shiftLevel(state.team[0], 10);
    const low = mon(142, 12, 1, 0); low._isStarter = true; const keep = state.team; state.team = [low, mon(81, 12, 1, 0)];
    const curve = __t.engineBossCurve();
    const at = [0, 7, 30].map(l => __t.curveAt(curve, l));
    state.team = keep;
    const relic = __t.relicMeasured({ id: "lifesteal" });
    const bracer = __t.relicMeasured({ id: "power_bracer" });
    for (const k of Object.keys(fake)) delete window[k];
    return { curve, at, shiftedLv: shifted.level, shiftedHp: [state.team[0].maxHp, shifted.maxHp], bracer, relic, seed, n, foes: __t.nextGym().team.map(f => f.level) };
  });
  const rising = r.curve && r.curve.length >= 3 && r.curve[r.curve.length - 1][1] > r.curve[0][1] + 0.3;
  check(rising && r.at[1] >= r.at[0] && r.shiftedLv === 43 && r.shiftedHp[1] > r.shiftedHp[0] && Math.abs(r.bracer - 4.5) < 0.01 && r.seed === 5, JSON.stringify(r));
});

test("Route uses the engine level curve: far behind a boss that levels beat, trainers come before catches", async (page, check) => {
  await tower(page, { mapIdx: 1 });
  const r = await page.evaluate(() => {
    const carry = mon(142, 13, 1, 0); carry._isStarter = true; state.team = [carry, mon(81, 13, 1, 0), mon(7, 13, 1, 0)]; state.passives = [];
    let seed = 5;
    const fake = { getRngSeed: () => seed, seedRng: s => { seed = s; }, computeTraitTiers: () => ({}), buildTraitsConfig: (a) => ({ a }),
      runBattle: (p, e) => {
        const gap = Math.min(...p.map(m => m.level)) - Math.max(...e.map(m => m.level));
        const won = (seed % 1000) / 1000 < 1 / (1 + Math.exp(-gap / 2));
        e.forEach(m => { m.currentHp = won ? 0 : m.maxHp; });
        return { playerWon: won, pTeam: p, eTeam: e };
      } };
    Object.assign(window, fake);
    buildMap([["catch", "catch", "catch"], ["trainer:Scientist@4", "trainer:Scientist@4", "trainer:Scientist@4", "pokecenter"]]);
    const out = pick();
    { const b = __pokelikeBrain, ctx = __t.decisionContext(b); out.P = (({ death, carry, perLevel, perMember, perTier, perHp }) => ({ death, carry, perLevel, perMember, perTier, perHp }))(b.planParams(ctx)); out.hpSlopeCtx = [ctx.pBoss, ctx.pBossHealed]; out.plan = Object.values(__t.planRoute(b, ctx, getAccessibleNodes()) || {}).map(x => ({ u: x.u, h: x.h, members: x.members, tiers: x.tiers, pBoss: x.pBoss, surv: x.surv, lv: x.lv, bias: x.bias, path: x.path.join('>') })); }
    out.dl = __pokelikeBrain.planParams(__t.decisionContext(__pokelikeBrain)).expected("trainer").dLevel;
    out.curve = __t.engineBossCurve();
    for (const k of Object.keys(fake)) delete window[k];
    return out;
  });
  check(r.type === "trainer" && r.curve && r.curve.length > 2, `picked ${r.type} dl=${r.dl} P=${JSON.stringify(r.P)} ctx=${r.hpSlopeCtx} ${JSON.stringify(r.plan)} ${JSON.stringify(r.curve)}\n${r.log}`);
});

test("Collecting only on cleared stages: no Pokedex or shiny bonus on the first stage not yet beaten", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    window.getMaxTowerStageCleared = () => 3;
    const at = st => { endlessState.stageNumber = st; return { c: __t.collectStage(), dex: __t.dexBonus(), shiny: __t.shinyBonus() }; };
    const out = { s3: at(3), s4: at(4) };
    state.passives = [{ id: "shiny_dmg" }]; out.s4relic = at(4).shiny; state.passives = [];
    delete window.getMaxTowerStageCleared;
    return out;
  });
  check(r.s3.c && r.s3.dex > 0 && r.s3.shiny === 1 && !r.s4.c && r.s4.dex === 0 && r.s4.shiny === 0 && r.s4relic === 1, JSON.stringify(r));
});

test("Catches played on the game engine: card added (or in a member's place) in its evolved form, vs the next and last boss", async (page, check) => {
  await tower(page, { mapIdx: 0 });
  const r = await page.evaluate(() => {
    const carry = mon(142, 20, 1, 1); carry._isStarter = true; state.team = [carry, mon(74, 20, 1, 1)]; state.passives = [];
    let seed = 5;
    const pow = arr => arr.reduce((t, m) => t + (m.baseStats.special + m.baseStats.atk + m.baseStats.hp) * m.level, 0);
    const fake = { getRngSeed: () => seed, seedRng: s => { seed = s; }, computeTraitTiers: () => ({}), buildTraitsConfig: (a) => ({ a }),
      resolveEvoForLevel: (id, l) => (id === 25 && l >= 30 ? 26 : id),
      runBattle: (p, e, bag, ei, x, cfg, rel) => {
        const u = (seed % 1000) / 1000, bonus = (rel || []).some(q => q.id === "power_bracer") ? 1.3 : 1;
        const won = pow(p) * bonus * (0.7 + 0.6 * u) > pow(e);
        e.forEach(m => { m.maxHp = m.maxHp || 100; m.currentHp = won ? 0 : m.maxHp; }); p.forEach(m => { if (!won) m.currentHp = 0; });
        return { playerWon: won, pTeam: p, eTeam: e };
      } };
    Object.assign(window, fake);
    const pika = { id: 25, name: "Pikachu", level: 20, types: ["Electric"] }, pidgey = { id: 16, name: "Pidgey", level: 20, types: ["Normal", "Flying"] };
    const out = {
      evo: [__t.catchCandidate(pika, 20).speciesId, __t.catchCandidate(pika, 35).speciesId],
      pika: __t.catchMeasured(pika), pidgey: __t.catchMeasured(pidgey), swap: __t.catchMeasured(pidgey, 1),
      bosses: __t.catchMeasureContext()?.list.map(c => [c.name, c.add, c.w]),
      blend: __t.catchPickValue(1, pika)
    };
    for (const k of Object.keys(fake)) delete window[k];
    out.seed = seed;
    return out;
  });
  check(r.evo[0] === 25 && r.evo[1] === 26 && r.pika != null && r.pidgey != null && r.pika > r.pidgey && r.swap < r.pidgey && r.bosses && r.bosses.length === 2
    && Math.abs(r.blend.v - (0.5 * 1 + 0.5 * r.pika)) < 1e-9 && r.seed === 5, JSON.stringify(r));
});

test("Real fights: Wise Glasses ranks with Power Bracer, Power Herb far below it (x0.45); Sun Stone grows with boost sources", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(142, 12, 1, 0); carry._isStarter = true; state.team = [carry]; state.passives = [];
    const v = id => __t.relicValue({ id });
    const a = { herb: v("onhit_ramp"), glasses: v("eot_atk"), shell: v("def_onhit_all"), sun0: v("st_sun_stone") };
    state.passives = [{ id: "onhit_ramp" }, { id: "eot_atk" }, { id: "rand_boost" }]; a.sun3 = v("st_sun_stone");
    return a;
  });
  check(r.glasses >= 4.5 && r.herb < 2.5 && r.shell > r.herb && r.sun3 > r.sun0 + 1, JSON.stringify(r));
});

test("Tower learning: relics from runs that beat more bosses get a bonus, ones from short runs a penalty", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    localStorage.removeItem("pokelikeBotTowerLearn");
    const carry = mon(142, 12, 1, 0); carry._isStarter = true; state.team = [carry];
    const before = __t.relicValue({ id: "power_bracer" });
    const play = (seed, relic, bosses) => {
      state.runSeed = seed; state.passives = [{ id: relic }];
      __t.towerLearnTrack();
      window.__pokelikeBotFights = Array.from({ length: bosses }, () => ({ run: seed, tower: { at: "1-1-1" }, boss: true, result: "win" }));
      return __t.towerLearnRecord();
    };
    for (let k = 0; k < 4; k++) { play(100 + k, "power_bracer", 6); play(200 + k, "lifesteal", 1); }
    state.passives = [];
    return { before, bracer: __t.relicValue({ id: "power_bracer" }), root: __t.relicValue({ id: "lifesteal" }), learned: [__t.towerLearned("relics", "power_bracer"), __t.towerLearned("relics", "lifesteal")], again: __t.towerLearnRecord() };
  });
  check(r.bracer > r.before && r.root < 3.6 && r.learned[0] > 0 && r.learned[1] < 0 && r.again === null, JSON.stringify(r));
});

test("Tower restart: from the tower menu it clicks Normal, the Kanto stage, then Enter Tower - never Hardcore", async (page, check) => {
  await page.evaluate(() => {
    document.querySelectorAll("#catch-screen").forEach(e => e.remove());
    localStorage.setItem("pokelikeBotMode", "tower");
    window._currentScreenId = null; window.clicks = [];
    const menu = document.createElement("div"); menu.id = "tower-menu"; document.body.appendChild(menu);
    const add = (tag, id, text, cls = "") => { const e = document.createElement(tag); if (id) e.id = id; e.className = cls; e.textContent = text;
      e.style.cursor = "pointer"; e.addEventListener("click", () => { window.clicks.push(id || text.split(" ")[0]);
        if (id === "btn-tower-normal") e.className += " active"; }); menu.appendChild(e); return e; };
    add("button", "btn-tower-normal", "NORMAL"); add("button", "btn-tower-hardcore", "HARDCORE");
    const sec = add("div", "", "Main Towers", "tower-section"); sec.style.cursor = "auto";
    add("div", "", "KANTO GEN 1 Clears 3", "tower-card"); add("div", "", "JOHTO GEN 2 Clears 1", "tower-card");
    add("button", "btn-endless-run", "Enter Tower");
    window.__bt = __t.createBot(); window.__bt.start();
  });
  await page.waitForTimeout(5000);
  const r = await page.evaluate(() => { window.__bt.stop && window.__bt.stop(); return window.clicks; });
  check(r[0] === "btn-tower-normal" && r.includes("KANTO") && r.includes("btn-endless-run") && !r.includes("btn-tower-hardcore") && !r.includes("JOHTO")
    && r.indexOf("KANTO") < r.indexOf("btn-endless-run"), JSON.stringify(r));
});

test("Shiny: a shiny catch card is read as shiny (class, sprite or star) and a plain one is not", async (page, check) => {
  const r = await page.evaluate(() => {
    const mk = html => { const d = document.createElement("div"); d.className = "poke-card"; d.innerHTML = html; document.body.appendChild(d); return d; };
    return [
      __t.cardIsShiny(mk(`<img class="poke-sprite" src="img/sprites/pokemon/shiny/16.png"><div class="poke-name">Pidgey</div>`)),
      __t.cardIsShiny(mk(`<div class="poke-name">Pidgey ★</div>`)),
      __t.cardIsShiny(mk(`<span class="shiny-badge"></span><div class="poke-name">Pidgey</div>`)),
      __t.cardIsShiny(mk(`<img src="img/sprites/pokemon/16.png"><div class="poke-name">Pidgey</div>`)),
    ];
  });
  check(r.join(",") === "true,true,true,false", r.join(","));
});

test("Catch relic fit: with speed relics (Flying Memory, Sky Plate) fast Raichu gains on slow Kingler; Big Root marks Grass", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(142, 20, 1, 0); carry._isStarter = true; state.team = [carry];
    const card = id => ({ bs: __POKEDEX__[id].baseStats });
    const one = t => [{ type: t, have: 1, next: 2, tier: 0, isNew: false }];
    const plain = { rai: __t.towerTraitBonus(["Electric"], one("Electric"), card(26)), kin: __t.towerTraitBonus(["Water"], one("Water"), card(99)) };
    state.passives = [{ id: "st_flying_memory" }, { id: "flying_speed" }];
    const fast = { rai: __t.towerTraitBonus(["Electric"], one("Electric"), card(26)), kin: __t.towerTraitBonus(["Water"], one("Water"), card(99)) };
    state.passives = [{ id: "lifesteal" }];
    const root = { grass: __t.towerTraitBonus(["Grass"], one("Grass"), card(1)), water: __t.towerTraitBonus(["Water"], one("Water"), card(99)) };
    return { plain, fast, root };
  });
  check(r.fast.rai - r.fast.kin > r.plain.rai - r.plain.kin + 0.2 && r.root.grass > r.root.water, JSON.stringify(r));
});

test("Tower catches: a type that completes a trait tier beats a stronger Pokemon that adds none; story keeps the stronger one", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const carry = mon(142, 20, 1, 0); carry._isStarter = true; state.team = [carry, mon(99, 18, 1, 0)];
    const kin = { types: ["Water"], traitInfo: [{ type: "Water", have: 1, next: 2, tier: 0, isNew: false }] };
    const pid = { types: ["Fire"], traitInfo: [{ type: "Fire", have: 2, next: 2, tier: 1, isNew: true }] };
    const rk = { score: 1.45, carry: 0.8, potential: 0.5 }, rp = { score: -0.6, carry: -0.3, potential: -0.3 };
    const tower = { kin: __t.catchTotal(rk, kin), pid: __t.catchTotal(rp, pid) };
    state.isEndlessMode = false;
    return { tower, story: { kin: __t.catchTotal(rk, kin), pid: __t.catchTotal(rp, pid) } };
  });
  check(r.tower.pid > r.tower.kin && r.story.kin > r.story.pid, JSON.stringify(r));
});

test("Traits by carry fit: Flying (Speed) is worth little to fast Aerodactyl, much more to a slow carry; Fire helps both", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const one = t => [{ type: t, have: 2, next: 2, tier: 1, isNew: true }];
    const run = id => { const c = mon(id, 20, 1, 0); c._isStarter = true; state.team = [c]; return { fly: __t.towerTraitBonus(["Flying"], one("Flying")), fire: __t.towerTraitBonus(["Fire"], one("Fire")) }; };
    return { aero: run(142), slow: run(7) };
  });
  check(r.aero.fly < 0.5 && r.slow.fly > 2 * r.aero.fly && r.aero.fire > r.aero.fly * 3, JSON.stringify(r));
});

test("Tower route: a Move Tutor beats a wild battle while the carry's move can still be upgraded", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const team = () => { const c = mon(142, 20, 1, 0); c._isStarter = true; state.team = [c, mon(16, 20, 1, 1), mon(81, 20, 1, 1), mon(99, 20, 1, 1), mon(7, 20, 1, 1)]; };
    team(); buildMap([["move_tutor", "item", "pokecenter"], ["battle", "item", "pokecenter"]]);
    const weak = pick().path;
    return { weak };
  });
  check(r.weak === 0, JSON.stringify(r));
});

test("Catch nodes in the tower: worth something for traits, less for a second catch on the same path, nothing in story", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    state.team = [mon(142, 20, 1, 0)];
    const t = [__t.towerCatchNodeValue(0), __t.towerCatchNodeValue(1)];
    state.isEndlessMode = false;
    return t.concat(__t.towerCatchNodeValue(0));
  });
  check(r[0] > 0.2 && r[1] < r[0] && r[2] === 0, JSON.stringify(r));
});

test("Catch nodes in the tower: catches already taken on this map lower the next one (re-planning doesn't reset it)", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const c = mon(142, 30, 1, 1); c._isStarter = true;
    state.team = [c, mon(16, 30, 1, 1), mon(81, 30, 1, 1), mon(99, 30, 1, 1), mon(7, 30, 1, 1)];
    buildMap([["trainer:hiker@26", "item", "pokecenter"], ["catch", "item", "pokecenter"]]);
    const fresh = __t.towerCatchNodeValue(0);
    state.map.nodes.x1 = { id: "x1", type: "catch", visited: true }; state.map.nodes.x2 = { id: "x2", type: "catch", visited: true };
    const after2 = __t.towerCatchNodeValue(0);
    return { fresh, after2, path: pick().path };
  });
  check(r.after2 < r.fresh / 3 && r.path === 0, JSON.stringify(r));
});

test("Catch nodes in the tower: behind on levels for the next boss, catches count less (levels first)", async (page, check) => {
  await tower(page, { mapIdx: 2 });                                // next boss Flint L24-26
  const r = await page.evaluate(() => {
    const c = mon(142, 30, 1, 1); c._isStarter = true;
    const team = lvl => { c.level = lvl; state.team = [c, mon(16, lvl, 1, 1), mon(81, lvl, 1, 1)]; };
    team(30); const ahead = [__t.levelNeedFactor(), __t.towerCatchNodeValue(0)];
    team(21); const gap5 = [__t.levelNeedFactor(), __t.towerCatchNodeValue(0)];
    team(10); const far = __t.levelNeedFactor();
    c.level = 10; state.team = [c]; const alone = __t.levelNeedFactor();
    return { ahead, gap5, far, alone };
  });
  check(r.ahead[0] === 1 && Math.abs(r.gap5[0] - 0.6) < 1e-9 && r.gap5[1] < r.ahead[1] && r.far === 0.15 && r.alone === 0.3, JSON.stringify(r));
});

test("Tower lead: the carry leads even with a type disadvantage", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const c = mon(142, 30, 1, 2); c._isStarter = true;            // Aerodactyl (Rock) vs Water foes
    state.team = [mon(99, 30, 1, 2), c, mon(16, 30, 1, 1)];         // Kingler would be the type pick
    const water = [foe(120, 26), foe(121, 28)];
    const even = __t.bestOrder(water, true).order[0];
    state.isEndlessMode = false;                                    // story mode still picks by type
    const story = __t.bestOrder(water, true).order[0];
    return { even, story };
  });
  check(r.even === 1, JSON.stringify(r));
});

test("Tower trainer fights: if the carry would faint leading and another order wins as often with it standing, use that", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const c = mon(142, 20, 1, 1); c._isStarter = true;              // Aerodactyl L20 vs Water L24s: goes down leading
    state.team = [c, mon(99, 45, 1, 2), mon(16, 20, 1, 1)];          // Kingler L45 wins it alone
    const water = [foe(120, 24), foe(121, 25)];
    const boss = __t.bestOrder(water, true, false), trainer = __t.bestOrder(water, true, true);
    return { boss: boss.order[0], trainer: trainer.order[0], aliveLead: boss.sim.alive?.[0], aliveSafe: trainer.sim.alive?.[0], won: trainer.sim.wonShare ?? trainer.sim.won };
  });
  check(r.boss === 0 && r.trainer !== 0 && r.aliveSafe >= 0.5 && (r.won === true || r.won >= 0.9), JSON.stringify(r));
});

test("starters(): ranks the PC starters as carries by their final forms", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const box = document.createElement("div"); box.id = "starter-choices";
    box.innerHTML = ["Squirtle", "Aerodactyl", "Pidgey"].map(n => `<div class="dex-card"><div class="dex-name">${n}</div></div>`).join("");
    document.body.appendChild(box);
    return window.__pokelikeBot.starters().map(x => x.name);
  });
  check(r[0] === "Aerodactyl" && r.length === 3, JSON.stringify(r));
});

test("The tower carry is never offered for a catch swap or a trade", async (page, check) => {
  await tower(page);
  const r = await page.evaluate(() => {
    const c = mon(142, 20, 1, 0); c._isStarter = true;
    state.team = [mon(16, 30, 1, 1), c, mon(81, 30, 1, 1)];
    const tower = state.team.map((_, i) => __t.isCarryAt(i));
    state.isEndlessMode = false;
    return { tower, story: state.team.map((_, i) => __t.isCarryAt(i)) };
  });
  check(r.tower.join() === "false,true,false" && r.story.every(x => !x), JSON.stringify(r));
});

test("Legendary: added with room; with a full team it replaces the weakest member only if it is better, else cancel", async (page, check) => {
  const run1 = async (full, legName = "Mewtwo") => page.evaluate(([full, legName]) => {
    document.querySelectorAll("#swap-screen,#catch-screen").forEach(e => e.remove());
    state.team = full === "strong" ? [mon(6, 40), mon(65, 40), mon(135, 40), mon(94, 40), mon(121, 40), mon(59, 40)]
      : full ? [mon(6, 40), mon(65, 40), mon(135, 40), mon(16, 12), mon(121, 40), mon(59, 40)] : [mon(6, 40), mon(16, 12)];
    state.currentNode = { id: "n5_1", type: "legendary" }; window.clicks = [];
    const scr = document.createElement("div"); scr.id = "swap-screen"; document.body.appendChild(scr);
    const card = (name, tag) => { const c = document.createElement("div"); c.className = "poke-card"; c.style.cursor = "pointer";
      c.innerHTML = `<div class="poke-name">${name}</div>`; c.addEventListener("click", () => window.clicks.push(tag)); return c; };
    const lc = card(legName, "legendary"); lc.innerHTML += `<div class="poke-level">Lv. 40</div>`; scr.appendChild(lc);
    const list = document.createElement("div"); list.id = "swap-choices"; scr.appendChild(list);
    state.team.forEach(m => list.appendChild(card(m.name, "member:" + m.name)));
    if (!full) { const add = document.createElement("button"); add.textContent = "Add to team"; add.addEventListener("click", () => window.clicks.push("add")); scr.appendChild(add); }
    const cancel = document.createElement("button"); cancel.id = "btn-cancel-swap"; cancel.textContent = "Cancel"; cancel.addEventListener("click", () => window.clicks.push("cancel")); scr.appendChild(cancel);
    window._currentScreenId = "swap-screen";
    window.__bt = __t.createBot(); window.__bt.start();
  }, [full, legName]);
  await run1(false); await page.waitForTimeout(2500);
  const a = await page.evaluate(() => { window.__bt.stop(); return window.clicks; });
  await run1(true); await page.waitForTimeout(2500);
  const b = await page.evaluate(() => { window.__bt.stop(); return window.clicks; });
  await run1("strong", "Pidgeotto"); await page.waitForTimeout(2500);
  const c = await page.evaluate(() => { window.__bt.stop(); return window.clicks; });
  check(a[0] === "add" && !a.includes("cancel") && b[0] === "member:Pidgey" && !b.includes("cancel") && c[0] === "cancel", JSON.stringify({ a, b, c }));
});

run();
