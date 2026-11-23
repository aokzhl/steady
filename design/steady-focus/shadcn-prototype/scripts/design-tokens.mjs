import { readFileSync, writeFileSync } from "node:fs";

const source = new URL("../src/design-tokens.json", import.meta.url);
const output = new URL("../src/design-tokens.css", import.meta.url);
const platformOutput = new URL("../src/design-tokens-platforms.json", import.meta.url);
const tokens = JSON.parse(readFileSync(source, "utf8"));
const cssUnits = (values, unit) => Object.fromEntries(
  Object.entries(values).map(([name, value]) => [name, `${value}${unit}`]),
);

const typeProperties = Object.fromEntries(Object.entries(tokens.typography).flatMap(([role, type]) => [
  [`type-${role}`, `${type.size}px`],
  [`leading-${role}`, `${type.lineHeight}px`],
  [`weight-${role}`, type.weight],
]));

function rule(selector, theme, properties) {
  const declarations = Object.entries(properties).map(([name, value]) => `  --${name}: ${value};`);
  return [`${selector} {`, `  color-scheme: ${theme};`, ...declarations, "}"].join("\n");
}

const css = [
  "/* Generated from design-tokens.json by npm run tokens:build. */",
  rule(":root", "dark", {
    ...tokens.dark,
    ...tokens.common,
    ...cssUnits(tokens.spacing, "px"),
    ...typeProperties,
    ...cssUnits(tokens.dimensions, "px"),
    ...cssUnits(tokens.motion, "ms"),
    ...tokens.elevation,
  }),
  "",
  rule(':root[data-color-theme="light"]', "light", tokens.light),
  "",
].join("\n");

function resolveColors(roles) {
  function resolve(name, path = []) {
    const value = roles[name];
    if (!value || path.includes(name)) throw new Error(`Invalid color reference: ${[...path, name].join(" → ")}`);
    const reference = /^var\(--([\w-]+)\)$/.exec(value);
    if (reference) return resolve(reference[1], [...path, name]);
    if (!/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(value)) throw new Error(`Invalid color: ${name} = ${value}`);
    return value.toUpperCase();
  }
  return Object.fromEntries(Object.keys(roles).map(name => [name, resolve(name)]));
}

const colors = { dark: resolveColors(tokens.dark), light: resolveColors({ ...tokens.dark, ...tokens.light }) };

function luminance(hex) {
  const rgb = hex.slice(1, 7).match(/../g).map(byte => parseInt(byte, 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

for (const [name, theme] of Object.entries(colors)) {
  for (const [text, surface] of [
    ["foreground", "workspace"], ["muted-foreground", "card"], ["primary-foreground", "primary"],
    ["primary", "active"], ["destructive", "card"], ["destructive-foreground", "destructive"],
    ["status-pause", "active"], ["status-rest", "active"],
  ]) {
    const a = luminance(theme[text]), b = luminance(theme[surface]);
    if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5) {
      throw new Error(`${name}: ${text} on ${surface} has contrast below 4.5:1`);
    }
  }
}

const platforms = JSON.stringify({
  schemaVersion: 1,
  colors,
  typography: tokens.typography,
  spacing: tokens.spacing,
  dimensions: tokens.dimensions,
  motion: tokens.motion,
  platforms: tokens.platforms,
}, null, 2) + "\n";

for (const [file, contents] of [[output, css], [platformOutput, platforms]]) {
  if (!process.argv.includes("--check")) writeFileSync(file, contents);
  else if (readFileSync(file, "utf8") !== contents) throw new Error("Design tokens are out of sync. Run npm run tokens:build.");
}
