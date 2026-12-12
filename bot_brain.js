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
  const FEATURES = ["bias", "level", "ourOffense", "enemyOffense", "hp", "size", "boss", "speed"];
  // Priors: level counts on both sides (damage dealt and bulk), so about twice a pure damage multiplier.
  // Level difference weighs heavily: in this game levels decide most fights.
  const PRIOR_W = [2.5, 12, 4, -4, 2.5, -0.8, -0.6, 1];
  // Version of the fight features. When it changes, the fight weights restart from the priors and are
  // retrained from the saved fight log (node, item and catch learning is kept).
  const FEAT_V = 3;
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
    trainer:    { dLevel: 2.5, dTier: 0,    dHp: -0.25, lost: 0.08, foes: 2,   bias: 2 }, // best XP in the game
    item:       { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 3 },
    "item+tm":  { dLevel: 0,   dTier: 0.25, dHp: 0,     lost: 0,    foes: 0,   bias: 3 },
    move_tutor: { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 0 },
    "move_tutor+tm": { dLevel: 0, dTier: 1, dHp: 0,     lost: 0,    foes: 0,   bias: 0 },
    catch:      { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 1, dTeam: 0.6 },
    question:   { dLevel: 0.4, dTier: 0,    dHp: -0.05, lost: 0.03, foes: 0,   bias: 2 },
    pokecenter: { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 0 }, // HP gain is computed live
    boss:       { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 3,   bias: 0 },
    trade:      { dLevel: 0,   dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: -40 }, // Wonder Trade: never wanted
    // Johto (and other regions): rival and villain-team fights give trainer XP and cost more HP.
    silver:     { dLevel: 6.0, dTier: 0,    dHp: 0,     lost: 0.12, foes: 4,   bias: 0 }, // +4 levels and double XP from a 3-5 Pokemon fight: ~+6 seen (L44 -> L50), heals on a win
    evilteam:   { dLevel: 2.5, dTier: 0,    dHp: -0.3,  lost: 0.1,  foes: 3,   bias: 0 },
    levelup:    { dLevel: 2.0, dTier: 0,    dHp: 0,     lost: 0,    foes: 0,   bias: 2 }
  };
  const FIGHT_TYPES = new Set(["battle", "trainer"]);

  const sigmoid = z => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
  const safeLog = v => Math.log(Math.max(v, 1e-3));

  function storage() { try { return root.localStorage || null; } catch (_) { return null; } }

  function fresh() {
    return { v: VERSION, levelPrior2: true, featV: FEAT_V, w: PRIOR_W.slice(), fights: 0, wins: 0, nodes: {}, tier: { n: 0, logSum: 0 }, runs: { n: 0, badges: 0, deaths: 0 }, backfilled: false, types: {}, runCatches: [], catches: [], items: {}, runItems: [] };
  }

  let brain = load();
  function load() {
    try {
      const raw = storage()?.getItem(KEY);
      const b = raw ? JSON.parse(raw) : null;
      if (b && b.v === VERSION && Array.isArray(b.w)) {
        if (b.w.length !== PRIOR_W.length) b.featV = 0; // new feature added: retrain the fight weights below
        // Saved learning from before levels were weighted up: start the level weight at least at the new prior.
        if (!b.levelPrior2) { b.w[1] = Math.max(b.w[1], PRIOR_W[1]); b.levelPrior2 = true; }
        if (b.featV !== FEAT_V) { b.w = PRIOR_W.slice(); b.fights = 0; b.wins = 0; b.backfilled = false; b.featV = FEAT_V; }
        return b;
      }
    } catch (_) {}
    return fresh();
  }
  function save() { try { storage()?.setItem(KEY, JSON.stringify(brain)); } catch (_) {} }

  // What one unit of win-chance log-odds is worth now. Behind the gym it counts fully; ahead, less, but never
  // below a floor: levels and moves carry over to every later gym, and the bot plays for all 8.
  function pointsFor(pBoss) {
    return DEATH * (pBoss <= 0.5 ? 0.25 : Math.max(pBoss * (1 - pBoss), 0.15));
  }

  // ---- Fight features ----
  // Rows: { level, types: [..], hpFrac (0..1), move: { type, power } | null }.
  // typeMult(attackType, defendType) -> multiplier, supplied by the caller (the game's TYPE_CHART).
  function offense(att, def, typeMult) {
    const mv = att.move && typeof att.move.type === "string" ? att.move : null;
    const defTypes = def.types && def.types.length ? def.types : [];
    const hit = t => defTypes.reduce((acc, d) => acc * typeMult(t, d), 1);
    if (mv) {
      const stab = (att.types || []).includes(mv.type) ? 1.5 : 1;
      // A known move with no power (Teleport, Splash) deals nothing; only an unknown power counts as average.
      const power = Number(mv.power) > 0 ? Number(mv.power) / 60 : mv.power != null && Number(mv.power) === 0 ? 0 : 1;
      return Math.max(hit(mv.type) * stab * power, 0.05);
    }
    // No move known: assume its best own type with STAB at base power.
    const own = att.types && att.types.length ? att.types : [null];
    return Math.max(Math.max(...own.map(t => (t ? hit(t) : 1))) * 1.5, 0.05);
  }

  // The game's stat formula (checked against its catch screens): stat = floor(base*L/50) + 5,
  // HP = floor(base*L/50) + L + 10. Unknown species count as base 65 in every stat.
  function baseOf(m, k) {
    const bs = m && m.baseStats && typeof m.baseStats === "object" ? m.baseStats : null;
    let v = bs ? bs[k] : undefined;
    if (k === "spdef" && !(v > 0) && bs) v = bs.special;
    return typeof v === "number" && v > 0 ? v : 65;
  }
  function statOf(m, k) {
    const L = Math.max(m && m.level || 1, 1);
    const core = Math.floor(baseOf(m, k) * L / 50);
    return k === "hp" ? core + L + 10 : core + 5;
  }
  // Is this Pokemon's attack special? Its move says so; otherwise its better attacking stat decides.
  function isSpecial(m) {
    if (m && m.move && typeof m.move.isSpecial === "boolean") return m.move.isSpecial;
    return baseOf(m, "special") > baseOf(m, "atk");
  }
  // Damage per hit as a share of the defender's HP, before type and move power (those are other features).
  function hitShare(att, def) {
    const sp = isSpecial(att);
    return (statOf(att, sp ? "special" : "atk") / statOf(def, sp ? "spdef" : "def")) / statOf(def, "hp");
  }
  // Stat duel: log of how much faster we chip them down than they chip us. Divided by 3 so it reads like a
  // level ratio (attack, defense and HP all grow with level).
  function duel(a, e) { return safeLog(hitShare(a, e) / hitShare(e, a)) / 3; }
  // Who moves first: +1 clearly faster, -1 clearly slower.
  function speedEdge(a, e) {
    const sa = statOf(a, "speed"), se = statOf(e, "speed");
    return Math.tanh(3 * (sa - se) / (sa + se));
  }

  function features({ mine, enemy, boss, count }, typeMult) {
    const us = (mine || []).filter(m => m && (m.hpFrac == null || m.hpFrac > 0));
    const them = (enemy || []).filter(Boolean);
    if (!us.length || !them.length) return null;
    // The lead (first healthy Pokemon) does the fighting; extra members count through the size feature.
    // Averaging would make every fresh low-level catch look like the team got weaker.
    const lead = us[0];
    // Level strength, the way stats grow: about base * level / 50 + 5. At low levels the +5 dominates,
    // so a Lv6 starter is NOT three times a Lv2 Scyther, and strong species count for more.
    const lv = mean(them.map(e => duel(lead, e)));
    const spd = mean(them.map(e => speedEdge(lead, e)));
    const ours = safeLog(mean(them.map(e => offense(lead, e, typeMult))));
    const theirs = safeLog(mean(them.map(e => offense(e, lead, typeMult))));
    const hp = (lead.hpFrac == null ? 1 : lead.hpFrac) - 1;
    // count: real team size when `enemy` lists possible species rather than the actual team
    const size = safeLog((count || them.length) / us.length);
    return [1, lv, ours, theirs, hp, size, boss ? 1 : 0, spd];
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
    brain.items = brain.items || {};
    for (const id of new Set(brain.runItems || [])) {
      const st = brain.items[id] || (brain.items[id] = { runs: 0, badges: 0 });
      st.runs++;
      if (result === "badge") st.badges++;
    }
    brain.runCatches = [];
    brain.runItems = [];
    save();
  }
  function newRun() { brain.runCatches = []; brain.runItems = []; save(); }

  // ---- Items ----
  // Effects as multipliers on what the holder deals (off) and on what it takes (def: >1 = takes less),
  // or as level / move-tier equivalents. Values are first guesses; runs teach a bonus on top (itemBonus).
  const BOOSTERS = { sharp_beak: "Flying", charcoal: "Fire", mystic_water: "Water", magnet: "Electric", miracle_seed: "Grass",
    twisted_spoon: "Psychic", soft_sand: "Ground", hard_stone: "Rock", dragon_fang: "Dragon", poison_barb: "Poison", spell_tag: "Ghost",
    silk_scarf: "Normal", metal_coat: "Steel", black_glasses: "Dark", pixie_plate: "Fairy", never_melt_ice: "Ice", black_belt: "Fighting", silver_powder: "Bug" };
  // Values from the game's own item descriptions. off = damage multiplier, def = how much less damage we take
  // (1.2 = as if foes hit 1/1.2 as hard), levels = levels gained.
  const HELD = {
    choice_band: h => (h.special ? { def: 0.89 } : { off: 1.4, def: 0.89 }), // +40% physical damage, -20% DEF (~half the hits are physical)
    choice_specs: h => (h.special ? { off: 1.3 } : {}),                      // +30% special damage
    metronome: h => ({ off: h.metronomeOff != null ? h.metronomeOff : h.dual ? 1.05 : 1.2 }), // dual types switch to their OTHER type, +20%
    scope_lens: () => ({ off: 1.3 }),    // +30% crit chance, crits deal x2 (the game's calcDamage): about +30% damage
    wide_lens: () => ({ off: 1.2 }),     // +20% on all moves
    expert_belt: h => ({ off: h.seShare != null ? 1 + Math.max(0.05, h.seShare) : 1.3 }), // +100% on super-effective hits: x2 on that share of foes
    lagging_tail: () => ({ off: 1.6, def: 0.6 }), // x2 damage (calcDamage), but always moves last: every foe gets a free hit
    quick_claw: h => { const v = 1 + 0.12 * (h.slower != null ? h.slower : 0.5); return { off: v, def: v }; }, // 50% to move first: only helps vs faster foes
    choice_scarf: h => { const v = 1 + 0.25 * (h.scarfFlip != null ? h.scarfFlip : 0.5); return { off: v, def: v }; }, // +50% Speed: helps vs foes it then outspeeds
    kings_rock: h => ({ def: 1 + 0.3 * (h.slower != null ? 1 - h.slower : 0.5) }), // 30% flinch: only when we hit first
    loaded_dice: () => ({ off: 0.98 }),  // 37%: +2 to every stat, else -1 to every stat: about even, but a gamble
    rocky_helmet: () => ({ off: 1.2 }),  // the attacker loses 12% of its max HP on every hit: extra damage
    leftovers: () => ({ def: 1.35 }),    // +10% max HP every round: a lot over a 3-foe fight
    assault_vest: () => ({ def: 1.22 }), // +50% Sp.Def (~half the hits are special)
    red_card: h => ({ def: 1 / (1 - 0.5 * (h.seTaken != null ? h.seTaken : 0.25)) }), // -50% from super-effective hits: that share of foes
    light_ball: () => ({ def: 1.08 }),   // paralyzes the first foe that hits the holder, once per battle
    // Shell Bell: heals 15% of the damage dealt, so it grows with damage output. A fast, hard-hitting carry
    // that sweeps 2-3 foes heals a big share of its HP each battle (and HP carries over to the next node).
    shell_bell: h => ({ def: Math.max(1.03, Math.min(1.45, 1 + 0.14 * (1 + (Number(h.carry) || 0)))) }),
    // Eviolite: +50% DEF and SP.DEF but stops evolution while held. Nothing on a final form.
    eviolite: h => (h.canEvolve ? { def: 1.45, levels: -3 } : {}),
    lucky_egg: () => ({ levels: 2 }),    // 30% chance of +1 level per battle, about 2 levels a map
    amulet_coin: () => ({})              // money only
  };
  const USABLE = new Set(["sacred_ash", "rare_candy", "moon_stone", "tm_normal"]);
  function rawHeldEffect(id, h) {
    if (!id) return {};
    if (BOOSTERS[id]) { const T = BOOSTERS[id]; return { off: h.moveType === T ? 1.4 : (h.types || []).includes(T) ? 1.25 : 1 }; }
    return HELD[id] ? HELD[id](h) : { off: 1.05 }; // unknown held item: small benefit
  }
  // h.syn[id]: how much our relics and passives add to (or take from) this item (bot_play itemSynergies).
  // It scales the item's gain: x1.5 makes Scope Lens's +15% a +22%; x0.5 halves Quick Claw's. Costs stay.
  function heldEffect(id, h) {
    const e = rawHeldEffect(id, h);
    const m = h && h.syn && h.syn[id];
    if (m == null || m === 1) return e;
    const out = { ...e };
    if (e.off > 1) out.off = 1 + (e.off - 1) * m;
    if (e.def > 1) out.def = 1 + (e.def - 1) * m;
    return out;
  }
  // Log-odds a set of effects adds for one Pokemon (same model as the route choice).
  function effectLogOdds(e, level) {
    const L = Math.max(level || 5, 1);
    const lv = e.levels ? brain.w[1] * Math.log(Math.max(L + e.levels, 1) / L) : 0;
    return lv + (e.tiers || 0) * brain.w[2] * Math.log(tierMult())
      + (e.off ? brain.w[2] * Math.log(e.off) : 0) + (e.def ? -brain.w[3] * Math.log(e.def) : 0);
  }
  function itemBonus(id) {
    const st = (brain.items || {})[id];
    if (!st || !st.runs) return 0;
    const all = brain.runs.n ? brain.runs.badges / brain.runs.n : 0;
    return (st.runs / (st.runs + 5)) * (st.badges / st.runs - all);
  }
  // holders: [{ idx, lead, level, types, moveType, special, dual, canEvolve, canTm, heldId, fainted, hpFrac }]
  // ctx: { pBoss }. Returns the value in route-score points and which Pokemon should get the item.
  function scoreItem(id, holders, ctx) {
    const pBoss = ctx && ctx.pBoss != null ? ctx.pBoss : 0.5;
    const points = pointsFor(pBoss);
    // Caller may pass a gym-aware weight per Pokemon; otherwise the lead counts fully and the rest a bit.
    const weight = h => (h.weight != null ? h.weight : h.lead ? 1 : 0.4);
    let best = { score: -Infinity, holder: null, usable: USABLE.has(id) };
    for (const h of holders) {
      let e;
      if (id === "tm_normal") e = h.canTm ? { tiers: h.tmTiers != null ? h.tmTiers : 1 } : null;
      else if (id === "rare_candy") e = { levels: 3 };
      else if (id === "moon_stone") e = h.canEvolve && !h.fainted ? { levels: 4 } : null; // the game greys out fainted ones
      else if (id === "sacred_ash") e = h.fainted ? { levels: 4 } : { def: 1 + 0.3 * (1 - (h.hpFrac == null ? 1 : h.hpFrac)) };
      if (USABLE.has(id)) {
        if (!e) continue;
        const v = weight(h) * effectLogOdds(e, h.level) * points;
        if (v > best.score) best = { score: v, holder: h.idx, usable: true };
      } else {
        // Held: gain over what this Pokemon holds now (the old item goes back to the bag).
        const v = weight(h) * (effectLogOdds(heldEffect(id, h), h.level) - effectLogOdds(heldEffect(h.heldId, h), h.level)) * points;
        if (v > best.score) best = { score: v, holder: h.idx, usable: false };
      }
    }
    if (best.holder == null) return { score: 0, holder: null, usable: USABLE.has(id), learned: 0 };
    const learned = itemBonus(id);
    return { ...best, score: best.score + 20 * learned, learned };
  }
  function recordItem(id) {
    brain.runItems = (brain.runItems || []).concat([id]);
    save();
  }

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
    // Carry power (fast + hard-hitting, see bot_play carryScore) matters most: one sweeper wins auto-battles.
    const carry = Number(cand.carry) || 0;
    const score = 0.5 * potential + 1.5 * carry + 1.0 * coverage + 0.5 * defense + 0.2 * fresh - 0.2 * dup + 2 * learned;
    return { score, carry, potential, coverage, defense, fresh, dup, learned };
  }
  function recordCatch(name, types) {
    brain.runCatches = (brain.runCatches || []).concat(types || []);
    brain.catches = (brain.catches || []).concat([{ name, types, t: Date.now() }]).slice(-100);
    save();
  }

  // ---- Decisions ----
  // ctx: { avgLevel, hpMean (0..1), canTm, teamSize, teamRoom, pBoss (predicted chance to beat the gym now) }
  // fightX: for battle/trainer nodes, the feature vector of the expected fight (or null if unknown).
  // A lost fight ends the run, so risk counts extra (the bot plays it safe).
  const CAUTION = 1.5;
  function evaluate({ type, fightX, pCap }, ctx) {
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
    const points = pointsFor(pBoss);

    // A move upgrade helps one Pokemon; levels from a fight go to the whole team. So a tier counts for less
    // the bigger the team (full value alone, about 40% with four).
    const alive = Math.max(1, n - Math.max(0, ctx.fainted || 0));
    const dTier = ctx.canTm ? e.dTier * 2 / (alive + 1) : 0;
    const dTeam = ctx.teamRoom > 0 ? e.dTeam : 0;
    const dHp = type === "pokecenter" ? Math.max(0, 1 - (ctx.hpMean == null ? 1 : ctx.hpMean)) : e.dHp;
    let pLoss = e.lost;
    let pWin = null;
    if ((FIGHT_TYPES.has(type) || type === "question") && (fightX || pCap != null)) {
      pWin = Math.min(fightX ? predictWin(fightX) : 1, pCap != null ? pCap : 1); // the more careful estimate
      // The model only sees the lead. With fainted members there is no backup if the lead goes down.
      const f = Math.max(0, ctx.fainted || 0);
      if (f > 0) pWin = Math.pow(pWin, 1 + f / Math.max(1, n - f));
      if (type === "question") {
        // A "?" can turn into a trainer fight: weigh that fight by how often a "?" has been one.
        const q = expected("question"), t = expected("trainer");
        const share = Math.min(0.7, Math.max(0.25, t.dLevel > 0 ? q.dLevel / t.dLevel : 0.4));
        pLoss = Math.max(pLoss, share * (1 - pWin));
        pWin = 1 - pLoss;
      } else pLoss = 1 - pWin;
    }
    let gain = points * (e.dLevel * perLevel + dTier * perTier + dHp * perHp + dTeam * perMember);
    // Healing is worth at least what it adds to our chance of beating the gym (fainted members included).
    if (type === "pokecenter" && ctx.pBossHealed != null) gain = Math.max(gain, DEATH * Math.max(0, ctx.pBossHealed - pBoss));
    const risk = pLoss * DEATH * CAUTION;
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
      const toRow = r => ({ level: r.level, types: r.types || [], hpFrac: r.hpFrac == null ? 1 : r.hpFrac, move: r.move || null, baseStats: r.baseStats || null });
      const x = (f.xv === FEAT_V && f.x) || features({ mine: (f.mine || []).map(toRow), enemy: (f.enemy || []).map(toRow), boss: f.boss }, typeMult);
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
      takenItems: brain.items || {},
      nodes
    };
  }

  // What one expected level is worth right now (same units as evaluate's scores), for looking ahead on the map.
  function levelValue(ctx) {
    const L = Math.max(ctx.avgLevel || 5, 1);
    return pointsFor(ctx.pBoss == null ? 0.5 : ctx.pBoss) * brain.w[1] * Math.log((L + 1) / L);
  }
  const expectedLevels = type => Math.max(0, expected(type).dLevel || 0);
  // Numbers the route planner needs, in log-odds of beating the gym (see evaluate).
  function planParams(ctx) {
    const L = Math.max(ctx.avgLevel || 5, 1);
    const n = Math.max(ctx.teamSize || 1, 1);
    return {
      perLevel: brain.w[1] * Math.log((L + 1) / L),
      perTier: brain.w[2] * Math.log(tierMult()),
      // A new member counts for more when the team has no answer to the next gym (low healed chance) and is small.
      perMember: -brain.w[5] * Math.log((n + 1) / n) * (1 + 2 * (1 - (ctx.pBossHealed != null ? ctx.pBossHealed : 0.5)) * (n <= 3 ? 1 : 0.5)),
      perHp: brain.w[4],
      death: DEATH,
      // Each map's gym starts near 0% for us (we arrive under-levelled), so levels carried into the next map
      // are worth more than they were (was 0.08).
      carry: DEATH * 0.15, // what levels, move tiers and members are worth for the gyms after this one (capped in the planner)
      expected: key => expected(key),
      nodeKey
    };
  }
  function foesFor(type) { return Math.max(1, Math.round(expected(type).foes || 1)); }
  function reset() { brain = fresh(); save(); }

  const api = { features, predictWin, learnFight, nodeKey, recordNode, recordFoes, learnTier, tierMult, recordRun, newRun, scoreCatch, recordCatch, scoreItem, recordItem, isUsable: id => USABLE.has(id), heldEffect, evaluate, levelValue, expectedLevels, planParams, backfill, foesFor, summary, reset, raw: () => brain, FEATURES };
  root.__pokelikeBrain = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
