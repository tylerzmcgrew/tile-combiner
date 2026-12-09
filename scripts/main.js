const MODULE_ID = "tile-combiner";

/* ------------------------------------------------------------------ */
/*  Settings                                                           */
/* ------------------------------------------------------------------ */

Hooks.once("init", () => {
  console.log("Tile Combiner v1.1.0 | Initializing");

  game.settings.register(MODULE_ID, "resolutionScale", {
    name: "Export Resolution Scale",
    hint: "Multiplier for texture resolution (0.5x for performance, 1.0x normal, 2.0x high definition).",
    scope: "world",
    config: true,
    type: Number,
    default: 1.0,
    choices: {
      0.5: "0.5x (Performance)",
      1.0: "1.0x (Standard)",
      2.0: "2.0x (High Definition)"
    }
  });

  game.settings.register(MODULE_ID, "autoTrim", {
    name: "Automatic Padding Trim",
    hint: "Crop transparent outer margins around combined tiles and converted drawings.",
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register(MODULE_ID, "combineMode", {
    name: "Combine Behavior",
    hint: "What happens to the original tiles when you combine them. 'Ask each time' shows a drop-down menu with both options; the other two choices skip the menu and always do that option.",
    scope: "world",
    config: true,
    type: String,
    default: "ask",
    choices: {
      ask: "Ask each time (drop-down menu)",
      delete: "Always combine and delete original tiles",
      keep: "Always combine and keep original tiles"
    }
  });

  game.settings.register(MODULE_ID, "drawingConvertMode", {
    name: "Drawing to Tile Behavior",
    hint: "What happens to the original drawing when you convert it to a tile. 'Ask each time' shows a drop-down menu with both options; the other two choices skip the menu and always do that option.",
    scope: "world",
    config: true,
    type: String,
    default: "ask",
    choices: {
      ask: "Ask each time (drop-down menu)",
      delete: "Always convert and delete original drawing",
      keep: "Always convert and keep original drawing"
    }
  });

  game.settings.register(MODULE_ID, "drawingMergeMode", {
    name: "Multiple Drawings Behavior",
    hint: "What happens when you convert more than one drawing at once. 'Ask each time' adds a drop-down menu to the prompt; the other two choices skip it and always do that option. Has no effect when only one drawing is selected.",
    scope: "world",
    config: true,
    type: String,
    default: "ask",
    choices: {
      ask: "Ask each time (drop-down menu)",
      separate: "Always make one tile per drawing",
      merge: "Always merge all drawings into one tile"
    }
  });

  // Remembers the last Quick Edit choices on this computer (not shown in the settings window)
  game.settings.register(MODULE_ID, "quickEditLast", {
    scope: "client",
    config: false,
    type: Object,
    default: {}
  });
});

/* ------------------------------------------------------------------ */
/*  Scene control buttons (native, same style as the other tools)      */
/* ------------------------------------------------------------------ */

// Only one operation at a time; also swallows a double-fire of onClick + onChange.
let busy = false;
function guarded(fn) {
  return async (...args) => {
    if (busy) return;
    busy = true;
    try {
      await fn(...args);
    } finally {
      setTimeout(() => { busy = false; }, 400);
    }
  };
}

function addControlTool(controls, groupName, tool) {
  // V13+/V14: controls is an object keyed by group name, tools is an object keyed by tool name.
  let group = null;
  if (Array.isArray(controls)) group = controls.find(c => c.name === groupName);
  else if (controls instanceof Map) group = controls.get(groupName);
  else group = controls?.[groupName];
  if (!group) return;

  if (Array.isArray(group.tools)) {
    if (!group.tools.some(t => t.name === tool.name)) group.tools.push(tool);
  } else if (group.tools instanceof Map) {
    group.tools.set(tool.name, tool);
  } else {
    group.tools ??= {};
    const orders = Object.values(group.tools).map(t => Number(t?.order) || 0);
    tool.order = Math.max(0, ...orders) + 1;
    group.tools[tool.name] = tool;
  }
}

Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user.isGM) return;

  const combine = guarded(() => combineSelectedTiles());
  addControlTool(controls, "tiles", {
    name: "combine-tiles",
    title: "Combine Selected Tiles",
    icon: "fa-solid fa-object-group",
    visible: true,
    button: true,
    onChange: combine,
    onClick: combine
  });

  const quickEdit = guarded(() => quickEditSelectedDrawings());
  addControlTool(controls, "drawings", {
    name: "quick-edit-drawings",
    title: "Quick Edit Selected Drawings",
    icon: "fa-solid fa-paintbrush",
    visible: true,
    button: true,
    onChange: quickEdit,
    onClick: quickEdit
  });

  const convert = guarded(() => convertSelectedDrawingsToTiles());
  addControlTool(controls, "drawings", {
    name: "drawing-to-tile",
    title: "Convert Selected Drawing to Tile",
    icon: "fa-solid fa-image",
    visible: true,
    button: true,
    onChange: convert,
    onClick: convert
  });
});

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function getFilePicker() {
  return foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
}

function getLoadTexture() {
  return foundry.canvas?.loadTexture ?? globalThis.loadTexture;
}

/**
 * Foundry 14 keeps a tile's x and y at its centre; earlier versions at its top-left corner. Ask a tile on the canvas
 * which (its bounds are where it is really drawn); with none to ask, go by the version.
 */
function tileXYIsCentre() {
  for (const t of canvas.tiles?.placeables ?? []) {
    const b = t.bounds, d = t.document;
    if (!b?.width || !d.width) continue;
    return Math.abs(b.x + b.width / 2 - d.x) < Math.abs(b.x - d.x);
  }
  return (game.release?.generation ?? 13) >= 14;
}

/** The x and y to give a new tile whose top-left corner is (left, top). */
function tileXY(left, top, width, height) {
  return tileXYIsCentre() ? { x: left + width / 2, y: top + height / 2 } : { x: left, y: top };
}

/** A tile's centre in scene pixels, wherever its x and y are kept. */
function tileCentre(tile) {
  const d = tile.document;
  return tileXYIsCentre() ? { x: d.x, y: d.y } : { x: d.x + d.width / 2, y: d.y + d.height / 2 };
}

/** The box round a tile as drawn (turned with its rotation), in scene pixels. */
function tileBox(tile) {
  const d = tile.document, c = tileCentre(tile), rad = (d.rotation || 0) * (Math.PI / 180), cos = Math.cos(rad), sin = Math.sin(rad);
  const xs = [], ys = [];
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const px = dx * d.width / 2, py = dy * d.height / 2;
    xs.push(c.x + px * cos - py * sin); ys.push(c.y + px * sin + py * cos);
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** A drawing's width and height: from its shape, or (a polygon or freehand line, which has only points) from its points. */
function drawingSize(doc) {
  let w = doc.shape?.width ?? 0, h = doc.shape?.height ?? 0;
  const pts = doc.shape?.points ?? [];
  if ((!w || !h) && pts.length >= 2) {
    for (let i = 0; i + 1 < pts.length; i += 2) { w = Math.max(w, pts[i]); h = Math.max(h, pts[i + 1]); }
  }
  return { w, h };
}

function getScale() {
  return Number(game.settings.get(MODULE_ID, "resolutionScale")) || 1;
}

/** Render a display object into a render texture, translated only (no rescaling). */
function renderObject(displayObject, renderTexture, matrix, clear) {
  canvas.app.renderer.render(displayObject, { renderTexture, clear, transform: matrix });
}

/**
 * Render a tile's LIVE mesh (with its currently applied Token Magic filters and the
 * exact random values already rolled) straight into the target RenderTexture.
 * This keeps filter area, scale and offsets identical to the canvas, which is what
 * makes the Random Overlay come out the same as on screen.
 */
function renderTileInto(tile, renderTexture, matrix, clear) {
  const mesh = tile.mesh;
  if (!mesh) return false;

  const saved = { alpha: mesh.alpha, visible: mesh.visible, renderable: mesh.renderable };
  try {
    mesh.visible = true;
    mesh.renderable = true;
    mesh.alpha = tile.document.alpha ?? 1;
    renderObject(mesh, renderTexture, matrix, clear);
    return true;
  } catch (e) {
    console.warn(`Tile Combiner: live mesh render failed for tile ${tile.document.id}`, e);
    return false;
  } finally {
    mesh.alpha = saved.alpha;
    mesh.visible = saved.visible;
    mesh.renderable = saved.renderable;
  }
}

async function renderTileFallback(tile, renderTexture, matrix, clear) {
  const doc = tile.document;
  const texturePath = doc.texture?.src;
  if (!texturePath) return;
  const texture = await getLoadTexture()(texturePath);
  if (!texture) return;

  const sprite = new PIXI.Sprite(texture);
  sprite.anchor.set(0.5, 0.5);
  sprite.width = doc.width;
  sprite.height = doc.height;
  const centre = tileCentre(tile);
  sprite.position.set(centre.x, centre.y);
  sprite.rotation = (doc.rotation || 0) * (Math.PI / 180);
  sprite.alpha = doc.alpha ?? 1;
  if (tile.mesh?.filters?.length) sprite.filters = [...tile.mesh.filters];

  const holder = new PIXI.Container();
  holder.addChild(sprite);
  renderObject(holder, renderTexture, matrix, clear);
  holder.destroy({ children: true });
}

/**
 * Render a Drawing's shape and text (no selection frame / handles) into the texture.
 */
function renderDrawingInto(drawing, renderTexture, matrix, clear) {
  const keep = new Set([drawing.shape, drawing.text].filter(Boolean));
  const savedChildren = [];
  const saved = { alpha: drawing.alpha, visible: drawing.visible, renderable: drawing.renderable };

  try {
    // Hide everything that is not the actual artwork (frame, handles, control icons...)
    for (const child of drawing.children) {
      savedChildren.push([child, child.visible]);
      if (!keep.has(child)) child.visible = false;
    }
    // Make sure the artwork itself is drawable even if the drawing is hidden/dimmed in the GM view
    for (const child of keep) {
      if (!savedChildren.some(([c]) => c === child)) savedChildren.push([child, child.visible]);
      child.visible = true;
      child.renderable = true;
    }
    drawing.visible = true;
    drawing.renderable = true;
    drawing.alpha = 1;
    renderObject(drawing, renderTexture, matrix, clear);
    return true;
  } catch (e) {
    console.warn(`Tile Combiner: drawing render failed for ${drawing.document.id}`, e);
    return false;
  } finally {
    for (const [child, visible] of savedChildren) child.visible = visible;
    drawing.alpha = saved.alpha;
    drawing.visible = saved.visible;
    drawing.renderable = saved.renderable;
  }
}

/**
 * Upload a canvas as a PNG into the world's combined-tiles folder and return the file path.
 */
async function uploadCanvasAsImage(exportCanvas, prefix) {
  const FP = getFilePicker();
  const folderPath = `worlds/${game.world.id}/combined-tiles`;
  try {
    await FP.createDirectory("data", folderPath, { notify: false });
  } catch (e) { /* folder already exists */ }

  const blob = await new Promise(resolve => exportCanvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode image.");
  const file = new File([blob], `${prefix}-${Date.now()}.png`, { type: "image/png" });

  const result = await FP.upload("data", folderPath, file, {}, { notify: false });
  if (!result?.path) throw new Error("Image upload failed.");
  return result.path;
}

/**
 * Show a dialog with one drop-down per field.
 * fields: [{ name, label, options: [[value, label], ...] }]
 * Returns an object { name: value } or null if cancelled.
 */
async function promptChoices({ title, okLabel, fields }) {
  const DialogV2 = foundry.applications.api.DialogV2;
  const content = fields.map(f => `
    <div class="form-group">
      <label>${f.label}</label>
      <div class="form-fields">
        <select name="${f.name}">
          ${f.options.map(([value, text], i) => `<option value="${value}"${i === 0 ? " selected" : ""}>${text}</option>`).join("")}
        </select>
      </div>
    </div>`).join("");

  try {
    const result = await DialogV2.prompt({
      window: { title },
      content,
      ok: {
        label: okLabel,
        callback: (event, button) => Object.fromEntries(
          fields.map(f => [f.name, button.form.elements[f.name].value])
        )
      },
      rejectClose: false
    });
    return result && typeof result === "object" ? result : null;
  } catch (e) {
    return null; // dialog closed
  }
}

/**
 * Ask the user whether to delete or keep the originals. Returns "delete", "keep" or null (cancelled).
 */
async function promptKeepOrDelete({ title, label, deleteLabel, keepLabel, okLabel }) {
  const result = await promptChoices({
    title,
    okLabel,
    fields: [{ name: "mode", label, options: [["delete", deleteLabel], ["keep", keepLabel]] }]
  });
  const mode = result?.mode;
  return mode === "delete" || mode === "keep" ? mode : null;
}

/* ------------------------------------------------------------------ */
/*  Combine tiles                                                      */
/* ------------------------------------------------------------------ */

async function combineSelectedTiles() {
  const selectedTiles = canvas.tiles.placeables.filter(t => t.controlled);

  if (selectedTiles.length < 2) {
    ui.notifications.warn("Tile Combiner: Please select at least 2 tiles on the canvas to combine.");
    return;
  }

  // Decide delete vs keep
  let mode = game.settings.get(MODULE_ID, "combineMode");
  if (mode === "ask") {
    mode = await promptKeepOrDelete({
      title: "Combine Selected Tiles",
      label: "When combining",
      deleteLabel: "Combine and delete original tiles",
      keepLabel: "Combine and keep original tiles",
      okLabel: "Combine"
    });
    if (!mode) return; // cancelled
  }
  const keepOriginals = mode === "keep";

  ui.notifications.info(`Tile Combiner: Combining ${selectedTiles.length} tiles...`);

  let renderTexture = null;
  try {
    const scale = getScale();
    const doAutoTrim = game.settings.get(MODULE_ID, "autoTrim");

    // 1. Bounding box of all selected tiles
    let minX = Infinity, minY = Infinity;
    let maxX = -Infinity, maxY = -Infinity;

    for (const tile of selectedTiles) {
      const b = tileBox(tile); // (where it is really drawn, rotation included)
      minX = Math.min(minX, b.minX);
      minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX);
      maxY = Math.max(maxY, b.maxY);
    }

    // Expand by the largest filter padding so filter effects aren't clipped at the edges
    let pad = 0;
    for (const tile of selectedTiles) {
      for (const f of tile.mesh?.filters ?? []) pad = Math.max(pad, f.padding || 0);
    }
    pad = Math.ceil(pad);

    minX = Math.floor(minX - pad);
    minY = Math.floor(minY - pad);
    maxX = Math.ceil(maxX + pad);
    maxY = Math.ceil(maxY + pad);

    const baseWidth = Math.round(maxX - minX);
    const baseHeight = Math.round(maxY - minY);

    if (baseWidth <= 0 || baseHeight <= 0) {
      throw new Error("Invalid bounding dimensions calculated.");
    }

    // 2. Sort so background layers render first
    const sortedTiles = [...selectedTiles].sort((a, b) => {
      if (a.document.elevation !== b.document.elevation) {
        return a.document.elevation - b.document.elevation;
      }
      if (a.document.sort !== b.document.sort) return a.document.sort - b.document.sort;
      // (the same sort: in the order the canvas draws them)
      const kids = a.mesh?.parent?.children ?? [];
      return kids.indexOf(a.mesh) - kids.indexOf(b.mesh);
    });

    // 3. Render each live mesh into one texture, translated only (no rescaling)
    renderTexture = PIXI.RenderTexture.create({
      width: baseWidth,
      height: baseHeight,
      resolution: scale
    });
    const matrix = new PIXI.Matrix().translate(-minX, -minY);

    let first = true;
    for (const tile of sortedTiles) {
      const ok = renderTileInto(tile, renderTexture, matrix, first);
      if (!ok) await renderTileFallback(tile, renderTexture, matrix, first);
      first = false;
    }

    let exportCanvas = await canvas.app.renderer.extract.canvas(renderTexture);
    renderTexture.destroy(true);
    renderTexture = null;

    let finalX = minX;
    let finalY = minY;
    let finalWidth = baseWidth;
    let finalHeight = baseHeight;

    if (doAutoTrim) {
      const trimmed = trimTransparentPadding(exportCanvas, scale);
      exportCanvas = trimmed.canvas;
      finalX = minX + Math.round(trimmed.offsetX / scale);
      finalY = minY + Math.round(trimmed.offsetY / scale);
      finalWidth = Math.round(exportCanvas.width / scale);
      finalHeight = Math.round(exportCanvas.height / scale);
    }

    // 4. Upload image and create the new tile
    const imageUrl = await uploadCanvasAsImage(exportCanvas, "composite");

    const lowest = sortedTiles[0].document;
    const highest = sortedTiles[sortedTiles.length - 1].document;

    // Preserve Baileywiki configuration flags (NOT Token Magic flags, so no filters carry over)
    const cleanFlags = {};
    if (lowest.flags?.baileywiki) {
      cleanFlags.baileywiki = foundry.utils.deepClone(lowest.flags.baileywiki);
    }

    // When keeping the originals, put the merged tile on top of them.
    const elevation = keepOriginals ? highest.elevation : lowest.elevation;
    const sort = keepOriginals
      ? Math.max(...sortedTiles.map(t => t.document.sort)) + 1
      : lowest.sort;

    const [created] = await canvas.scene.createEmbeddedDocuments("Tile", [{
      texture: { src: imageUrl },
      ...tileXY(finalX, finalY, finalWidth, finalHeight),
      width: finalWidth,
      height: finalHeight,
      elevation,
      sort,
      hidden: false,
      flags: cleanFlags
    }]);

    if (!keepOriginals) {
      await canvas.scene.deleteEmbeddedDocuments("Tile", sortedTiles.map(t => t.id));
    }

    // Select the new tile
    try { created?.object?.control({ releaseOthers: true }); } catch (e) { /* not critical */ }

    ui.notifications.info(keepOriginals
      ? "Tile Combiner: Tiles combined. Original tiles were kept."
      : "Tile Combiner: Tiles combined. Original tiles were deleted.");

  } catch (err) {
    console.error("Tile Combiner Error:", err);
    ui.notifications.error("Tile Combiner: Failed during combination. Check console (F12).");
  } finally {
    if (renderTexture) renderTexture.destroy(true);
  }
}

/* ------------------------------------------------------------------ */
/*  Convert drawings to tiles                                          */
/* ------------------------------------------------------------------ */

function toColorNumber(c, fallback = 0) {
  if (c === null || c === undefined) return fallback;
  if (typeof c === "string") {
    try { return foundry.utils.Color.from(c).valueOf(); } catch (e) { return fallback; }
  }
  const n = Number(c);
  return Number.isFinite(n) ? n : fallback;
}

function isCanvasBlank(sourceCanvas) {
  const ctx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  const data = ctx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 0) return false;
  }
  return true;
}

/**
 * Rebuild a drawing from its document data (independent of the live canvas object).
 * Used as a fallback when rendering the live drawing produces an empty image.
 */
async function buildDrawingFromDocument(doc) {
  const { w, h } = drawingSize(doc);
  const container = new PIXI.Container();
  const g = new PIXI.Graphics();

  const strokeWidth = doc.strokeWidth ?? 0;
  const strokeColor = toColorNumber(doc.strokeColor, 0xFFFFFF);
  const strokeAlpha = doc.strokeAlpha ?? 1;
  const fillType = doc.fillType ?? 0;
  const fillColor = toColorNumber(doc.fillColor, 0xFFFFFF);
  const fillAlpha = doc.fillAlpha ?? 0.5;
  const filled = fillType > 0;

  if (strokeWidth > 0) g.lineStyle(strokeWidth, strokeColor, strokeAlpha);

  if (fillType === 2 && doc.texture) {
    try {
      const tex = await getLoadTexture()(doc.texture);
      if (tex) g.beginTextureFill({ texture: tex, color: fillColor, alpha: fillAlpha });
      else g.beginFill(fillColor, fillAlpha);
    } catch (e) {
      g.beginFill(fillColor, fillAlpha);
    }
  } else if (filled) {
    g.beginFill(fillColor, fillAlpha);
  }

  const pts = doc.shape?.points ?? [];
  switch (doc.shape?.type) {
    case "e":
      g.drawEllipse(w / 2, h / 2, w / 2, h / 2);
      break;
    case "p":
    case "f":
      if (pts.length >= 4) {
        const poly = new PIXI.Polygon(Array.from(pts));
        poly.closeStroke = filled;
        g.drawShape(poly);
      }
      break;
    default:
      g.drawRect(0, 0, w, h);
  }
  g.endFill();
  container.addChild(g);

  if (doc.text) {
    const fontSize = doc.fontSize || 48;
    const style = new PIXI.TextStyle({
      fontFamily: doc.fontFamily || CONFIG.defaultFontFamily || "Signika",
      fontSize,
      fill: toColorNumber(doc.textColor, 0xFFFFFF),
      stroke: 0x111111,
      strokeThickness: Math.max(Math.round(fontSize / 32), 2),
      align: "center",
      wordWrap: true,
      wordWrapWidth: Math.max(w, 1)
    });
    const text = new PIXI.Text(doc.text, style);
    text.anchor.set(0.5, 0.5);
    text.position.set(w / 2, h / 2);
    text.alpha = doc.textAlpha ?? 1;
    container.addChild(text);
  }

  container.pivot.set(w / 2, h / 2);
  container.position.set(doc.x + w / 2, doc.y + h / 2);
  container.rotation = (doc.rotation || 0) * (Math.PI / 180);
  return container;
}

/**
 * Render a drawing into a canvas: first from the live canvas object, and if that comes out
 * empty, from the drawing's document data.
 */
async function bakeDrawing(drawing, baseWidth, baseHeight, matrix, scale) {
  const renderer = canvas.app.renderer;

  // Strategy 1: the live drawing object
  let renderTexture = PIXI.RenderTexture.create({ width: baseWidth, height: baseHeight, resolution: scale });
  try {
    const ok = renderDrawingInto(drawing, renderTexture, matrix, true);
    const live = await renderer.extract.canvas(renderTexture);
    if (ok && !isCanvasBlank(live)) return live;
    console.warn("Tile Combiner: live drawing render was empty, rebuilding from drawing data.");
  } catch (e) {
    console.warn("Tile Combiner: live drawing render failed, rebuilding from drawing data.", e);
  } finally {
    renderTexture.destroy(true);
  }

  // Strategy 2: rebuild from the document
  renderTexture = PIXI.RenderTexture.create({ width: baseWidth, height: baseHeight, resolution: scale });
  let container = null;
  try {
    container = await buildDrawingFromDocument(drawing.document);
    renderObject(container, renderTexture, matrix, true);
    const rebuilt = await renderer.extract.canvas(renderTexture);
    if (isCanvasBlank(rebuilt)) throw new Error("Drawing rendered empty.");
    return rebuilt;
  } finally {
    renderTexture.destroy(true);
    container?.destroy({ children: true });
  }
}

/** Rotated bounding box (with stroke padding) of a drawing in scene coordinates. */
function getDrawingBounds(doc) {
  const { w, h } = drawingSize(doc);
  const cx = doc.x + w / 2;
  const cy = doc.y + h / 2;
  const rad = (doc.rotation || 0) * (Math.PI / 180);
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
    .map(([dx, dy]) => [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]);

  const pad = Math.ceil(doc.strokeWidth || 0) + 8;
  return {
    minX: Math.floor(Math.min(...corners.map(c => c[0])) - pad),
    minY: Math.floor(Math.min(...corners.map(c => c[1])) - pad),
    maxX: Math.ceil(Math.max(...corners.map(c => c[0])) + pad),
    maxY: Math.ceil(Math.max(...corners.map(c => c[1])) + pad)
  };
}

/**
 * Bake one group of drawings (one drawing, or several merged) into a single tile.
 * Returns the created Tile document.
 */
async function bakeDrawingGroupToTile(group, { scale, doAutoTrim, keepOriginal }) {
  // Back-to-front order
  const sorted = [...group].sort((a, b) => {
    const da = a.document, db = b.document;
    if ((da.elevation ?? 0) !== (db.elevation ?? 0)) return (da.elevation ?? 0) - (db.elevation ?? 0);
    return (da.sort ?? 0) - (db.sort ?? 0);
  });

  // Union of all bounds
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const d of sorted) {
    const b = getDrawingBounds(d.document);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }

  const baseWidth = maxX - minX;
  const baseHeight = maxY - minY;
  if (baseWidth <= 0 || baseHeight <= 0) throw new Error("Invalid drawing size.");

  const matrix = new PIXI.Matrix().translate(-minX, -minY);

  let exportCanvas;
  if (sorted.length === 1) {
    exportCanvas = await bakeDrawing(sorted[0], baseWidth, baseHeight, matrix, scale);
  } else {
    // Bake each drawing at the full merged size, then stack them
    let merged = null;
    for (const d of sorted) {
      const layer = await bakeDrawing(d, baseWidth, baseHeight, matrix, scale);
      if (!merged) {
        merged = document.createElement("canvas");
        merged.width = layer.width;
        merged.height = layer.height;
      }
      merged.getContext("2d").drawImage(layer, 0, 0);
    }
    exportCanvas = merged;
  }

  let finalX = minX, finalY = minY, finalWidth = baseWidth, finalHeight = baseHeight;

  if (doAutoTrim) {
    const trimmed = trimTransparentPadding(exportCanvas, scale);
    exportCanvas = trimmed.canvas;
    finalX = minX + Math.round(trimmed.offsetX / scale);
    finalY = minY + Math.round(trimmed.offsetY / scale);
    finalWidth = Math.round(exportCanvas.width / scale);
    finalHeight = Math.round(exportCanvas.height / scale);
  }

  const imageUrl = await uploadCanvasAsImage(exportCanvas, sorted.length > 1 ? "drawings" : "drawing");

  const lowest = sorted[0].document;
  const highest = sorted[sorted.length - 1].document;
  const [created] = await canvas.scene.createEmbeddedDocuments("Tile", [{
    texture: { src: imageUrl },
    ...tileXY(finalX, finalY, finalWidth, finalHeight),
    width: finalWidth,
    height: finalHeight,
    elevation: keepOriginal ? (highest.elevation ?? 0) : (lowest.elevation ?? 0),
    sort: keepOriginal ? Math.max(...sorted.map(d => d.document.sort ?? 0)) + 1 : (lowest.sort ?? 0),
    hidden: sorted.every(d => d.document.hidden)
  }]);

  return created;
}

async function convertSelectedDrawingsToTiles() {
  const drawings = canvas.drawings.placeables.filter(d => d.controlled);

  if (drawings.length < 1) {
    ui.notifications.warn("Tile Combiner: Please select at least 1 drawing on the canvas to convert.");
    return;
  }

  let mode = game.settings.get(MODULE_ID, "drawingConvertMode");
  let mergeMode = drawings.length > 1 ? game.settings.get(MODULE_ID, "drawingMergeMode") : "separate";

  // Build one prompt with only the questions that still need an answer
  const fields = [];
  if (mode === "ask") {
    fields.push({
      name: "mode",
      label: "Original drawings",
      options: [["delete", "Convert and delete original drawings"], ["keep", "Convert and keep original drawings"]]
    });
  }
  if (mergeMode === "ask") {
    fields.push({
      name: "merge",
      label: "Result",
      options: [["separate", "One tile per drawing"], ["merge", "Merge all drawings into one tile"]]
    });
  }
  if (fields.length) {
    const answers = await promptChoices({
      title: drawings.length > 1 ? "Convert Selected Drawings to Tiles" : "Convert Selected Drawing to Tile",
      okLabel: "Convert",
      fields
    });
    if (!answers) return; // cancelled
    if (answers.mode) mode = answers.mode;
    if (answers.merge) mergeMode = answers.merge;
  }
  const keepOriginal = mode === "keep";
  const merge = mergeMode === "merge" && drawings.length > 1;

  ui.notifications.info(merge
    ? `Tile Combiner: Merging ${drawings.length} drawings into one tile...`
    : `Tile Combiner: Converting ${drawings.length} drawing(s) to tiles...`);

  const options = {
    scale: getScale(),
    doAutoTrim: game.settings.get(MODULE_ID, "autoTrim"),
    keepOriginal
  };

  const groups = merge ? [drawings] : drawings.map(d => [d]);
  const convertedDrawings = [];
  const createdTiles = [];
  let failed = 0;

  for (const group of groups) {
    try {
      const tile = await bakeDrawingGroupToTile(group, options);
      createdTiles.push(tile);
      convertedDrawings.push(...group);
    } catch (err) {
      failed++;
      console.error("Tile Combiner: drawing conversion failed", err);
    }
  }

  if (convertedDrawings.length && !keepOriginal) {
    try {
      await canvas.scene.deleteEmbeddedDocuments("Drawing", convertedDrawings.map(d => d.id));
    } catch (err) {
      console.error("Tile Combiner: could not delete original drawings", err);
    }
  }

  if (createdTiles.length) {
    try { createdTiles[createdTiles.length - 1]?.object?.control({ releaseOthers: true }); } catch (e) { /* not critical */ }
  }

  const kept = keepOriginal ? " Originals were kept." : " Originals were deleted.";
  if (failed && !createdTiles.length) {
    ui.notifications.error("Tile Combiner: Failed to convert drawing. Check console (F12).");
  } else if (failed) {
    ui.notifications.warn(`Tile Combiner: Created ${createdTiles.length} tile(s); ${failed} failed. Check console (F12).`);
  } else if (merge) {
    ui.notifications.info(`Tile Combiner: Merged ${drawings.length} drawings into one tile.${kept}`);
  } else {
    ui.notifications.info(`Tile Combiner: Converted ${createdTiles.length} drawing(s) to tiles.${kept}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Quick Edit drawings (lines, fill / patterns, text)                 */
/* ------------------------------------------------------------------ */

const TEXTURE_DIR = `modules/${MODULE_ID}/assets/textures`;
const THUMB_DIR = `modules/${MODULE_ID}/assets/thumbs`;

// Seamless, original textures bundled with the module (see tools/generate_textures.py)
const PATTERNS = [
  ["grass", "Grass"],
  ["sand", "Sand"],
  ["dirt", "Dirt"],
  ["mud", "Mud"],
  ["snow", "Snow"],
  ["rock", "Rock"],
  ["rubble", "Rubble"],
  ["gravel", "Gravel"],
  ["cobblestone", "Cobblestone"],
  ["cracked-earth", "Cracked Earth"],
  ["wood-planks", "Wood Planks"],
  ["water", "Water"],
  ["lava", "Lava"]
];

const QUICK_EDIT_DEFAULTS = {
  lineMode: "remove",
  lineWidth: 8,
  lineColor: "#000000",
  lineAlpha: 1,
  fillMode: "pattern",
  fillColor: "#ffffff",
  fillAlpha: 1,
  tintColor: "#ffffff",
  texture: "grass",
  customTexture: "",
  textMode: "none",
  text: "",
  fontSize: 48,
  textColor: "#ffffff"
};

// Styles are embedded in the dialog so they never depend on a separate stylesheet being loaded.
const QUICK_EDIT_CSS = `
.tc-qe {
  max-height: min(65vh, 620px);
  overflow-y: auto;
  overflow-x: hidden;
  padding-right: 6px;
}

.tc-qe fieldset {
  margin: 0 0 8px;
}

.tc-qe .tc-hidden {
  display: none !important;
}

.tc-qe .tc-row-inputs {
  display: flex;
  gap: 6px;
  align-items: center;
  flex: 1;
}

.tc-qe .tc-row-inputs input[type="number"] {
  width: 5em;
  flex: 0 0 auto;
}

.tc-qe .tc-row-inputs input[type="color"] {
  width: 3em;
  flex: 0 0 auto;
  padding: 0;
}

.tc-qe .tc-row-inputs input[type="range"] {
  flex: 1;
}

.tc-qe .tc-range-value {
  min-width: 2.6em;
  text-align: right;
}

.tc-qe .tc-textures {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin: 6px 0;
}

.tc-qe .tc-tex {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  cursor: pointer;
  font-size: var(--font-size-12, 12px);
  text-align: center;
}

.tc-qe .tc-tex input {
  position: absolute;
  opacity: 0;
  width: 0;
  height: 0;
  margin: 0;
  pointer-events: none;
}

.tc-qe .tc-tex img {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border: 2px solid transparent;
  border-radius: 4px;
}

.tc-qe .tc-tex:hover img {
  border-color: var(--color-border-light-1, #999);
}

.tc-qe .tc-tex input:checked + img {
  border-color: var(--color-warm-2, #ff6400);
  box-shadow: 0 0 6px var(--color-warm-2, #ff6400);
}
`;

function escapeAttr(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function quickEditContent(v) {
  const sel = (a, b) => (a === b ? " selected" : "");
  const patterns = PATTERNS.map(([id, label]) => `
    <label class="tc-tex" title="${label}" style="position:relative;display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;font-size:12px;text-align:center">
      <input type="radio" name="texture" value="${id}"${v.texture === id ? " checked" : ""} style="position:absolute;opacity:0;width:0;height:0;margin:0;pointer-events:none">
      <img src="${THUMB_DIR}/${id}.webp" alt="${label}" style="width:100%;aspect-ratio:1;object-fit:cover">
      <span>${label}</span>
    </label>`).join("");

  return `
  <div class="tc-qe" style="max-height:min(65vh,620px);overflow-y:auto;overflow-x:hidden;padding-right:6px">
  <fieldset>
    <legend>Lines</legend>
    <div class="form-group">
      <label>Lines</label>
      <div class="form-fields">
        <select name="lineMode">
          <option value="none"${sel(v.lineMode, "none")}>No change</option>
          <option value="remove"${sel(v.lineMode, "remove")}>Remove lines</option>
          <option value="set"${sel(v.lineMode, "set")}>Set line...</option>
        </select>
      </div>
    </div>
    <div class="form-group" data-show="lineMode=set">
      <label>Line</label>
      <div class="tc-row-inputs">
        <input type="number" name="lineWidth" min="1" max="100" step="1" value="${v.lineWidth}" title="Width">
        <input type="color" name="lineColor" value="${v.lineColor}" title="Color">
        <input type="range" name="lineAlpha" min="0" max="1" step="0.05" value="${v.lineAlpha}" title="Opacity">
        <span class="tc-range-value" data-for="lineAlpha"></span>
      </div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Fill</legend>
    <div class="form-group">
      <label>Fill</label>
      <div class="form-fields">
        <select name="fillMode">
          <option value="none"${sel(v.fillMode, "none")}>No change</option>
          <option value="empty"${sel(v.fillMode, "empty")}>No fill</option>
          <option value="solid"${sel(v.fillMode, "solid")}>Solid color</option>
          <option value="pattern"${sel(v.fillMode, "pattern")}>Pattern</option>
        </select>
      </div>
    </div>
    <div class="form-group" data-show="fillMode=solid,pattern">
      <label>Opacity</label>
      <div class="tc-row-inputs">
        <input type="range" name="fillAlpha" min="0" max="1" step="0.05" value="${v.fillAlpha}">
        <span class="tc-range-value" data-for="fillAlpha"></span>
      </div>
    </div>
    <div class="form-group" data-show="fillMode=solid">
      <label>Color</label>
      <div class="tc-row-inputs">
        <input type="color" name="fillColor" value="${v.fillColor}">
      </div>
    </div>
    <div data-show="fillMode=pattern">
      <div class="tc-textures" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:6px 0">${patterns}</div>
      <div class="form-group">
        <label>Custom image</label>
        <div class="tc-row-inputs">
          <input type="text" name="customTexture" value="${v.customTexture}" placeholder="Optional: path to your own image">
          <button type="button" data-action="browse" title="Browse files"><i class="fa-solid fa-file-import"></i></button>
        </div>
      </div>
      <div class="form-group">
        <label>Tint</label>
        <div class="tc-row-inputs">
          <input type="color" name="tintColor" value="${v.tintColor}" title="White = no tint">
          <span class="hint">White keeps the pattern's own colors.</span>
        </div>
      </div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Text</legend>
    <div class="form-group">
      <label>Text</label>
      <div class="form-fields">
        <select name="textMode">
          <option value="none"${sel(v.textMode, "none")}>No change</option>
          <option value="remove"${sel(v.textMode, "remove")}>Remove text</option>
          <option value="set"${sel(v.textMode, "set")}>Set text...</option>
        </select>
      </div>
    </div>
    <div data-show="textMode=set">
      <div class="form-group">
        <label>Label</label>
        <div class="form-fields"><input type="text" name="text" value="${escapeAttr(v.text)}"></div>
      </div>
      <div class="form-group">
        <label>Font</label>
        <div class="tc-row-inputs">
          <input type="number" name="fontSize" min="8" max="256" step="1" value="${v.fontSize}" title="Font size">
          <input type="color" name="textColor" value="${v.textColor}" title="Text color">
        </div>
      </div>
    </div>
  </fieldset>
  </div>`;
}

/** Show/hide the option groups depending on the drop-downs, and wire the small helpers. */
function wireQuickEditForm(form) {
  const refresh = () => {
    for (const el of form.querySelectorAll("[data-show]")) {
      const [name, values] = el.dataset.show.split("=");
      const current = form.elements[name]?.value;
      const hide = !values.split(",").includes(current);
      el.classList.toggle("tc-hidden", hide);
      el.style.display = hide ? "none" : "";
    }
    for (const out of form.querySelectorAll(".tc-range-value")) {
      const input = form.elements[out.dataset.for];
      if (input) out.textContent = `${Math.round(Number(input.value) * 100)}%`;
    }
  };
  form.addEventListener("input", refresh);
  form.addEventListener("change", refresh);
  refresh();

  form.querySelector('[data-action="browse"]')?.addEventListener("click", (ev) => {
    ev.preventDefault();
    const FP = getFilePicker();
    new FP({
      type: "image",
      current: form.elements.customTexture.value,
      callback: (path) => {
        form.elements.customTexture.value = path;
        form.elements.fillMode.value = "pattern";
        refresh();
      }
    }).browse();
  });
}

function readQuickEditForm(form) {
  const el = form.elements;
  const get = (name) => el[name]?.value;
  return {
    lineMode: get("lineMode"),
    lineWidth: Number(get("lineWidth")) || 0,
    lineColor: get("lineColor"),
    lineAlpha: Number(get("lineAlpha")),
    fillMode: get("fillMode"),
    fillColor: get("fillColor"),
    fillAlpha: Number(get("fillAlpha")),
    texture: get("texture") || QUICK_EDIT_DEFAULTS.texture,
    customTexture: (get("customTexture") || "").trim(),
    tintColor: get("tintColor"),
    textMode: get("textMode"),
    text: get("text") ?? "",
    fontSize: Number(get("fontSize")) || QUICK_EDIT_DEFAULTS.fontSize,
    textColor: get("textColor")
  };
}

function buildDrawingUpdate(choice) {
  const update = {};

  // Lines
  if (choice.lineMode === "remove") {
    update.strokeWidth = 0;
  } else if (choice.lineMode === "set") {
    update.strokeWidth = choice.lineWidth;
    update.strokeColor = choice.lineColor;
    update.strokeAlpha = choice.lineAlpha;
  }

  // Fill
  if (choice.fillMode === "empty") {
    update.fillType = CONST.DRAWING_FILL_TYPES.NONE;
  } else if (choice.fillMode === "solid") {
    update.fillType = CONST.DRAWING_FILL_TYPES.SOLID;
    update.fillColor = choice.fillColor;
    update.fillAlpha = choice.fillAlpha;
  } else if (choice.fillMode === "pattern") {
    update.fillType = CONST.DRAWING_FILL_TYPES.PATTERN;
    update.texture = choice.customTexture || `${TEXTURE_DIR}/${choice.texture}.webp`;
    update.fillColor = choice.tintColor || "#ffffff";
    update.fillAlpha = choice.fillAlpha;
  }

  // Text
  if (choice.textMode === "remove") {
    update.text = "";
  } else if (choice.textMode === "set") {
    update.text = choice.text;
    update.fontSize = choice.fontSize;
    update.textColor = choice.textColor;
  }

  return update;
}

let quickEditStyleInstalled = false;
function installQuickEditStyles() {
  if (quickEditStyleInstalled || document.getElementById("tc-quick-edit-style")) return;
  const style = document.createElement("style");
  style.id = "tc-quick-edit-style";
  style.textContent = QUICK_EDIT_CSS;
  document.head.appendChild(style);
  quickEditStyleInstalled = true;
}

/**
 * Open the Quick Edit window. Resolves with the chosen values, or null if it was closed.
 * Uses its own ApplicationV2 window so the form logic and styling are always attached.
 */
function promptQuickEdit(values, title) {
  installQuickEditStyles();
  const ApplicationV2 = foundry.applications.api.ApplicationV2;

  class QuickEditWindow extends ApplicationV2 {
    static DEFAULT_OPTIONS = {
      id: "tile-combiner-quick-edit",
      tag: "form",
      classes: ["tc-quick-edit"],
      window: { title: "Quick Edit Drawing", resizable: false },
      position: { width: 520 },
      actions: {
        apply: QuickEditWindow.onApply,
        cancel: QuickEditWindow.onCancel
      }
    };

    constructor(options, values, resolve) {
      super(options);
      this.values = values;
      this.resolveChoice = resolve;
    }

    async _renderHTML() {
      return quickEditContent(this.values) + `
        <footer class="form-footer" style="display:flex;gap:8px;margin-top:8px">
          <button type="button" data-action="apply" style="flex:1"><i class="fa-solid fa-check"></i> Apply</button>
          <button type="button" data-action="cancel" style="flex:1"><i class="fa-solid fa-xmark"></i> Cancel</button>
        </footer>
        <p class="hint" style="margin:6px 0 0;text-align:right;opacity:.6">Tile Combiner v${game.modules.get(MODULE_ID)?.version ?? ""}</p>`;
    }

    _replaceHTML(result, content) {
      content.innerHTML = result;
    }

    _onRender() {
      // Never let Enter in a text box submit/reload the page
      this.element.addEventListener("submit", (ev) => ev.preventDefault());
      wireQuickEditForm(this.element);
    }

    finish(value) {
      const resolve = this.resolveChoice;
      this.resolveChoice = null;
      resolve?.(value);
    }

    async close(options) {
      this.finish(null); // closed without applying
      return super.close(options);
    }

    static onApply() {
      this.finish(readQuickEditForm(this.element));
      return this.close();
    }

    static onCancel() {
      return this.close();
    }
  }

  return new Promise((resolve) => {
    const app = new QuickEditWindow({ window: { title } }, values, resolve);
    app.render({ force: true });
  });
}

async function quickEditSelectedDrawings() {
  const drawings = canvas.drawings.placeables.filter(d => d.controlled);

  if (drawings.length < 1) {
    ui.notifications.warn("Tile Combiner: Please select at least 1 drawing on the canvas to edit.");
    return;
  }

  const last = foundry.utils.mergeObject(
    foundry.utils.deepClone(QUICK_EDIT_DEFAULTS),
    game.settings.get(MODULE_ID, "quickEditLast") ?? {},
    { inplace: false }
  );

  const choice = await promptQuickEdit(
    last,
    drawings.length > 1 ? `Quick Edit ${drawings.length} Drawings` : "Quick Edit Drawing"
  );
  if (!choice || typeof choice !== "object") return;

  try { await game.settings.set(MODULE_ID, "quickEditLast", choice); } catch (e) { /* not critical */ }

  const patch = buildDrawingUpdate(choice);
  if (!Object.keys(patch).length) {
    ui.notifications.info("Tile Combiner: Nothing to change.");
    return;
  }

  try {
    const updates = drawings.map(d => ({ _id: d.id, ...patch }));
    await canvas.scene.updateEmbeddedDocuments("Drawing", updates);
    ui.notifications.info(`Tile Combiner: Updated ${updates.length} drawing(s).`);
  } catch (err) {
    console.error("Tile Combiner: quick edit failed", err);
    ui.notifications.error("Tile Combiner: Could not update drawings. Check console (F12).");
  }
}

/* ------------------------------------------------------------------ */
/*  Trim                                                               */
/* ------------------------------------------------------------------ */

function trimTransparentPadding(sourceCanvas, scale) {
  const ctx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  let top = null, bottom = null, left = null, right = null;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 5) {
        if (top === null) top = y;
        if (bottom === null || y > bottom) bottom = y;
        if (left === null || x < left) left = x;
        if (right === null || x > right) right = x;
      }
    }
  }

  if (top === null) return { canvas: sourceCanvas, offsetX: 0, offsetY: 0 };

  const cropWidth = right - left + 1;
  const cropHeight = bottom - top + 1;

  const croppedCanvasElem = document.createElement("canvas");
  croppedCanvasElem.width = cropWidth;
  croppedCanvasElem.height = cropHeight;
  const croppedCtx = croppedCanvasElem.getContext("2d");

  croppedCtx.drawImage(sourceCanvas, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);

  return { canvas: croppedCanvasElem, offsetX: left, offsetY: top };
}
