# Bot tests

Run everything with `node tests/run-all.js`.

- `brain.test.js`, `catch.test.js`, `item.test.js`: plain Node tests of `bot_brain.js` (fight model, learning, catch and item scoring).
- `planner.test.js`: scenarios for the route planner, fight simulation and Elite Four order.
- `tower.test.js`: Battle Tower scenarios (bosses, relics, passives, catches, legendaries, menu restart). Both run `bot_play.js` in a headless browser against a small fake game (`harness.js`) and need Playwright (`npm i playwright`, then `npx playwright install chromium`).

- `engine.test.js`: the bot's engine-based decisions (fight odds, the level curve, catch and relic measurement) on the
  game's **real** battle engine. It needs a dump of the game's battle code, made in the game with
  `__pokelikeBot.dumpBattleCode()` (or `dumpGameCode()`): it lives in `tests/.engine/` (committed, with the game
  owner's permission), in a private clone next to this repo (`../pokelike-engine/`, a private GitHub repository for
  the dumps), or set `POKELIKE_ENGINE=/path/to/file.js`. Without it the file is skipped. `real-engine.js` loads the
  dump into the test page: a seeded random generator stands in for the game's, and the few helpers missing from
  the dump (text, rare effects, other run modes) are switched off when the engine first asks for them.

- `tune.js` (not a test, run by hand): `node tests/tune.js 90 out.json` plays 90 scenarios on the real engine. The
  bosses are every region's gym leader and Elite Four team from the game's data, with their held items and 0-2
  passive levels on top. Our side gets varied teams, a carry with a held item, and 0-2 relics. In each scenario it
  measures every fight relic, every passive and some catch cards the way the bot does in a run, next to the hand
  values. The summary gives the per-relic and per-passive ratios and the catch scale used for RELIC_TUNE, TRAIT_W
  and CATCH_PB_POINTS in `bot_play.js`. `START=1000` plays another set of scenarios, to check a tuning on fights
  it was not fitted to; `CARRY=1` plays carry builds (the carry 8 levels above teammates chosen for passives).

- `sim/tower-sim.js` (not a test, run by hand): **the whole game, offline**. `node tests/sim/tower-sim.js 10 4
  Thundurus` plays 10 Battle Tower runs of stage 4 with Thundurus. The game's own code (the `dumpGameCode()` dump
  in `tests/.engine/`) runs in a headless page on a bare skeleton of its screens, with the Pokedex served locally:
  its own maps, region bosses, wild Pokemon, trainers, catch, item and relic offers. The bot (`bot_brain.js` +
  `bot_play.js`) plays it through the page, as in the browser, on a fast-forwarded clock (about 20 s a run). Each
  run prints how many bosses it beat and the last team. `SEED=n` changes the luck (the game's generator and
  Math.random are seeded), `VERBOSE=1` prints the bot's log and every screen. What the dump lacks is stood in:
  the run-verification helpers as they behave with verification off, a starter in the Hall of Fame (legendaries
  are offered from egg entries), and, for dumps made before 0.5.45, the fight screen (`runBattle`, then HP and
  held items back, +2 levels for the survivors, evolutions). Names the game calls that are missing become empty
  functions, listed at the end as "stubs called".

The fake game's type chart and base stats are standard values typed in for the tests. On pokelike.xyz the bot reads the game's own data.

To add a scenario, copy a `test(...)` block in `planner.test.js`: build a team with `mon(speciesId, level, hpFraction, moveTier)`, a map with `buildMap([[...path 1 nodes], [...path 2 nodes]])`, then check `pick()`.
