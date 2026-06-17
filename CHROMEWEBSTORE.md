# Chrome Web Store listing draft

## Extension name
Pokelike Speed + Shiny Hunt

## Version
1.0.0

## Short description
Fast reset patch and automatic starter shiny hunting helper for pokelike.xyz.

## Detailed description
Pokelike Speed + Shiny Hunt adds a small popup for pokelike.xyz with two optional tools:

1. Fast reset patch — reduces artificial reset delays.
2. Auto shiny hunt — automatically resets the current run until the starter in the TEAM panel appears shiny.

The shiny hunt mode detects the starter from the current run TEAM panel, ignores Pokédex screens, and avoids using the R keyboard shortcut. A reset counter and debug button are included for troubleshooting.

Credits: created for and credited to nhansds — https://github.com/nhansds

This is an unofficial helper extension for pokelike.xyz. It is not affiliated with Pokelike, Pokémon, Nintendo, Game Freak, or The Pokémon Company.

## Privacy disclosure draft
This extension does not collect, sell, transmit, or store personal data on external servers. It only stores local toggle settings and a local reset counter using Chrome storage. It only runs on https://pokelike.xyz/*.

## Permissions explanation
- storage: saves the ON/OFF state and reset counter locally.
- scripting: injects the speed patch and shiny hunt script into pokelike.xyz when enabled.
- tabs: detects the active pokelike.xyz tab so the popup can apply the selected mode.
- host permission https://pokelike.xyz/*: limits the extension to Pokelike.

## Category suggestion
Fun

## Support URL
https://github.com/nhansds
https://ko-fi.com/nhans

## Recommended visibility for first submission
Unlisted first, then Public after review/testing.
