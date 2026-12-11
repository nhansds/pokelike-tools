// The game's real battle engine for tests, from a dump made in the game with __pokelikeBot.dumpBattleCode().
// The dump is the game's own code: it is never committed (tests/.engine/ is git-ignored). Put the file in
// tests/.engine/ or point POKELIKE_ENGINE at it; without it the engine tests are skipped.
//
// The dump is a list of "// ===== name" chunks (functions and constants). Each chunk is evaluated on its own in
// the page's global scope, so one chunk that doesn't parse doesn't stop the rest. What the dump doesn't hold:
// the game's seeded random generator (replaced by a seeded one of the same shape: rng, seedRng, getRngSeed),
// and a few helpers for text, rare effects and run modes. Those are stubbed the first time the engine asks
// for them (window.__engineStubs lists them); runBattle is retried from fresh copies when that happens.
const fs = require("fs");
const path = require("path");

// Where the dump is: POKELIKE_ENGINE, tests/.engine/ (ignored by git), or a private clone next to this repo
// (../pokelike-engine). kind "battle" or "game" picks pokelike-<kind>-code-*.js when there are both; the game
// dump also holds the whole battle code, so it is used for battles when it is the newer one.
function enginePath(kind = "battle") {
  const env = process.env.POKELIKE_ENGINE;
  if (env && fs.existsSync(env)) return env;
  const files = [];
  for (const dir of [path.join(__dirname, ".engine"), path.join(__dirname, "..", "..", "pokelike-engine")]) {
    if (!fs.existsSync(dir)) continue;
    for (const n of fs.readdirSync(dir)) if (n.endsWith(".js") && /code/.test(n)) files.push(path.join(dir, n));
  }
  const want = files.filter(f => kind === "game" ? /-game-code/.test(f) : true);
  const byDate = f => (path.basename(f).match(/\d{4}-\d{2}-\d{2}/) || [""])[0] + (/-game-code/.test(f) ? "1" : "0");
  return want.sort((a, b) => byDate(a).localeCompare(byDate(b))).pop() || null;
}

// Script text for the page: the chunks as strings, evaluated one by one.
function engineScript(file) {
  const src = fs.readFileSync(file, "utf8");
  const chunks = src.split(/\n\/\/ ===== /).slice(1).map(ch => {
    const name = ch.slice(0, ch.indexOf("\n"));
    let body = ch.slice(ch.indexOf("\n") + 1);
    body = body.replace(/^const ([A-Za-z_$][\w$]*) =/gm, "var $1 =");
    // The dump turned ["x"] into .x, which also hit array literals (["Normal"] -> .Normal): put those back.
    body = body.replace(/([|(,=:?&!\[{]|\breturn)\s*\.([A-Za-z_$][\w$]*)/g, (m, a, b) => `${a}["${b}"]`);
    // A function the game holds in a variable (const _isEnemyMon = h => ...) is dumped as its bare source: give
    // it its name back. Natives and anti-cheat helpers the page wraps (fetch, pk*) and the bot's own wrappers stay out.
    if (!/^const /.test(name) && !/^\s*(async\s+)?function\s*\*?\s*[A-Za-z_$]|^\s*class\s+[A-Za-z_$]/.test(body)) {
      if (/^(fetch|setTimeout|setInterval|ga|L|pk[A-Z]\w*)$/.test(name) || /__pokelikeBot/.test(body)) return null;
      body = `var ${name} = (${body.replace(/;\s*$/, "")});`;
    }
    return [name, body];
  }).filter(Boolean);
  // Each function starts with an alias to the obfuscator's text lookup (const Rxd=RUx;). The lookups were resolved
  // when dumping, so the aliases are dead code; their targets are not in the dump: give them an empty stand-in.
  const names = new Set(chunks.map(c => c[0].replace(/^const /, "")));
  const aliases = new Set();
  for (const [, body] of chunks) for (const m of body.matchAll(/\bconst [A-Za-z_$][\w$]*=([A-Za-z_$][\w$]*)[;,]/g)) if (!names.has(m[1])) aliases.add(m[1]);
  return `(() => {
  const chunks = ${JSON.stringify(chunks)};
  window.cCp = window.cCp || (() => {});
  for (const a of ${JSON.stringify([...aliases])}) if (!(a in window)) window[a] = () => undefined;
  window.__engineBad = [];
  // The dump also lists built-ins it saw used (JSON, Math...): never replace those.
  const builtin = new Set(["JSON", "Math", "Reflect", "Intl", "Atomics", "Number", "String", "Object", "Array", "Date", "Promise", "Map", "Set", "Symbol", "Error", "RegExp", "Boolean"]);
  for (const [name, body] of chunks) { if (builtin.has(name.replace(/^const /, ""))) continue; try { (0, eval)(body); } catch (e) { window.__engineBad.push(name + ": " + e.message); } }
  // Dumps before 0.5.46 wrote functions inside tables (TRAIT_SHORT...) as strings of their source: made code again.
  const fnText = /^\\s*(async\\s+)?(function\\b|\\([^()]*\\)\\s*=>|[A-Za-z_$][\\w$]*\\s*=>)/;
  const revive = (o, d) => {
    if (!o || typeof o !== "object" || d > 3) return;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === "string" && fnText.test(v)) { try { const f = (0, eval)("(" + v + ")"); if (typeof f === "function") o[k] = f; } catch (_) {} }
      else if (v && typeof v === "object") revive(v, d + 1);
    }
  };
  for (const [name] of chunks) if (/^const /.test(name)) { try { revive(window[name.slice(6)], 0); } catch (_) {} }
  // Dumps made before 0.5.34 wrote Sets as {}: rebuild them (the legendary set from LEGENDARY_IDS, the rest empty).
  for (const n of ["LEGENDARY_ID_SET", "ALL_CATCHABLE_IDS", "NEVER_WILD_IDS", "ACHX_NOT_IN_TOTAL", "BFX_LEGACY_MOVES", "GEN2_ONLY_TRAINER_KEYS", "MISCLICK_ITEM_IDS", "TOWER_BG_TYPES"]) {
    const v = window[n];
    if (v && !(v instanceof Set) && typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length) window[n] = new Set(n === "LEGENDARY_ID_SET" && Array.isArray(window.LEGENDARY_IDS) ? LEGENDARY_IDS : []);
  }
  // Seeded generator in place of the game's (same calls: rng(), seedRng(n), getRngSeed()).
  let s = 1;
  window.seedRng = x => { s = x >>> 0; };
  window.getRngSeed = () => s;
  window.rng = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  // Max HP helpers of the run (no mutations, augments or weight changes in tests).
  if (typeof wgMaxHp !== "function") window.wgMaxHp = (m, hp) => hp;
  if (typeof mutPct !== "function") window.mutPct = () => 0;
  if (typeof augMult !== "function") window.augMult = () => 1;
  // Not in the dump: a move its target is immune to (type chart 0x). The game then uses Struggle (typeless,
  // power 50) instead, so an "immune" target still takes damage.
  if (typeof _immuneTo !== "function") window._immuneTo = (a, mv, d) => !!mv && !mv.typeless && !mv.noDamage && typeof getTypeEffectiveness === "function" && getTypeEffectiveness(mv.type || "Normal", (d && d.types) || ["Normal"]) === 0;
  window.__engineStubs = [];
  const real = window.runBattle;
  if (typeof real === "function") {
    window.runBattle = function (...args) {
      const fresh = (() => { try { return structuredClone(args); } catch (_) { return null; } })();
      for (let k = 0; k < 60; k++) {
        try { return real.apply(this, k === 0 || !fresh ? args : structuredClone(fresh)); }
        catch (err) {
          const call = /^(\\S+) is not a function/.exec(err.message), undef = /^(\\S+) is not defined/.exec(err.message);
          const n = (call || undef) && (call || undef)[1].replace(/^.*\\./, "");
          if (!n || typeof window[n] === "function") throw err;
          // A missing name starts out empty (the game keeps plans like _enemyCritPlan null between fights);
          // only one that is called becomes a function. Text helpers give their input back, the rest are
          // "off" (rare effects, other run modes).
          if (undef && !(n in window)) { window[n] = undefined; window.__engineStubs.push(n + "=empty"); continue; }
          window.__engineStubs.push(n + "()");
          window[n] = /^_?en[A-Z]|^_?enT$|^t[A-Z]/.test(n) ? (x => x) : () => undefined;
        }
      }
      throw new Error("runBattle: too many missing helpers");
    };
  }
})();`;
}

module.exports = { enginePath, engineScript };
