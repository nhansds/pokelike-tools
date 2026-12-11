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

The fake game's type chart and base stats are standard values typed in for the tests. On pokelike.xyz the bot reads the game's own data.

To add a scenario, copy a `test(...)` block in `planner.test.js`: build a team with `mon(speciesId, level, hpFraction, moveTier)`, a map with `buildMap([[...path 1 nodes], [...path 2 nodes]])`, then check `pick()`.
