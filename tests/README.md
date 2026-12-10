# Bot tests

Run everything with `node tests/run-all.js`.

- `brain.test.js`, `catch.test.js`, `item.test.js`: plain Node tests of `bot_brain.js` (fight model, learning, catch and item scoring).
- `planner.test.js`: scenarios for the route planner, fight simulation and Elite Four order.
- `tower.test.js`: Battle Tower scenarios (bosses, relics, passives, catches, legendaries, menu restart). Both run `bot_play.js` in a headless browser against a small fake game (`harness.js`) and need Playwright (`npm i playwright`, then `npx playwright install chromium`).

- `engine.test.js`: the bot's engine-based decisions (fight odds, the level curve, catch and relic measurement) on the
  game's **real** battle engine. It needs a dump of the game's battle code, made in the game with
  `__pokelikeBot.dumpBattleCode()`: put the file in `tests/.engine/` (git-ignored: it is the game's code, never
  committed) or set `POKELIKE_ENGINE=/path/to/file.js`. Without it the file is skipped. `real-engine.js` loads the
  dump into the test page: a seeded random generator stands in for the game's, and the few helpers missing from
  the dump (text, rare effects, other run modes) are switched off when the engine first asks for them.

The fake game's type chart and base stats are standard values typed in for the tests. On pokelike.xyz the bot reads the game's own data.

To add a scenario, copy a `test(...)` block in `planner.test.js`: build a team with `mon(speciesId, level, hpFraction, moveTier)`, a map with `buildMap([[...path 1 nodes], [...path 2 nodes]])`, then check `pick()`.
