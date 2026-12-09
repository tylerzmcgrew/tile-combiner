# Changelog

## Unreleased

- All the text is now in a language file (`lang/en.json`), so Tile Combiner can be translated. Nothing looks different in English.

## 1.1.1

- Fixed for Foundry 14, which keeps a tile's position at its centre: **Combine Selected Tiles** cut the tiles off and made the combined tile the wrong size, and combined tiles and tiles made from drawings were placed off by half their size. They now line up with what they were made from.
- Fixed: a rotated tile was cut off at its corners when combined.
- Fixed: a polygon or freehand drawing turned into a tiny tile (Foundry 14 keeps only its points, not its size).
- Tiles with the same sort are stacked in the combined image in the order the canvas draws them.
- Tested on Foundry 14.371.

## 1.1.0

- New **Combine Selected Tiles** button in the Tiles controls, styled like the other tools.
- Choose to **combine and delete** or **combine and keep** the original tiles, with a drop-down prompt or a setting to always do one.
- **Automatic Padding Trim** is now on by default.
- New **Convert Selected Drawing to Tile** button in the Drawings controls. Convert one drawing, make one tile per drawing, or merge several drawings into one tile. Choose whether to keep or delete the original drawings.
- New **Quick Edit Selected Drawings** button in the Drawings controls: change lines, fill and text on all selected drawings at once, including removing lines in one step.
- 13 bundled seamless CC0 patterns for drawing fills: grass, sand, dirt, mud, snow, rock, rubble, gravel, cobblestone, cracked earth, wood planks, water and lava. Custom images also work.
- Updated for current Foundry V14 APIs.

## 1.0.0

First public release.

- Merge multiple selected tiles into a single image tile.
- Bakes each tile's live mesh, including Token Magic FX filter results, into the merged image.
- Settings for export resolution scale and automatic padding trim.
- Preserves `flags.baileywiki` on the merged tile.
