const store = {};
globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => delete store[k] };
const path = require("path").join(__dirname, "..", "bot_brain.js");
let B = require(path);
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exitCode = 1; } else console.log("ok  ", m); };
const CHART = { Fire: { Grass: 2, Water: 0.5, Fire: 0.5 }, Water: { Fire: 2, Grass: 0.5, Water: 0.5 }, Grass: { Water: 2, Fire: 0.5, Grass: 0.5 } };
const tm = (a, d) => (CHART[a] && CHART[a][d] != null ? CHART[a][d] : 1);
const mon = (level, types, move, hpFrac = 1) => ({ level, types, move, hpFrac });

// 1. Even fight predicts a comfortable but not certain win.
const even = B.features({ mine: [mon(10, ["Fire"], { type: "Fire", power: 60 })], enemy: [mon(10, ["Normal"], null)] }, tm);
const pEven = B.predictWin(even);
assert(pEven > 0.8 && pEven < 0.97, `even fight p=${pEven.toFixed(2)}`);

// 2. Type disadvantage hurts, but enough levels compensate.
const bad = B.features({ mine: [mon(10, ["Fire"], { type: "Fire", power: 60 })], enemy: [mon(10, ["Water"], null)] }, tm);
const badHigh = B.features({ mine: [mon(16, ["Fire"], { type: "Fire", power: 60 })], enemy: [mon(10, ["Water"], null)] }, tm);
assert(B.predictWin(bad) < 0.2, `bad matchup same level p=${B.predictWin(bad).toFixed(2)}`);
assert(B.predictWin(badHigh) > B.predictWin(bad) + 0.3, `bad matchup +6 levels p=${B.predictWin(badHigh).toFixed(2)}`);

// 3. Learning: in this "world" levels matter less and moves more than the prior thinks. Log-loss must drop.
function world(x) { const z = 1.2 + 4 * x[1] + 6 * x[2] - 4 * x[3] + 2.5 * x[4]; return Math.random() < 1 / (1 + Math.exp(-z)); }
function sample() {
  const L = 5 + Math.random() * 20, E = L * (0.7 + Math.random() * 0.6);
  const types = [["Fire"], ["Water"], ["Grass"], ["Normal"]];
  const t1 = types[(Math.random() * 4) | 0], t2 = types[(Math.random() * 4) | 0];
  return B.features({ mine: [mon(Math.round(L), t1, { type: t1[0], power: [40, 60, 90][(Math.random() * 3) | 0] }, 0.3 + Math.random() * 0.7)], enemy: [mon(Math.round(E), t2, null)] }, tm);
}
const test = Array.from({ length: 2000 }, () => { const x = sample(); return [x, world(x)]; });
const logloss = () => -test.reduce((s, [x, y]) => { const p = Math.min(Math.max(B.predictWin(x), 1e-6), 1 - 1e-6); return s + (y ? Math.log(p) : Math.log(1 - p)); }, 0) / test.length;
const before = logloss();
for (let i = 0; i < 1500; i++) { const x = sample(); B.learnFight(x, world(x)); }
const after = logloss();
assert(after < before, `log-loss improved ${before.toFixed(3)} -> ${after.toFixed(3)}`);
const w = B.raw().w;
assert(w[2] > 4 && w[1] < 12, `weights moved toward the world: level ${w[1].toFixed(2)}, ourOffense ${w[2].toFixed(2)}`);

// 4. Decisions: heal when hurt, avoid a fight we'd likely lose, and move upgrades gain value once tiers prove strong.
B.reset();
const ctxHurt = { avgLevel: 10, hpMean: 0.3, canTm: false };
const hurtFight = B.features({ mine: [mon(10, ["Fire"], { type: "Fire", power: 60 }, 0.3)], enemy: [mon(10, ["Normal"], null)] }, tm);
const pc = B.evaluate({ type: "pokecenter" }, ctxHurt), bt = B.evaluate({ type: "battle", fightX: hurtFight }, ctxHurt);
assert(pc.score > bt.score, `hurt: pokecenter ${pc.score.toFixed(1)} > battle ${bt.score.toFixed(1)}`);
const ctx = { avgLevel: 10, hpMean: 1, canTm: true };
const goodTr = B.evaluate({ type: "trainer", fightX: B.features({ mine: [mon(10, ["Fire"], { type: "Fire", power: 60 })], enemy: [mon(10, ["Grass"], null), mon(10, ["Grass"], null)] }, tm) }, ctx);
const badTr = B.evaluate({ type: "trainer", fightX: B.features({ mine: [mon(10, ["Fire"], { type: "Fire", power: 60 })], enemy: [mon(11, ["Water"], null), mon(11, ["Water"], null)] }, tm) }, ctx);
assert(goodTr.score > badTr.score + 50, `trainer good ${goodTr.score.toFixed(1)} vs bad ${badTr.score.toFixed(1)} (win ${(badTr.pWin * 100).toFixed(0)}%)`);
const tutorBefore = B.evaluate({ type: "move_tutor" }, ctx).score;
for (let i = 0; i < 10; i++) B.learnTier(1.8);
const tutorAfter = B.evaluate({ type: "move_tutor" }, ctx).score;
assert(tutorAfter > tutorBefore, `move tutor value grows when tiers prove strong: ${tutorBefore.toFixed(1)} -> ${tutorAfter.toFixed(1)}`);
const noTm = B.evaluate({ type: "move_tutor" }, { ...ctx, canTm: false });
assert(noTm.dTier === 0, `move tutor worthless when nobody can upgrade (score ${noTm.score.toFixed(1)})`);

// 5. Node outcomes shift expectations; persistence survives a reload.
for (let i = 0; i < 20; i++) B.recordNode("battle", { dLevel: 0.2, dTier: 0, dHp: -0.3, lost: false });
const s1 = B.summary();
assert(s1.nodes.battle.levels < 0.5, `battle expected levels learned down to ${s1.nodes.battle.levels}`);
delete require.cache[require.resolve(path)];
B = require(path);
assert(B.summary().nodes.battle.visits === 20 && B.summary().tierPowerMult > 1.6, "brain reloads from storage");

// 6. Backfill trains once on old fight logs.
B.reset();
const old = [{ result: "win", mine: [{ level: 12, types: ["Fire"], move: { type: "Fire", power: 60 } }], enemy: [{ level: 8, types: ["Grass"] }] }, { result: "pending", mine: [], enemy: [] }];
assert(B.backfill(old, tm) === 1 && B.backfill(old, tm) === 0, "backfill uses finished fights once");
console.log(JSON.stringify(B.summary(), null, 1).slice(0, 900));

// 7. XP is worth less when the gym is already safe; untried types get explored; catches need room.
B.reset();
const evenX = B.features({ mine: [mon(10, ["Fire"], { type: "Fire", power: 60 })], enemy: [mon(10, ["Normal"], null)] }, tm);
const tight = B.evaluate({ type: "battle", fightX: evenX }, { avgLevel: 10, hpMean: 1, pBoss: 0.5 });
const safe = B.evaluate({ type: "battle", fightX: evenX }, { avgLevel: 10, hpMean: 1, pBoss: 0.97 });
assert(tight.gain > safe.gain * 1.3 && safe.gain > tight.gain * 0.4, `XP worth more when the gym is close, but still worth a lot for later gyms (${tight.gain.toFixed(1)}) than when safe (${safe.gain.toFixed(1)})`);
assert(B.evaluate({ type: "question" }, { avgLevel: 10 }).explore > 0, "untried node types get an exploration bonus");
const roomy = B.evaluate({ type: "catch" }, { avgLevel: 10, teamSize: 1, teamRoom: 2 }), full = B.evaluate({ type: "catch" }, { avgLevel: 10, teamSize: 1, teamRoom: 0 });
assert(roomy.score > full.score, `catch worth more with team room (${roomy.score.toFixed(1)} vs ${full.score.toFixed(1)})`);
const tutor = B.evaluate({ type: "move_tutor" }, { avgLevel: 10, hpMean: 1, canTm: true, pBoss: 0.5 });
console.log("even battle", tight.score.toFixed(1), "| move tutor", tutor.score.toFixed(1), "| catch", roomy.score.toFixed(1), "| item", B.evaluate({ type: "item" }, { avgLevel: 10, canTm: false, pBoss: 0.5 }).score.toFixed(1));
