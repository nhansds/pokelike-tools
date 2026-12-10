# Pokelike Speed + Shiny Hunt

A small Chrome extension for [pokelike.xyz](https://pokelike.xyz/) that adds a fast reset patch and an automatic starter shiny hunt helper.

> Unofficial fan-made helper. Not affiliated with Pokelike or Pokémon.

## Features

- Fast reset patch to reduce artificial reset delays.
- Automatic starter shiny hunting after the run starts.
- Detects the current starter from the in-run **TEAM** panel.
- Automatically resets and reselects the same starter.
- Does not use the `R` key, so it should not open the Pokédex by mistake.
- Runs only on `https://pokelike.xyz/*`.
- Uses local browser storage only.

## Manual installation on Chrome / Chromium

1. Download or clone this repository.
2. Make sure the extension files are inside a folder, for example:

   ```text
   pokelike-speed-shiny-hunt/
   ├── manifest.json
   ├── popup.html
   ├── popup.js
   ├── content.js
   └── ...
   ```

3. Open Chrome and go to:

   ```text
   chrome://extensions/
   ```

4. Enable **Developer mode** in the top-right corner.
5. Click **Load unpacked**.
6. Select the extension folder.
7. Open [https://pokelike.xyz/](https://pokelike.xyz/).
8. Click the extension icon and enable:
   - **Fast reset patch**
   - **Auto shiny hunt**

## How to use the shiny hunt mode

1. Start a run and choose your starter normally.
2. Once the run begins and your starter appears in the **TEAM** panel, enable **Auto shiny hunt**.
3. The extension will:
   - check the current starter,
   - reset the run if it is not shiny,
   - reselect the same starter,
   - stop when a shiny starter is detected.

## Play bot (experimental)

Tick **Play bot** in the popup. It plays Johto by default (set `localStorage.pokelikeBotRegion = "kanto"` for Kanto), picks a starter at random (Chikorita, Cyndaquil or Totodile; Charmander or Squirtle in Kanto), walks the map, takes the
move-tier TM when it helps, declines Wonder Trades, clicks **Play Again** after a defeat, clicks **Next Map** after each badge, and stops at the badge target (all 8 by default).
It also **chooses catches**: it scores each wild Pokémon on final-evolution stats, type coverage and
resistances against all remaining gyms of the region (nearer gyms count more), and new types for the team,
then catches the best one (free while the team has fewer than 6). With a full team it flees.
It also **chooses items**: each offered item is valued by what it adds to the Pokémon that gains most
(type boosters on matching attackers, Choice Band only on physical ones, Moon Stone / Rare Candy / TM as
levels or move upgrades), and it skips when nothing is worth it. Held items in the bag are equipped on
the best holder and usable items are used right away (Sacred Ash is kept until someone faints).
Item, TM and Move Tutor choices plan around **the next gym's real team** (the game's own gym leader data):
each Pokémon's strength against it counts its move (power, STAB, type effectiveness, attack stat), its
level against the gym's levels, and how hard the gym's types hit it back. `__pokelikeBot.plan()` shows it.
Before every fight node it **picks the lead** (with the game's own swap-lead action): the healthy
Pokémon that does best against that fight's foes (the gym's real team, a trainer's types, or a wild
Pokémon of that level). Route predictions assume that lead. The console logs each swap.
Team-swap choices are left to you for now. It refuses to run in ranked mode or Soul Link.

**It learns from its own games** (stored in this browser's `localStorage` on pokelike.xyz; the bot itself never uploads it):

- a fight model that learns how much level, move power, type matchup and HP decide wins;
- what each map node type really gives (levels, move upgrades, HP, how often a run ended there);
- how much stronger a move gets per tier;
- which caught types and taken items show up in runs that earn badges.

Route choices weigh levels against move upgrades through that model, push for XP while the gym looks hard,
and prefer safety once it looks easy. The console logs every route choice with its scores.

Console helpers on pokelike.xyz: `__pokelikeBot.brain()` (what it learned), `__pokelikeBot.resetBrain()`,
`__pokelikeBot.fights()`. The popup's **Copy fight log + learning** button copies both as JSON.

Settings (`localStorage` keys): `pokelikeBotStarter` (starter name), `pokelikeBotTargetBadges` (default: no limit, the bot plays through the Elite Four and the Champion; set e.g. `"1"` to stop after the first badge),
`pokelikeBotLearning` = `"0"` for fixed rules, `pokelikeBotAutoRestart` = `"0"` to start runs yourself,
`pokelikeBotAutoCatch` = `"0"` to choose catches yourself, `pokelikeBotAutoItems` = `"0"` to choose and use items yourself.

### Battle Tower (Normal)

Start a Normal tower run yourself, then turn the bot on. On the starter screen it picks Aerodactyl (change it with `localStorage.setItem("pokelikeBotTowerStarter", "Name")`). It plays the run around one carry (the starter):
it plans each map around that map's boss (the region's three bosses are known from the start), picks relics
that suit the team's types, prefers catches that complete trait tiers, and sets order and items before each boss.
When a tower run ends it starts the next one by itself: Play Again, then back through the tower menu (Resume Tower, Normal, the stage, Enter Tower). The stage is Kanto unless you set `localStorage.setItem("pokelikeBotTowerStage", "Johto")`. It remembers whether you last played the tower or story (`pokelikeBotMode`). Set `localStorage.setItem("pokelikeBotAutoRestart", "0")` to make it stop after each run instead. It never clicks Hardcore and will not play a Hardcore tower run.

## Updating the extension manually

1. Download the latest version.
2. Replace the old files with the new ones, or clone/pull the latest repository.
3. Go to `chrome://extensions/`.
4. Click the reload button on the extension card.
5. Refresh Pokelike.

## Troubleshooting

### The extension does nothing

- Make sure you are on `https://pokelike.xyz/`.
- Make sure the extension is enabled in `chrome://extensions/`.
- Refresh the Pokelike page after enabling the extension.

### The shiny hunt does not start

- Start a run first.
- Wait until your starter is visible in the left **TEAM** panel.
- Then enable **Auto shiny hunt**.

### The extension is too fast or unstable

Disable **Auto shiny hunt**, refresh the game, then enable it again after the run is stable.

### A shiny is detected incorrectly

Open the browser console with `F12`, check the extension logs, and report what was detected.

## Privacy

This extension does not collect, sell, or transmit personal data.

It only uses browser local storage to remember extension settings such as whether the fast reset patch or shiny hunt mode is enabled.

## Credits

Created by [nhansds](https://github.com/nhansds).

Support the project on Ko-fi: [https://ko-fi.com/nhans](https://ko-fi.com/nhans)

## Disclaimer

This is an unofficial tool made for fun. Use it at your own discretion. The game may change at any time and break the extension.
