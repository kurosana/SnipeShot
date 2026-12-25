/**
 * AI対戦の一手選択
 * 系統数を半分に近づける条件を、全候補から選ぶ。
 */
const AiBrain = {
  CATEGORY_RANK: {
    move: 0,
    efficacy: 1,
    egg: 2,
    ability: 3,
    type: 4,
    stat: 5,
  },

  STAT_KEYS: ["hp", "atk", "def", "spa", "spd", "spe", "tot"],
  EFF_KEYS: ["super", "resist", "x4", "x2", "x1", "x05", "x025"],

  lineCount(hits) {
    return FilterEngine.countResults(hits).lines;
  },

  ensureSets(pokemon) {
    for (const p of pokemon) {
      if (!p._moveSet) p._moveSet = new Set(p.m);
      if (!p._abilitySet) p._abilitySet = new Set(p.a);
      if (!p._eggSet) p._eggSet = new Set(p.g || []);
    }
  },

  filterHits(hits, cond, chart) {
    switch (cond.kind) {
      case "type":
        if (cond.typeId === "single") {
          return hits.filter((p) => (p.t.length === 1) === (cond.op === "is_single"));
        }
        return hits.filter((p) => p.t.includes(cond.typeId) === (cond.op === "has"));
      case "efficacy":
        return hits.filter((p) => {
          const mult = FilterEngine.typeMultiplier(cond.typeId, p.t, chart);
          const match = FilterEngine.matchesEfficacyCategory(mult, cond.effKey);
          return cond.op === "is" ? match : !match;
        });
      case "ability":
        return hits.filter((p) => p._abilitySet.has(cond.abilityId) === (cond.op === "has"));
      case "move":
        return hits.filter((p) => p._moveSet.has(cond.moveId) === (cond.op === "learn"));
      case "egg":
        return hits.filter((p) => p._eggSet.has(cond.eggId) === (cond.op === "is"));
      case "stat": {
        const n = Number(cond.statValue);
        return hits.filter((p) => {
          const v = p.s[cond.statKey] ?? 0;
          return cond.op === "gte" ? v >= n : v <= n;
        });
      }
      default:
        return hits;
    }
  },

  evaluate(hits, cond, chart) {
    const next = this.filterHits(hits, cond, chart);
    if (next.length === 0 || next.length >= hits.length) return null;
    const lines = this.lineCount(next);
    if (lines < 2) return null;
    return { cond, count: next.length, lines };
  },

  collectIds(hits, key) {
    const ids = new Set();
    for (const p of hits) {
      const arr = p[key] || [];
      for (const id of arr) ids.add(id);
    }
    return ids;
  },

  statThresholds(hits, statKey) {
    let min = Infinity;
    let max = -Infinity;
    for (const p of hits) {
      const v = p.s[statKey] ?? 0;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (!Number.isFinite(min)) return [];
    const start = Math.ceil(min / 5) * 5;
    const end = Math.floor(max / 5) * 5;
    const values = [];
    for (let n = start; n <= end; n += 5) values.push(n);
    if (values.length === 0) {
      const mid = Math.round(((min + max) / 2) / 5) * 5;
      values.push(mid);
    }
    return values;
  },

  *iterateCandidates(hits, { allowEgg, types, chart }) {
    this.ensureSets(hits);

    for (const t of types) {
      yield { kind: "type", typeId: t.id, typeName: t.name, op: "has" };
      yield { kind: "type", typeId: t.id, typeName: t.name, op: "not" };
    }
    yield { kind: "type", typeId: "single", typeName: "単タイプ", op: "is_single" };
    yield { kind: "type", typeId: "single", typeName: "単タイプ", op: "not_single" };

    for (const t of types) {
      for (const effKey of this.EFF_KEYS) {
        yield { kind: "efficacy", typeId: t.id, typeName: t.name, effKey, op: "is" };
        yield { kind: "efficacy", typeId: t.id, typeName: t.name, effKey, op: "not" };
      }
    }

    for (const id of this.collectIds(hits, "a")) {
      yield { kind: "ability", abilityId: id, op: "has" };
      yield { kind: "ability", abilityId: id, op: "not" };
    }

    for (const id of this.collectIds(hits, "m")) {
      yield { kind: "move", moveId: id, op: "learn" };
      yield { kind: "move", moveId: id, op: "notlearn" };
    }

    if (allowEgg) {
      for (const id of this.collectIds(hits, "g")) {
        yield { kind: "egg", eggId: id, op: "is" };
        yield { kind: "egg", eggId: id, op: "not" };
      }
    }

    for (const statKey of this.STAT_KEYS) {
      for (const n of this.statThresholds(hits, statKey)) {
        yield { kind: "stat", statKey, statValue: String(n), op: "gte" };
        yield { kind: "stat", statKey, statValue: String(n), op: "lte" };
      }
    }

    void chart;
  },

  isBetter(candidate, best, targetLines, targetCount) {
    if (!best) return true;
    const lineDiff = Math.abs(candidate.lines - targetLines);
    const bestLineDiff = Math.abs(best.lines - targetLines);
    if (lineDiff !== bestLineDiff) return lineDiff < bestLineDiff;
    const countDiff = Math.abs(candidate.count - targetCount);
    const bestCountDiff = Math.abs(best.count - targetCount);
    if (countDiff !== bestCountDiff) return countDiff < bestCountDiff;
    const rank = this.CATEGORY_RANK[candidate.cond.kind] ?? 99;
    const bestRank = this.CATEGORY_RANK[best.cond.kind] ?? 99;
    return rank < bestRank;
  },

  sameTier(a, b, targetLines, targetCount) {
    return (
      Math.abs(a.lines - targetLines) === Math.abs(b.lines - targetLines) &&
      Math.abs(a.count - targetCount) === Math.abs(b.count - targetCount) &&
      a.cond.kind === b.cond.kind
    );
  },

  isRampageCond(cond) {
    if (cond.kind === "move") return cond.op === "notlearn";
    if (cond.kind === "efficacy" || cond.kind === "egg") return cond.op === "not";
    return false;
  },

  /**
   * @returns {{ choice: object|null, rampage: boolean, rampageOptions: object[] }}
   */
  search(hits, options) {
    const chart = options.chart || {};
    const currentLines = this.lineCount(hits);
    const targetLines = currentLines / 2;
    const targetCount = hits.length / 2;
    let best = null;
    let ties = [];
    const rampageOptions = [];
    const rampageWindow = currentLines >= 5 && currentLines <= 20;

    for (const raw of this.iterateCandidates(hits, options)) {
      const scored = this.evaluate(hits, raw, chart);
      if (!scored) continue;
      if (rampageWindow && scored.lines === 2 && this.isRampageCond(raw)) {
        rampageOptions.push(scored);
      }
      if (this.isBetter(scored, best, targetLines, targetCount)) {
        best = scored;
        ties = [scored];
      } else if (best && this.sameTier(scored, best, targetLines, targetCount)) {
        ties.push(scored);
      }
    }

    const rng = options.rng || Math.random;
    let rampage = false;
    let choice = null;
    if (rampageOptions.length > 0 && rng() < 0.05) {
      rampage = true;
      choice = rampageOptions[Math.floor(rng() * rampageOptions.length)];
    } else if (ties.length > 0) {
      choice = ties[Math.floor(rng() * ties.length)];
    }

    return { choice, rampage, rampageOptions, currentLines };
  },

  async searchAsync(hits, options) {
    const chart = options.chart || {};
    const currentLines = this.lineCount(hits);
    const targetLines = currentLines / 2;
    const targetCount = hits.length / 2;
    let best = null;
    let ties = [];
    const rampageOptions = [];
    const rampageWindow = currentLines >= 5 && currentLines <= 20;
    const yieldEvery = options.yieldEvery || 180;
    let seen = 0;

    for (const raw of this.iterateCandidates(hits, options)) {
      const scored = this.evaluate(hits, raw, chart);
      seen += 1;
      if (scored) {
        if (rampageWindow && scored.lines === 2 && this.isRampageCond(raw)) {
          rampageOptions.push(scored);
        }
        if (this.isBetter(scored, best, targetLines, targetCount)) {
          best = scored;
          ties = [scored];
        } else if (best && this.sameTier(scored, best, targetLines, targetCount)) {
          ties.push(scored);
        }
      }
      if (seen % yieldEvery === 0) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (options.isCancelled && options.isCancelled()) {
          return { choice: null, rampage: false, rampageOptions: [], cancelled: true, currentLines };
        }
      }
    }

    const rng = options.rng || Math.random;
    let rampage = false;
    let choice = null;
    if (rampageOptions.length > 0 && rng() < 0.05) {
      rampage = true;
      choice = rampageOptions[Math.floor(rng() * rampageOptions.length)];
    } else if (ties.length > 0) {
      choice = ties[Math.floor(rng() * ties.length)];
    }
    return { choice, rampage, rampageOptions, currentLines };
  },
};

if (typeof module !== "undefined" && module.exports) {
  module.exports = AiBrain;
}
