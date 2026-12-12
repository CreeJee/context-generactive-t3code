#!/usr/bin/env node

// Android masks a 72dp safe area inside 108dp; full-bleed backgrounds and a separate mark avoid double silhouettes/cropping.

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import sharp from "sharp";

const ADAPTIVE_CANVAS = 432;
// Android notification small icons are 24dp; 96 pixels covers xxxhdpi.
const NOTIFICATION_CANVAS = 96;
// The bounds of the rings and core inside the 128-point layer SVGs.
const MARK = { x: 18, y: 14, width: 86.82, height: 100 };
const MARK_FRACTION = 0.46;
// Status bar icons have no mask, so the mark fills most of the canvas, like other apps' icons.
const NOTIFICATION_MARK_FRACTION = 0.84;
const SVG_DENSITY = 300;
const OUTPUT_DIRECTORY = "apps/mobile/assets";
const NITRO_LAUNCHER_FOREGROUND =
  "apps/mobile-nitro/android/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png";
// Flat versions of the fills in assets/dev and assets/nightly app-icon.icon/icon.json.
const BACKGROUND_COLORS = { dev: "#D9763D", nightly: "#46183A" } as const;

export class AndroidIconRenderError extends Schema.TaggedError<AndroidIconRenderError>()(
  "AndroidIconRenderError",
  { layer: Schema.String, cause: Schema.Defect() },
) {}

const markTransform = (size: number, fraction = MARK_FRACTION) => {
  const scale = (size * fraction) / MARK.height;
  const tx = (size - MARK.width * scale) / 2 - MARK.x * scale;
  const ty = (size - MARK.height * scale) / 2 - MARK.y * scale;
  return `translate(${tx.toFixed(3)} ${ty.toFixed(3)}) scale(${scale.toFixed(4)})`;
};

const canvasSvg = (size: number, inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none">${inner}</svg>`;

const rasterize = (layer: string, svg: string, width: number, height = width) =>
  Effect.tryPromise({
    try: () =>
      sharp(Buffer.from(svg), { density: SVG_DENSITY }).resize(width, height).png().toBuffer(),
    catch: (cause) => new AndroidIconRenderError({ layer, cause }),
  });

const solidBackground = (layer: string, color: string, size: number) =>
  Effect.tryPromise({
    try: () =>
      sharp({ create: { width: size, height: size, channels: 4, background: color } })
        .png()
        .toBuffer(),
    catch: (cause) => new AndroidIconRenderError({ layer, cause }),
  });

const readLayerShapes = Effect.fn("androidIcons.readLayerShapes")(function* (
  repositoryRoot: string,
  file: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const source = yield* fs.readFileString(
    path.join(repositoryRoot, "assets", "prod", "app-icon.icon", "Assets", file),
  );
  return source.match(/<(?:path|circle)[^>]*\/>/g) ?? [];
});

const renderForeground = Effect.fn("androidIcons.renderForeground")(function* (
  repositoryRoot: string,
  size: number,
) {
  const rings = yield* readLayerShapes(repositoryRoot, "rings.svg");
  const core = yield* readLayerShapes(repositoryRoot, "core.svg");
  return yield* rasterize(
    "foreground",
    canvasSvg(size, `<g transform="${markTransform(size)}">${[...rings, ...core].join("")}</g>`),
    size,
  );
});

// Android draws notification icons from their alpha alone, so the mark is one flat white shape.
const renderNotificationIcon = Effect.fn("androidIcons.renderNotificationIcon")(function* (
  repositoryRoot: string,
  size: number,
) {
  const rings = yield* readLayerShapes(repositoryRoot, "rings.svg");
  const core = yield* readLayerShapes(repositoryRoot, "core.svg");
  const shapes = [...rings, ...core].map((shape) =>
    shape.replace(/fill="[^"]*"/, 'fill="#FFFFFF"'),
  );
  return yield* rasterize(
    "notification",
    canvasSvg(
      size,
      `<g transform="${markTransform(size, NOTIFICATION_MARK_FRACTION)}">${shapes.join("")}</g>`,
    ),
    size,
  );
});

const exportAndroidIcons = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositoryRoot = path.resolve(import.meta.dirname, "..");
  const mark = yield* renderForeground(repositoryRoot, ADAPTIVE_CANVAS);
  const outputs = [
    [`${OUTPUT_DIRECTORY}/android-icon-foreground.png`, mark],
    [`${OUTPUT_DIRECTORY}/android-icon-mark.png`, mark],
    [
      `${OUTPUT_DIRECTORY}/android-icon-background-dev.png`,
      yield* solidBackground("dev-background", BACKGROUND_COLORS.dev, ADAPTIVE_CANVAS),
    ],
    [
      `${OUTPUT_DIRECTORY}/android-icon-background-nightly.png`,
      yield* solidBackground("nightly-background", BACKGROUND_COLORS.nightly, ADAPTIVE_CANVAS),
    ],
    [
      `${OUTPUT_DIRECTORY}/android-notification-icon.png`,
      yield* renderNotificationIcon(repositoryRoot, NOTIFICATION_CANVAS),
    ],
    [NITRO_LAUNCHER_FOREGROUND, mark],
  ] as const;
  for (const [relativePath, contents] of outputs) {
    yield* fs.writeFile(path.join(repositoryRoot, relativePath), contents);
    yield* Console.log(`wrote ${relativePath}`);
  }
});

if (import.meta.main) {
  exportAndroidIcons.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
}
