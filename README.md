# Tile Combiner

**Version 1.1.2** · Foundry VTT V14 (verified 14.371)

A Foundry VTT module that merges several selected tiles into **one** image tile. The result is baked from what the tiles actually look like on the canvas, so visual effects from [Token Magic FX](https://foundryvtt.com/packages/tokenmagic) filters (for example the Bailey Wiki "Replace Color" and "Random Overlay Terrain" macros) are kept in the new image. The new tile carries no filters itself.

## Installation

In Foundry, go to **Add-on Modules → Install Module** and paste this into **Manifest URL**:

```
https://github.com/tylerzmcgrew/tile-combiner/releases/latest/download/module.json
```

Or download `tile-combiner.zip` from the [latest release](https://github.com/tylerzmcgrew/tile-combiner/releases/latest) and unzip it into a folder named `tile-combiner` inside your Foundry `Data/modules/` folder (the folder name must match, or Foundry will not update it).

Then enable **Tile Combiner** in your world under **Manage Modules**.

## Features

- **Combine Selected Tiles** button in the Tiles controls (left toolbar, same style as the other tools). Select two or more tiles and click it.
- Choose whether to **combine and delete** the original tiles or **combine and keep** them. A drop-down menu asks each time, or you can set one option to always apply (see Settings). When originals are kept, the merged tile is placed on top of them.
- **Convert Selected Drawing to Tile** button in the Drawings controls. Renders the selected drawing(s), including text and fills, to a PNG tile. A drop-down menu asks whether to delete or keep the original drawing (or set it to always do one). When several drawings are selected you can also **merge them all into one tile** instead of making one tile per drawing.
- **Quick Edit Selected Drawings** button in the Drawings controls (paintbrush icon). Change lines, fill and text on all selected drawings at once, including removing lines in one step and applying a seamless pattern at full opacity.
- 13 bundled seamless textures (see below).
- Bakes each tile's live mesh, including applied Token Magic FX filters and the random values already rolled, so the overlay matches what you see on the canvas. The new tile carries no filters itself.
- Tiles are layered by elevation, then sort order.
- Export resolution scale: 0.5x, 1.0x or 2.0x.
- Automatic trim of transparent padding (on by default).
- Copies `flags.baileywiki` from the lowest tile onto the merged tile.
- GM only.

## Usage

**Combine tiles**
1. Open the **Tiles** controls and select two or more tiles.
2. Click **Combine Selected Tiles** (object-group icon).
3. Pick **Combine and delete original tiles** or **Combine and keep original tiles** if the menu appears.

**Convert a drawing**
1. Open the **Drawings** controls and select a drawing.
2. Click **Convert Selected Drawing to Tile** (image icon).
3. Pick **Convert and delete original drawings** or **Convert and keep original drawings** if the menu appears. With several drawings selected, also pick **One tile per drawing** or **Merge all drawings into one tile**.

**Quick edit drawings**
1. Open the **Drawings** controls and select one or more drawings.
2. Click **Quick Edit Selected Drawings** (paintbrush icon).
3. Choose what to change. Each section has a "No change" option, so only the parts you pick are touched:
   - **Lines:** remove lines, or set width, color and opacity.
   - **Fill:** no fill, solid color, or a **pattern** (click a thumbnail). Pattern opacity defaults to 100%. You can also point it at your own image.
   - **Text:** remove text, or set the label, font size and color.
4. Click **Apply**. Your choices are remembered on this computer for next time.

Images are saved to `worlds/<your world>/combined-tiles/`.

## Settings

| Setting | Description | Default |
| --- | --- | --- |
| Export Resolution Scale | Texture resolution multiplier (0.5x, 1.0x, 2.0x). | 1.0x |
| Automatic Padding Trim | Crops transparent outer margins around combined tiles and converted drawings. | On |
| Combine Behavior | Ask each time (drop-down), always combine and delete originals, or always combine and keep originals. | Ask each time |
| Multiple Drawings Behavior | When more than one drawing is selected: ask each time (drop-down), always make one tile per drawing, or always merge them into one tile. | Ask each time |
| Drawing to Tile Behavior | Ask each time (drop-down), always convert and delete the original drawing, or always convert and keep it. | Ask each time |

## Bundled patterns

Grass, Sand, Dirt, Mud, Snow, Rock, Rubble, Gravel, Cobblestone, Cracked Earth, Wood Planks, Water and Lava.

The patterns were generated procedurally for this module (`tools/generate_textures.py`) and are released under **CC0 1.0** (public domain), so you can use them anywhere. Each one tiles seamlessly in both directions, and the lowest noise frequencies are removed so there are no big blobs or gradients that make the repeat easy to spot. Each pattern is 1024x1024, so it repeats about every 10 squares on a 100 px grid.

## Notes and limitations

- The merged image is a flat PNG. Filters cannot be edited afterwards, so keep a copy of the original tiles if you may want to change them.
- Filter padding can make the merged tile a little larger than the original footprint. Turn on Automatic Padding Trim to crop it.
- Large scenes at 2.0x can use a lot of memory. If it fails, try 1.0x.

## Translations

All the text is in [`lang/en.json`](lang/en.json). To translate Tile Combiner, copy that file (for example to `lang/de.json`), translate the text on the right of each line (keep the words in `{braces}` as they are), and open a pull request or an issue with the file. It will be added to `module.json`.

## Support

Open an issue at <https://github.com/tylerzmcgrew/tile-combiner/issues>. Please include your Foundry version, the list of active modules, and any errors from the browser console (F12).

## Changelog

What changed in each version: [CHANGELOG.md](CHANGELOG.md).

## AI assistance

This module was written with AI assistance (Claude, by Anthropic). The author describes what it should do, tests it in Foundry and maintains it.

## License

MIT. See [LICENSE](LICENSE).
