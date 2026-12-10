const store = {};
globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
const B = require(require("path").join(__dirname, "..", "bot_brain.js"));
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exitCode = 1; } else console.log("ok  ", m); };
// Standard type chart (attacker -> defender), only non-1 entries.
const C = {
  Normal: { Rock: .5, Ghost: 0, Steel: .5 }, Fire: { Fire: .5, Water: .5, Grass: 2, Ice: 2, Bug: 2, Rock: .5, Dragon: .5, Steel: 2 },
  Water: { Fire: 2, Water: .5, Grass: .5, Ground: 2, Rock: 2, Dragon: .5 }, Electric: { Water: 2, Electric: .5, Grass: .5, Ground: 0, Flying: 2, Dragon: .5 },
  Grass: { Fire: .5, Water: 2, Grass: .5, Poison: .5, Ground: 2, Flying: .5, Bug: .5, Rock: 2, Dragon: .5, Steel: .5 },
  Ice: { Fire: .5, Water: .5, Grass: 2, Ice: .5, Ground: 2, Flying: 2, Dragon: 2, Steel: .5 }, Fighting: { Normal: 2, Ice: 2, Poison: .5, Flying: .5, Psychic: .5, Bug: .5, Rock: 2, Ghost: 0, Dark: 2, Steel: 2 },
  Poison: { Grass: 2, Poison: .5, Ground: .5, Rock: .5, Ghost: .5, Steel: 0 }, Ground: { Fire: 2, Electric: 2, Grass: .5, Poison: 2, Flying: 0, Bug: .5, Rock: 2, Steel: 2 },
  Flying: { Electric: .5, Grass: 2, Fighting: 2, Bug: 2, Rock: .5, Steel: .5 }, Psychic: { Fighting: 2, Poison: 2, Psychic: .5, Dark: 0, Steel: .5 },
  Bug: { Fire: .5, Grass: 2, Fighting: .5, Poison: .5, Flying: .5, Psychic: 2, Ghost: .5, Dark: 2, Steel: .5 }, Rock: { Fire: 2, Ice: 2, Fighting: .5, Ground: .5, Flying: 2, Bug: 2, Steel: .5 },
  Ghost: { Normal: 0, Psychic: 2, Ghost: 2, Dark: .5 }, Dragon: { Dragon: 2, Steel: .5 }
};
const tm = (a, d) => (C[a] && C[a][d] != null ? C[a][d] : 1);
const G = (type, ...mons) => ({ type, team: mons.map(t => ({ types: t })) });
const KANTO = [G("Rock", ["Rock", "Ground"], ["Rock", "Ground"]), G("Water", ["Water"], ["Water", "Psychic"]), G("Electric", ["Electric"], ["Electric"], ["Electric"]),
  G("Grass", ["Grass", "Poison"], ["Grass"], ["Grass", "Poison"]), G("Poison", ["Poison"], ["Poison"], ["Poison"]), G("Psychic", ["Psychic"], ["Psychic"], ["Bug", "Poison"]),
  G("Fire", ["Fire"], ["Fire"], ["Fire"]), G("Ground", ["Ground"], ["Ground"], ["Ground", "Poison"], ["Ground", "Rock"])];
const mon = (name, types, bst, level = 4) => ({ name, types, bst, level });
const rank = (team, cands, next = 0) => cands.map(c => ({ c, r: B.scoreCatch(c, team, KANTO, next, tm) })).sort((a, b) => b.r.score - a.r.score);
const show = rs => rs.map(x => `${x.c.name} ${x.r.score.toFixed(2)} (pot ${x.r.potential.toFixed(2)} cov ${x.r.coverage.toFixed(2)} def ${x.r.defense.toFixed(2)} new ${x.r.fresh})`).join(" | ");

// Your real catch screen: Bulbasaur team, choices Doduo / Meowth / Zubat.
const bulba = [mon("Bulbasaur", ["Grass", "Poison"], 525, 9)];
const real = rank(bulba, [mon("Doduo", ["Normal", "Flying"], 460), mon("Meowth", ["Normal"], 440), mon("Zubat", ["Poison", "Flying"], 535)]);
console.log("Bulbasaur team:", show(real));
assert(real[real.length - 1].c.name === "Meowth", "Meowth (plain Normal, low potential, no gym coverage) ranks last");

// Charmander is weak to Brock: a Water or Grass catch must beat a Normal one for the next gym.
const charm = [mon("Charmander", ["Fire"], 534, 9)];
const r2 = rank(charm, [mon("Pidgey", ["Normal", "Flying"], 479), mon("Psyduck", ["Water"], 500), mon("Oddish", ["Grass", "Poison"], 490)]);
console.log("Charmander team:", show(r2));
assert(r2[0].c.name !== "Pidgey", `vs Brock, a Water/Grass catch beats Pidgey (top: ${r2[0].c.name})`);

// Duplicate types lose to fresh coverage, all else equal.
const twoWater = [mon("Squirtle", ["Water"], 530, 10)];
const r3 = rank(twoWater, [mon("Poliwag", ["Water"], 510), mon("Pikachu", ["Electric"], 485)], 1);
assert(r3[0].c.name === "Pikachu", "with a Water team, Electric beats another Water mon");

// Learning: types caught in runs that earned badges get a bonus.
for (let i = 0; i < 6; i++) { B.recordCatch("Psyduck", ["Water"]); B.recordRun("badge"); }
for (let i = 0; i < 6; i++) { B.recordCatch("Pidgey", ["Normal", "Flying"]); B.recordRun("death"); }
const w = B.scoreCatch(mon("Psyduck", ["Water"], 500), charm, KANTO, 0, tm), n = B.scoreCatch(mon("Pidgey", ["Normal", "Flying"], 479), charm, KANTO, 0, tm);
assert(w.learned > 0 && n.learned < 0, `learned type bonus: Water ${w.learned.toFixed(2)}, Normal/Flying ${n.learned.toFixed(2)}`);

// Lead-based features: a fresh Lv4 catch must not make the fight look worse for a Lv12 lead.
const solo = B.features({ mine: [{ level: 12, types: ["Fire"], hpFrac: 1, move: { type: "Fire", power: 60 } }], enemy: [{ level: 12, types: ["Normal"] }] }, tm);
const withCatch = B.features({ mine: [{ level: 12, types: ["Fire"], hpFrac: 1, move: { type: "Fire", power: 60 } }, { level: 4, types: ["Normal"], hpFrac: 1 }], enemy: [{ level: 12, types: ["Normal"] }] }, tm);
assert(B.predictWin(withCatch) >= B.predictWin(solo), `adding a Lv4 catch: win ${(B.predictWin(solo) * 100).toFixed(0)}% -> ${(B.predictWin(withCatch) * 100).toFixed(0)}%`);
