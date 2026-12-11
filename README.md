# Pokelike Tools

A Chrome extension for [pokelike.xyz](https://pokelike.xyz/) with a play bot that learns from its own games,
plus a fast reset patch and a shiny starter hunt.

> Unofficial fan-made helper. Not affiliated with Pokelike or Pokémon. Forked from
> [nhansds/pokelike-tools](https://github.com/nhansds/pokelike-tools).

## Install

1. Download or clone this repository.
2. Open `chrome://extensions/` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the repository folder.
4. Open [pokelike.xyz](https://pokelike.xyz/) and click the extension icon.

To update: pull or download the new files, click the reload button on the extension's card in
`chrome://extensions/`, then refresh the game tab.

## The popup

| Section | What it does |
|---|---|
| **Bot → Play bot** | Plays the game for you (story or Battle Tower, see below). |
| **Helpers → Fast reset** | Removes the game's artificial delays when resetting a run. |
| **Helpers → Shiny starter hunt** | Resets until the starter in your TEAM panel is shiny, then stops. Start a run first. |
| **Log → Copy new log** | Copies a short text log of what happened since your last copy (hard fights, decisions, runs, what the bot learned). |
| **Log → Copy everything** | Copies all stored data as JSON. |
| **More** | Reset the shiny counter, or print a shiny-detection snapshot to the page console. |

The popup and the on-page badges take their font and colours from the game. The bot and the shiny hunt both
drive the game, so turning one on turns the other off.

## Play bot

It never plays ranked, Soul Link or verified runs, never plays a Hardcore tower run, and never uploads anything.
Everything it learns stays in this browser's `localStorage` on pokelike.xyz.

### Story mode

Plays Johto by default (Kanto with `pokelikeBotRegion`) through all eight gyms, the Elite Four and the Champion,
and starts the next run by itself after a win or a loss.

- **Route:** plans the whole path to the gym. Levels matter most, so it favours trainers (the best XP). It also
  weighs move upgrades, items, catches, HP and the chance of losing each fight, heals before the gym when it
  needs to, and makes Silver a goal of its own. It can reroll a bad first map.
- **Fights:** simulates each known fight (gym leaders from the game's own data, trainer types, wild levels) and
  sets the team order and held items before it. Where it can, it plays the fight out with the game's own battle
  engine on copies of both teams (passives, relics, items and crits included), putting the run's random generator
  back afterwards so the run's luck is unchanged; otherwise it uses its own simpler simulation. In the copied log,
  `game96` is the game engine's win chance and `sim96` the bot's own.
- **Relics (tower):** each in-fight relic on offer is also played out with the game's engine against the next
  boss, with and without it, and scaled against Power Bracer. Its value is half that measurement and half a
  hand-set score (which also covers later fights). Relics that act outside fights (levels, XP, catches,
  shinies) keep the hand-set score. Measured relics are marked `~` in the log.
- **Catches (tower):** each catch card is also played on the game's engine against the next boss and the
  region's last boss: added to the team, or with a full team in place of the two members it would most likely
  replace (never the carry). It is played in the form it will have at that level and with its line's permanent
  stat buffs. The gain counts in Power Bracer units (Bracer = 0.4 catch points, tuned on real fights) and is blended half and half
  with the hand score. Measured catches are marked `~` in the log.
- **Build plan (tower):** the bot picks the passives to build around the carry by playing them on the game's
  engine: every passive type at level 1 and 2 against the next boss and the region's last boss, then the best
  combinations of up to five teammate slots, played with stand-in teammates. Catches of a planned type get a
  share of the plan's gain, members holding a planned slot are kept, and relics are measured on the planned
  team (so Flame Plate counts when the plan has Fire). See it with `buildPlan()`.
- **Coverage (tower):** a Pokemon has one move, picked from its own types. Against a type it can't hurt, the game
  swaps it for Struggle (typeless, power 50), so an Electric carry is walled by Ground bosses like Quagsire. The bot
  finds the foes in the region's bosses ahead that the carry's move barely hurts, gives catches that hit them hard
  extra value, and keeps the teammate that covers them. See it with `coverage()`.
- **Levels (tower):** route planning plays the next boss on the game's engine with the team 0-24 levels higher, so
  a path's trainer and battle levels count by what they really do against that boss. When the boss is lost at
  today's levels, catch nodes count much less. With the engine, a catch node counts as what its passive does to
  that boss: one more passive level is played on the engine, so passives and levels are compared in one currency. Relics and passives are measured against a fight that is a
  contest: an easy boss is played some levels higher for the measurement.
- **Tuned on real fights:** the hand-set relic values and passive weights were fitted to the game's real battle
  engine: boss fights from every region's gym leaders and Elite Four (with their held items and passive bonuses),
  then refit on carry builds (the carry 8 levels above teammates chosen for passives). 33 relics that work for any
  team got a correction (Hard Stone, Iron Ball, Rock Incense, Dusk Stone x3; Smooth Rock x3; Poison Barb x1.9;
  Wise Glasses x1.5; Power Herb x0.46), and each passive's weight was rescaled.
  `node tests/tune.js` repeats it (see `tests/README.md`).
- **Passives (tower):** each passive's weight is half a hand-set weight and half what one more level of it does in
  the next boss fight on the game's engine (Bug, which gives levels after fights, keeps the hand weight).
- **Catches, items, Move Tutors, Wonder Trades:** picks what helps most against the gyms still ahead,
  favouring Pokémon that can carry. With a full team it only replaces a member for a clearly better one.
- **Screens:** handles Eevee's evolution choice, evolution animations, legendaries, badge and Play Again screens.

### Battle Tower (Normal)

Build the run around one carry, the starter (Aerodactyl by default):

- Picks relics for the carry: attack, healing and snowballing boosts rank highest. It replaces weaker relics
  when a better one comes up after a boss.
- Catches for passives (type traits), valued by how much each one helps the carry. For example, Speed passives
  do little for a carry that is already fast. It rerolls catch cards.
- Gives Move Tutors and the best held items to the carry, and lets legendaries join when they beat the
  member they replace.
- Plans each map around that map's boss and starts the next tower run by itself (Play Again, then
  Resume Tower → Normal → the stage → Enter Tower).

### How it learns

- A fight model that learns how much level, move power, type matchup, Speed and HP decide fights.
- What each map node really gives (levels, move upgrades, HP lost, runs ended).
- Which catches and items show up in runs that go further.
- In the tower: which relics and passives show up in runs that beat more bosses.

### Settings

Set in the game tab's console, e.g. `localStorage.setItem("pokelikeBotRegion", "kanto")`.

| Key | Default | Meaning |
|---|---|---|
| `pokelikeBotRegion` | `johto` | Story region: `johto` or `kanto`. |
| `pokelikeBotStarter` | random | Story starter, e.g. `Cyndaquil`. |
| `pokelikeBotTowerStarter` | `Aerodactyl` | Tower starter. |
| `pokelikeBotTowerStage` | `Kanto` | Tower stage to enter after a run ends. |
| `pokelikeBotTargetBadges` | no limit | Stop after this many badges, e.g. `1`. |
| `pokelikeBotAutoRestart` | on | `0`: stop after each run instead of starting the next. |
| `pokelikeBotAutoCatch` | on | `0`: choose catches yourself. |
| `pokelikeBotAutoItems` | on | `0`: choose and use items yourself. |
| `pokelikeBotLearning` | on | `0`: fixed rules, no learned decisions. |
| `pokelikeBotReroll` | on | `0`: never reroll the first story map. |
| `pokelikeBotSimRuns` | `12` | Fights per estimate when the bot plays a fight on the game's engine (4-200). More is steadier and slower. |
| `pokelikeBotBuildPlan` | (on) | `"0"` turns the build planner off: no plan for catches, relics measured on the team you have. |
| `pokelikeBotDexBonus` | `0.8` | Extra catch value for a species you have never caught (fills the Pokédex). `0` turns it off; higher favours new species more.  Tower: only on stages already cleared. |

`pokelikeBotMode` (`story`/`tower`) is set by the bot itself from the last run it saw.

### Console commands

On pokelike.xyz, `__pokelikeBot.<command>()`:

| Command | |
|---|---|
| `status()`, `version` | What it is doing; its version. |
| `start()`, `stop()` | Start or stop without the popup. |
| `plan()` | Its view of the next gym or boss. |
| `fights()`, `routes()`, `decisions()` | The stored logs. |
| `clearFights()`, `clearRoutes()` | Clear those logs. |
| `brain()`, `resetBrain()` | What story mode learned; forget it. |
| `towerLearned()`, `resetTowerLearn()` | What tower mode learned; forget it. |
| `towerSnapshot()` | The tower run in progress (carry, passives, relics, team). |
| `relicGaps()` | Tower relics the bot has no score for yet. |
| `buildPlan()` | The passive build for the carry, chosen on the game's engine, with the runners-up. |
| `coverage()` | Boss foes ahead that the carry's move barely hurts (0x means Struggle), and the teammate covering each. |
| `passiveVsLevels()` | One more level of each passive vs the next boss, priced in levels; and what a catch node counts now. |
| `dumpGameCode()` | Saves the whole game's code and Pokedex as a file, for the offline tower simulator (several MB; keep it private, don't commit it). |
| `bossCurve()` | Next boss win chance on the game's engine at +0..24 levels (used by route planning). |
| `passiveWeights()` | Passive weights: hand-set, measured on the game's engine, learned, and used. |
| `starters()` | Ranks your tower starters as carries (open the tower starter screen first). |
| `dumpBattleCode()` | Downloads the game's battle code (damage, passives, relics, items) as a readable file, to work out its exact maths. Read-only. |

## Files

| File | |
|---|---|
| `manifest.json`, `service_worker.js` | Extension setup; injects the scripts below into the game tab. |
| `popup.html`, `popup.js` | The popup. |
| `bot_play.js`, `bot_brain.js`, `bot_stop.js` | The play bot, its learning model, and its off switch. |
| `patch.js`, `unpatch.js` | Fast reset on/off. |
| `shiny_hunt.js`, `shiny_stop.js`, `shiny_reset_counter.js`, `shiny_debug.js` | Shiny hunt, its off switch, counter reset, debug snapshot. |
| `tests/` | Bot tests: `node tests/run-all.js` (see `tests/README.md`). |

## Troubleshooting

- **Nothing happens:** make sure you're on `https://pokelike.xyz/`, the extension is enabled, and refresh the tab.
- **The bot stopped:** the badge in the bottom-left says why. If it says it doesn't know a screen, it has printed
  that screen to the console (`F12` → Console).
- **The shiny hunt doesn't start:** start a run first and wait until your starter shows in the TEAM panel.

## Credits

Original extension (fast reset and shiny hunt) by [nhansds](https://github.com/nhansds) —
support them on [Ko-fi](https://ko-fi.com/nhans).

## Disclaimer

Unofficial, made for fun, use at your own discretion. The game can change at any time and break the extension.
