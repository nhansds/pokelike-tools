// Learning core for the Pokelike play bot.
// Pure logic + localStorage persistence; no DOM and no game calls, so it can be tested outside the browser.
//
// What it learns:
//  1. A fight model (logistic regression): P(win) from level ratio, our move offense, enemy offense,
//     HP and team sizes. Trained on every fight result.
//  2. Per node-type outcomes: what visiting a node of that type actually gave on average
//     (levels, move tiers, HP change, chance the run ended there, enemies faced).
//  3. How much stronger a move gets per tier upgrade (from observed move power before/after).
// The route choice turns levels, move tiers and HP into one score through the fight model,
// so "more XP" vs "a better move" is weighed by what actually wins fights.
(function (root) {
  const KEY = "pokelikeBotBrain";
  const VERSION = 1;

  // Feature order: bias, log level ratio, log our offense, log enemy offense, hp (0 = full), log team-size ratio, boss.
  const FEATURES = ["bias", "level", "ourOffense", "enemyOffense", "hp", "size", "boss"];
  // Priors: level counts on both sides (damage dealt and bulk), so about twice a pure damage multiplier.
  const PRIOR_W = [2.5, 8, 4, -4, 2.5, -0.8, -0.6];
  const LR = 0.05;        // learning rate per fight
  const L2 = 0.02;        // pull toward the prior, so a few odd fights can't wreck the model

  const DEATH = 150;      // score cost of losing the run (one lost fight ends a run)
  // Gains are valued by how much they raise the chance of beating the gym: worth most when that fight is a
  // coin flip, little when it is already safe (then avoiding risk matters more than extra XP).
  const PRIOR_N = 3;      // pseudo-visits behind each node-type prior
  const EXPLORE = 4;      // bonus for rarely tried node types

  // What we expect before seeing any data. Fight risk for battles/trainers comes from the fight model instead.
  const NODE_PRIORS = {
    battle:     { dLevel: 1.0, dTier: 0,    dHp: -0.15, lost: 0.05, foes: 1,   bias: 0 },
    trainer:    { dLevel: 1.6, dTier: 0,    dHp: -0.25, lost: 0.08, foes: 2,   bias: 0 },
    item:       { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 3 },
    "item+tm":  { dLevel: 0,   dTier: 0.25, dHp: 0,     lost: 0,    foes: 0,   bias: 3 },
    move_tutor: { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 0 },
    "move_tutor+tm": { dLevel: 0, dTier: 1, dHp: 0,     lost: 0,    foes: 0,   bias: 0 },
    catch:      { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 1, dTeam: 0.6 },
    question:   { dLevel: 0.4, dTier: 0,    dHp: -0.05, lost: 0.03, foes: 0,   bias: 2 },
    pokecenter: { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 0 }, // HP gain is computed live
    boss:       { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 3,   bias: 0 },
    trade:      { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: -40 } // Wonder Trade: never wanted
  };
  const FIGHT_TYPES = new Set(["battle", "trainer"]);

  const sigmoid = z => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const safeLog = v => Math.log(Math.max(v, 1e-3));

  function storage() { try { return root.localStorage || null; } catch (_) { return null; } }

  function fresh() {
    return { v: VERSION, w: PRIOR_W.slice(), fights: 0, wins: 0, nodes: {}, tier: { n: 0, logSum: 0 }, runs: { n: 0, badges: 0, deaths: 0 }, backfilled: false, types: {}, runCatches: [], catches: [] };
  }

  let brain = load();
  function load() {
    try {
      const raw = storage()?.getItem(KEY);
      const b = raw ? JSON.parse(raw) : null;
      if (b && b.v === VERSION && Array.isArray(b.w) && b.w.length === PRIOR_W.length) return b;
    } catch (_) {}
    return fresh();
  }
  function save() { try { storage()?.setItem(KEY, JSON.stringify(brain)); } catch (_) {} }

  // ---- Fight features ----
  // Rows: { level, types: [..], hpFrac (0..1), move: { type, power } | null }.
  // typeMult(attackType, defendType) -> multiplier, supplied by the caller (the game's TYPE_CHART).
  function offense(att, def, typeMult) {
    const mv = att.move && typeof att.move.type === "string" ? att.move : null;
    const defTypes = def.types && def.types.length ? def.types : [];
    const hit = t => defTypes.reduce((acc, d) => acc * typeMult(t, d), 1);
    if (mv) {
      const stab = (att.types || []).includes(mv.type) ? 1.5 : 1;
      const power = Number(mv.power) > 0 ? Number(mv.power) / 60 : 1;
      return Math.max(hit(mv.type) * stab * power, 0.05);
    }
    // No move known: assume its best own type with STAB at base power.
    const own = att.types && att.types.length ? att.types : [null];
    return Math.max(Math.max(...own.map(t => (t ? hit(t) : 1))) * 1.5, 0.05);
  }

  function features({ mine, enemy, boss }, typeMult) {
    const us = (mine || []).filter(m => m && (m.hpFrac == null || m.hpFrac > 0));
    const them = (enemy || []).filter(Boolean);
    if (!us.length || !them.length) return null;
    // The lead (first healthy Pokemon) does the fighting; extra members count through the size feature.
    // Averaging would make every fresh low-level catch look like the team got weaker.
    const lead = us[0];
    const lv = safeLog(Math.max(lead.level || 1, 1) / mean(them.map(e => Math.max(e.level || 1, 1))));
    const ours = safeLog(mean(them.map(e => offense(lead, e, typeMult))));
    const theirs = safeLog(mean(them.map(e => offense(e, lead, typeMult))));
    const hp = (lead.hpFrac == null ? 1 : lead.hpFrac) - 1;
    const size = safeLog(them.length / us.length);
    return [1, lv, ours, theirs, hp, size, boss ? 1 : 0];
  }

  function predictWin(x) {
    if (!x) return null;
    return sigmoid(x.reduce((s, v, i) => s + v * brain.w[i], 0));
  }

  function learnFight(x, won) {
    if (!x) return;
    const p = predictWin(x);
    const y = won ? 1 : 0;
    for (let i = 0; i < brain.w.length; i++) {
      brain.w[i] += LR * ((y - p) * x[i] - L2 * (brain.w[i] - PRIOR_W[i]));
    }
    brain.fights++;
    if (won) brain.wins++;
    save();
  }

  // ---- Node outcomes ----
  function nodeKey(type, canTm) {
    return canTm && (type === "item" || type === "move_tutor") ? `${type}+tm` : type;
  }
  function stats(key) {
    if (!brain.nodes[key]) brain.nodes[key] = { n: 0, dLevel: 0, dTier: 0, dHp: 0, dTeam: 0, lost: 0, foes: 0, fights: 0 };
    return brain.nodes[key];
  }
  // Blend the observed average with the prior: few visits -> mostly prior, many -> mostly data.
  function expected(key) {
    const prior = NODE_PRIORS[key] || NODE_PRIORS[key.split("+")[0]] || { dLevel: 0, dTier: 0, dHp: 0, lost: 0, foes: 0, bias: 0 };
    const s = brain.nodes[key] || { n: 0, dLevel: 0, dTier: 0, dHp: 0, dTeam: 0, lost: 0, foes: 0, fights: 0 };
    const blend = f => ((s[f] || 0) + (prior[f] || 0) * PRIOR_N) / (s.n + PRIOR_N);
    const foes = s.fights ? (s.foes + prior.foes * PRIOR_N) / (s.fights + PRIOR_N) : prior.foes;
    return { dLevel: blend("dLevel"), dTier: blend("dTier"), dHp: blend("dHp"), dTeam: blend("dTeam"), lost: blend("lost"), foes, bias: prior.bias || 0, n: s.n };
  }
  function recordNode(key, outcome) {
    const s = stats(key);
    s.n++;
    s.dLevel += Number(outcome.dLevel) || 0;
    s.dTier += Number(outcome.dTier) || 0;
    s.dHp += Number(outcome.dHp) || 0;
    s.dTeam = (s.dTeam || 0) + (Number(outcome.dTeam) || 0);
    s.lost += outcome.lost ? 1 : 0;
    save();
  }
  function recordFoes(key, count) {
    const s = stats(key);
    s.fights++;
    s.foes += count;
    save();
  }

  // ---- Move tier power ----
  function learnTier(ratio) {
    if (!(ratio > 0.5 && ratio < 5)) return;
    brain.tier.n++;
    brain.tier.logSum += Math.log(ratio);
    save();
  }
  function tierMult() {
    const prior = Math.log(1.4);
    return Math.exp((brain.tier.logSum + prior * PRIOR_N) / (brain.tier.n + PRIOR_N));
  }

  // ---- Runs ----
  function recordRun(result) {
    brain.runs.n++;
    if (result === "badge") brain.runs.badges++;
    if (result === "death") brain.runs.deaths++;
    brain.types = brain.types || {};
    for (const t of new Set(brain.runCatches || [])) {
      const ts = brain.types[t] || (brain.types[t] = { runs: 0, badges: 0 });
      ts.runs++;
      if (result === "badge") ts.badges++;
    }
    brain.runCatches = [];
    save();
  }
  function newRun() { brain.runCatches = []; save(); }

  // ---- Catches ----
  // How well runs that caught a type did compared with runs overall (shrunk toward 0 until there is data).
  function typeBonus(types) {
    const all = brain.runs.n ? brain.runs.badges / brain.runs.n : 0;
    return mean((types || []).map(t => {
      const ts = (brain.types || {})[t];
      if (!ts || !ts.runs) return 0;
      return (ts.runs / (ts.runs + 5)) * (ts.badges / ts.runs - all);
    }));
  }
  const bestHit = (attTypes, defTypes, typeMult) =>
    Math.max(...(attTypes || []).map(a => (defTypes || []).reduce((acc, d) => acc * typeMult(a, d), 1)), 0.01);
  const log2 = v => Math.log(Math.max(v, 1e-3)) / Math.LN2;
  // cand/team rows: { name, types, level, bst (final-evolution stat total) }; gyms: [{ type, team: [{ types, level }] }]
  // nextGym: index of the next gym. Nearer gyms count more; all remaining gyms count, because later runs need them.
  function scoreCatch(cand, team, gyms, nextGym, typeMult) {
    const potential = ((cand.bst || 400) - 300) / 300;
    let wSum = 0, cov = 0, def = 0;
    (gyms || []).slice(nextGym).forEach((g, k) => {
      const mons = (g.team && g.team.length ? g.team : [{ types: [g.type] }]).filter(m => m.types && m.types.length);
      if (!mons.length) return;
      const w = 1 / (1 + k);
      const offOf = types => mean(mons.map(m => bestHit(types, m.types, typeMult)));
      const defOf = types => mean(mons.map(m => bestHit(m.types, types, typeMult)));
      const teamOff = Math.max(...team.map(m => offOf(m.types)), 0.5);
      const teamDef = Math.min(...team.map(m => defOf(m.types)), 2);
      cov += w * Math.max(0, Math.min(2, log2(offOf(cand.types)) - log2(teamOff)));
      def += w * Math.max(0, Math.min(2, log2(teamDef) - log2(defOf(cand.types))));
      wSum += w;
    });
    const coverage = wSum ? cov / wSum : 0;
    const defense = wSum ? def / wSum : 0;
    const teamTypes = new Set(team.flatMap(m => m.types || []));
    const fresh = (cand.types || []).filter(t => !teamTypes.has(t)).length;
    const dup = (cand.types || []).length - fresh;
    const learned = typeBonus(cand.types);
    const score = potential + 1.2 * coverage + 0.6 * defense + 0.25 * fresh - 0.25 * dup + 2 * learned;
    return { score, potential, coverage, defense, fresh, dup, learned };
  }
  function recordCatch(name, types) {
    brain.runCatches = (brain.runCatches || []).concat(types || []);
    brain.catches = (brain.catches || []).concat([{ name, types, t: Date.now() }]).slice(-100);
    save();
  }

  // ---- Decisions ----
  // ctx: { avgLevel, hpMean (0..1), canTm, teamSize, teamRoom, pBoss (predicted chance to beat the gym now) }
  // fightX: for battle/trainer nodes, the feature vector of the expected fight (or null if unknown).
  function evaluate({ type, fightX }, ctx) {
    const key = nodeKey(type, ctx.canTm);
    const e = expected(key);
    const L = Math.max(ctx.avgLevel || 5, 1);
    const n = Math.max(ctx.teamSize || 1, 1);
    // Log-odds gained per level / move tier / unit of HP / extra team member, read off the fight model.
    const perLevel = brain.w[1] * Math.log((L + 1) / L);
    const perTier = brain.w[2] * Math.log(tierMult());
    const perHp = brain.w[4];
    const perMember = -brain.w[5] * Math.log((n + 1) / n);
    // Behind the gym: every level/move counts fully. Ahead: returns shrink, so safety wins over extra XP.
    const pBoss = ctx.pBoss == null ? 0.5 : ctx.pBoss;
    const points = DEATH * (pBoss <= 0.5 ? 0.25 : Math.max(pBoss * (1 - pBoss), 0.05));

    const dTier = ctx.canTm ? e.dTier : 0;
    const dTeam = ctx.teamRoom > 0 ? e.dTeam : 0;
    const dHp = type === "pokecenter" ? Math.max(0, 1 - (ctx.hpMean == null ? 1 : ctx.hpMean)) : e.dHp;
    let pLoss = e.lost;
    let pWin = null;
    if (FIGHT_TYPES.has(type) && fightX) {
      pWin = predictWin(fightX);
      pLoss = 1 - pWin;
    }
    const gain = points * (e.dLevel * perLevel + dTier * perTier + dHp * perHp + dTeam * perMember);
    const risk = pLoss * DEATH;
    const total = Object.values(brain.nodes).reduce((s, v) => s + v.n, 0);
    const explore = type !== "trade" && (NODE_PRIORS[key] || NODE_PRIORS[type]) ? EXPLORE * Math.sqrt(Math.log(2 + total) / (1 + e.n)) : 0;
    const score = gain - risk + e.bias + explore;
    return { key, score, gain, risk, pWin, dLevel: e.dLevel, dTier, dHp, dTeam, explore, visits: e.n };
  }

  // Train on fights logged before learning existed (they have rows but no feature vector yet).
  function backfill(fights, typeMult) {
    if (brain.backfilled || !Array.isArray(fights)) return 0;
    let used = 0;
    for (const f of fights) {
      if (f.result !== "win" && f.result !== "loss") continue;
      const toRow = r => ({ level: r.level, types: r.types || [], hpFrac: 1, move: r.move || null });
      const x = f.x || features({ mine: (f.mine || []).map(toRow), enemy: (f.enemy || []).map(toRow), boss: f.boss }, typeMult);
      if (x) { learnFight(x, f.result === "win"); used++; }
    }
    brain.backfilled = true;
    save();
    return used;
  }

  function summary() {
    const w = Object.fromEntries(FEATURES.map((f, i) => [f, +brain.w[i].toFixed(2)]));
    const L = 10;
    const perLevel = brain.w[1] * Math.log((L + 1) / L); // per level at Lv10
    const perTier = brain.w[2] * Math.log(tierMult());
    const nodes = Object.fromEntries(Object.keys({ ...NODE_PRIORS, ...brain.nodes }).map(k => {
      const e = expected(k);
      return [k, { visits: e.n, levels: +e.dLevel.toFixed(2), tiers: +e.dTier.toFixed(2), hp: +e.dHp.toFixed(2), runEnded: +e.lost.toFixed(3) }];
    }));
    return {
      fights: brain.fights, winRate: brain.fights ? +(brain.wins / brain.fights).toFixed(3) : null,
      runs: brain.runs, weights: w, tierPowerMult: +tierMult().toFixed(2),
      oneTierIsWorthLevels_atLv10: perLevel ? +(perTier / perLevel).toFixed(2) : null,
      caughtTypes: brain.types || {},
      nodes
    };
  }

  function foesFor(type) { return Math.max(1, Math.round(expected(type).foes || 1)); }
  function reset() { brain = fresh(); save(); }

  const api = { features, predictWin, learnFight, nodeKey, recordNode, recordFoes, learnTier, tierMult, recordRun, newRun, scoreCatch, recordCatch, evaluate, backfill, foesFor, summary, reset, raw: () => brain, FEATURES };
  root.__pokelikeBrain = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
