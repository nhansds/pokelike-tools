# Bot tests

Run everything with `node tests/run-all.js`.

- `brain.test.js`, `catch.test.js`, `item.test.js`: plain Node tests of `bot_brain.js` (fight model, learning, catch and item scoring).
- `planner.test.js`: scenarios for the route planner, fight simulation and Elite Four order.
- `tower.test.js`: Battle Tower scenarios (bosses, relics, passives, catches, legendaries, menu restart). Both run `bot_play.js` in a headless browser against a small fake game (`harness.js`) and need Playwright (`npm i playwright`, then `npx playwright install chromium`).

The fake game's type chart and base stats are standard values typed in for the tests. On pokelike.xyz the bot reads the game's own data.

To add a scenario, copy a `test(...)` block in `planner.test.js`: build a team with `mon(speciesId, level, hpFraction, moveTier)`, a map with `buildMap([[...path 1 nodes], [...path 2 nodes]])`, then check `pick()`.
