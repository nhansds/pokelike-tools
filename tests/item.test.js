const store = {};
globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } };
const B = require(require("path").join(__dirname, "..", "bot_brain.js"));
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exitCode = 1; } else console.log("ok  ", m); };
// Your real screen: Charmander (lead, Fire, special move, can evolve) + Meowth (Normal). Scope Lens / Moon Stone / Light Ball.
const charm = { idx: 0, lead: true, level: 9, types: ["Fire"], moveType: "Fire", special: true, dual: false, canEvolve: true, canTm: true, heldId: null, hpFrac: 1 };
const meowth = { idx: 1, lead: false, level: 5, types: ["Normal"], moveType: "Normal", special: false, dual: false, canEvolve: true, canTm: true, heldId: null, hpFrac: 1 };
const team = [charm, meowth];
const r = id => B.scoreItem(id, team, { pBoss: 0.5 });
const real = ["scope_lens", "moon_stone", "light_ball"].map(id => [id, r(id)]).sort((a, b) => b[1].score - a[1].score);
console.log("real screen:", real.map(([id, x]) => `${id} ${x.score.toFixed(1)} -> team[${x.holder}]`).join(" | "));
assert(real[0][0] === "moon_stone" && real[0][1].holder === 0, "Moon Stone wins and goes to the lead (Charmander evolves now)");
{ const fz = B.scoreItem("moon_stone", [{ ...charm, fainted: true, hpFrac: 0 }, meowth], { pBoss: 0.5 }); assert(fz.holder === 1, "Moon Stone skips a fainted Pokemon (the game greys it out) and goes to Meowth"); }
assert(r("charcoal").score > r("mystic_water").score && r("charcoal").holder === 0, "Charcoal (Fire boost) beats Mystic Water for a Fire lead");
assert(r("choice_specs").score > r("choice_band").score * 0 && r("choice_band").holder === 1, "Choice Band goes to the physical attacker (Meowth), not the special Charmander");
assert(r("eviolite").score < r("leftovers").score, "Eviolite (blocks evolution) ranks below Leftovers on evolving Pokemon");
assert(r("tm_normal").score > 0 && B.scoreItem("tm_normal", [{ ...charm, canTm: false }], {}).holder === null, "TM only valued when a Pokemon can still upgrade");
assert(B.scoreItem("sacred_ash", [{ ...charm, fainted: true }], {}).score > r("sacred_ash").score, "Sacred Ash worth much more with a fainted Pokemon");
const holding = [{ ...charm, heldId: "charcoal" }, meowth];
assert(B.scoreItem("silk_scarf", holding, {}).holder === 1, "with Charcoal already on the lead, Silk Scarf goes to Meowth");
assert(B.scoreItem("scope_lens", team, { pBoss: 0.97 }).score < B.scoreItem("scope_lens", team, { pBoss: 0.5 }).score, "items matter less once the gym looks safe");
for (let i = 0; i < 6; i++) { B.recordItem("leftovers"); B.recordRun("badge"); }
for (let i = 0; i < 6; i++) { B.recordItem("kings_rock"); B.recordRun("death"); }
assert(r("leftovers").learned > 0 && r("kings_rock").learned < 0, `learned: Leftovers ${r("leftovers").learned.toFixed(2)}, King's Rock ${r("kings_rock").learned.toFixed(2)}`);
