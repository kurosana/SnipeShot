#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
eval(fs.readFileSync(path.join(ROOT, "js/filter.js"), "utf8").replace("const FilterEngine", "globalThis.FilterEngine"));
eval(fs.readFileSync(path.join(ROOT, "js/ai.js"), "utf8").replace("const AiBrain", "globalThis.AiBrain"));

const pokemon = JSON.parse(fs.readFileSync(path.join(ROOT, "data/mode_gen1.json"), "utf8"));
const types = JSON.parse(fs.readFileSync(path.join(ROOT, "data/types.json"), "utf8"));
const chartRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "data/type_efficacy.json"), "utf8"));
const chart = (chartRaw.byGen && chartRaw.byGen["1"]) || chartRaw.latest || chartRaw;

let hits = pokemon;
let guard = 0;
while (AiBrain.lineCount(hits) > 2 && guard < 20) {
  guard += 1;
  const beforeLines = AiBrain.lineCount(hits);
  const result = AiBrain.search(hits, { allowEgg: false, types, chart, rng: () => 0.99 });
  if (!result.choice) {
    console.error("AI found no legal move", beforeLines);
    process.exit(1);
  }
  const cond = result.choice.cond;
  if (cond.kind === "stat" && Number(cond.statValue) % 5 !== 0) {
    console.error("stat threshold is not a multiple of 5", cond);
    process.exit(1);
  }
  if (result.choice.lines < 2 || result.choice.count >= hits.length) {
    console.error("illegal AI move", result.choice);
    process.exit(1);
  }
  const lineGap = Math.abs(result.choice.lines - beforeLines / 2);
  if (lineGap > beforeLines / 2) {
    console.error("AI move did not approach half", beforeLines, result.choice.lines);
    process.exit(1);
  }
  hits = AiBrain.filterHits(hits, cond, chart);
}

if (AiBrain.lineCount(hits) !== 2) {
  console.error("did not reach 2 lines", AiBrain.lineCount(hits));
  process.exit(1);
}
console.log("regression_ai ok");
