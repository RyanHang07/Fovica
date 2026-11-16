/* ============================================================================
   Fovica — synthetic map prototype
   app.js

   1. Setup and small utilities
   2. Synthetic likeness, traits and edges
   3. Force model and cold layout
   4. Procedural thumbnails
   5. Camera
   ...
   ========================================================================== */

(function () {
  "use strict";

  const DATA = window.FOVICA_DATA;
  if (!DATA) throw new Error("Fovica data failed to load.");

  const {
    FACETS, FACET_ORDER, REGION_DEFS, assets,
    facetLabel, mulberry32
  } = DATA;

  const CFG = {
    edgeThreshold: 0.55,
    libraryEdgeBudget: 120,
    regionEdgeBudget: 24,
    detailEdgeBudget: 6,
    coldTicks: 320,
    queryTicks: 85,
    seed: DATA.SEED,
    thumbnailW: 84,
    thumbnailH: 105
  };

  const stage = document.querySelector(".stage");
  const canvas = document.getElementById("map");
  const ctx = canvas.getContext("2d");
  const panel = document.getElementById("panel");
  const panelContent = document.getElementById("panel-content");
  const tooltip = document.getElementById("tooltip");
  const mapStatus = document.getElementById("map-status");
  const zoomMode = document.getElementById("zoom-mode");
  const zoomScale = document.getElementById("zoom-scale");
  const live = document.getElementById("live");
  const mapSummary = document.getElementById("map-summary");
  const queryInput = document.getElementById("query-input");
  const queryForm = document.getElementById("query-form");
  const queryButtons = Array.from(document.querySelectorAll(".sample-query"));

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let prefersReducedMotion = reducedMotionQuery.matches;
  if (reducedMotionQuery.addEventListener) {
    reducedMotionQuery.addEventListener("change", (event) => {
      prefersReducedMotion = event.matches;
    });
  }

  const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const now = () => performance.now();

  function escapeHTML(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function pct(value) {
    return Math.round(value * 100) + "%";
  }

  function cssSize(el) {
    const rect = el.getBoundingClientRect();
    return { width: rect.width, height: rect.height, left: rect.left, top: rect.top };
  }

  function kindLabel(kind) {
    return { image: "Image", font: "Font", pdf: "PDF", web: "Web" }[kind] || kind;
  }

  function facetList(asset) {
    const out = [];
    FACET_ORDER.forEach((facet) => {
      const values = asset.facets[facet] || [];
      values.forEach((value) => out.push({ facet, value }));
    });
    return out;
  }

  function primaryHue(asset) {
    return asset.facets.hue[0] || "neutral";
  }

  function titleForRegion(id) {
    const def = REGION_DEFS.find((region) => region.id === id);
    return def ? def.name : "Region";
  }

  /* ==========================================================================
     2. Synthetic likeness, shared traits and edges
     ========================================================================== */

  const STOPWORDS = new Set(("a an and are around as at be been being but by for from has have " +
    "in into is it its itself of on or over that the their them then there these they this " +
    "to under up was were what when where which while with without no not very more most " +
    "where whose who whom your you our we us page pages set sets built made").split(" "));

  function tokenizeSummary(summary) {
    return summary
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((word) => word.length > 2 && !STOPWORDS.has(word));
  }

  function buildSimilarity() {
    const docs = assets.map((asset) => {
      const terms = new Map();
      const add = (term, weight) => terms.set(term, (terms.get(term) || 0) + weight);

      facetList(asset).forEach(({ facet, value }) => {
        add("f:" + facet + ":" + value, 1.8);
      });
      tokenizeSummary(asset.summary).forEach((word) => add("s:" + word, 1));
      add("k:" + asset.kind, 0.25);

      return terms;
    });

    const df = new Map();
    docs.forEach((terms) => {
      terms.forEach((_, term) => df.set(term, (df.get(term) || 0) + 1));
    });

    const vectors = docs.map((terms) => {
      const vector = new Map();
      let sumSquares = 0;
      terms.forEach((tf, term) => {
        const idf = Math.log((assets.length + 1) / ((df.get(term) || 1) + 1)) + 1;
        const weight = (1 + Math.log(tf)) * idf;
        vector.set(term, weight);
        sumSquares += weight * weight;
      });
      const norm = Math.sqrt(sumSquares) || 1;
      vector.forEach((weight, term) => vector.set(term, weight / norm));
      return vector;
    });

    const valueDf = new Map();
    assets.forEach((asset) => {
      facetList(asset).forEach(({ facet, value }) => {
        const key = facet + ":" + value;
        valueDf.set(key, (valueDf.get(key) || 0) + 1);
      });
    });

    return { vectors, df, valueDf };
  }

  function cosine(a, b) {
    let dot = 0;
    const [small, large] = a.size <= b.size ? [a, b] : [b, a];
    small.forEach((weight, term) => {
      const other = large.get(term);
      if (other) dot += weight * other;
    });
    return Math.max(0, Math.min(1, dot));
  }

  function sharedTraits(a, b, valueDf) {
    const shared = [];
    const aFacts = new Map();
    facetList(a).forEach(({ facet, value }) => aFacts.set(facet + ":" + value, { facet, value }));
    facetList(b).forEach(({ facet, value }) => {
      const key = facet + ":" + value;
      if (aFacts.has(key)) {
        const df = valueDf.get(key) || 1;
        shared.push({ facet, value, df, weight: Math.log(1 + assets.length / df) });
      }
    });
    shared.sort((x, y) => y.weight - x.weight || x.df - y.df);
    const raw = shared.reduce((sum, trait) => sum + trait.weight, 0) / 3;
    return { shared, score: Math.min(1, raw) };
  }

  const similarity = buildSimilarity();
  const edges = [];
  let edgeSerial = 0;

  for (let i = 0; i < assets.length; i++) {
    for (let j = i + 1; j < assets.length; j++) {
      const likeness = cosine(similarity.vectors[i], similarity.vectors[j]);
      const traits = sharedTraits(assets[i], assets[j], similarity.valueDf);
      const a = 0.65 * likeness + 0.35 * traits.score;
      if (a >= CFG.edgeThreshold) {
        edges.push({
          id: "edge-" + (++edgeSerial),
          source: i,
          target: j,
          a,
          likeness,
          traits: traits.score,
          shared: traits.shared,
          kind: likeness >= 0.3 ? "likeness" : "traits",
          spring: traits.shared.length > 0
        });
      }
    }
  }

  edges.sort((a, b) => b.a - a.a);
  edges.forEach((edge, index) => { edge.rank = index; });

  const adjacency = assets.map(() => new Set());
  edges.forEach((edge) => {
    adjacency[edge.source].add(edge.target);
    adjacency[edge.target].add(edge.source);
  });

  function edgesBetweenSets(aSet, bSet) {
    return edges.filter((edge) => aSet.has(edge.source) && bSet.has(edge.target));
  }

  function twoHop(start) {
    const seen = new Set([start]);
    let frontier = new Set([start]);
    for (let depth = 0; depth < 2; depth++) {
      const next = new Set();
      frontier.forEach((id) => {
        adjacency[id].forEach((other) => {
          if (!seen.has(other)) {
            seen.add(other);
            next.add(other);
          }
        });
      });
      frontier = next;
    }
    return seen;
  }

  /* ==========================================================================
     3. Force model and cold layout
     ========================================================================== */

  // Springs only for edges. Keep each node's six strongest, with a top-three floor.
  function buildSprings() {
    const chosen = new Set();
    const byNode = assets.map(() => []);
    edges.forEach((edge) => {
      byNode[edge.source].push(edge);
      byNode[edge.target].push(edge);
    });
    byNode.forEach((list) => {
      list.sort((a, b) => b.a - a.a);
      const take = Math.min(6, list.length);
      for (let i = 0; i < take; i++) chosen.add(list[i]);
      if (take < 3) {
        for (let i = 0; i < Math.min(3, list.length); i++) chosen.add(list[i]);
      }
    });
    return Array.from(chosen).map((edge) => {
      const t = clamp((edge.a - CFG.edgeThreshold) / (1 - CFG.edgeThreshold), 0, 1);
      return {
        source: edge.source,
        target: edge.target,
        rest: lerp(220, 76, t),
        strength: lerp(0.1, 0.4, t),
        a: edge.a
      };
    });
  }

  const springs = buildSprings();

  function initialPositions() {
    return assets.map((asset) => {
      const def = REGION_DEFS.find((region) => region.id === asset.region);
      const rng = mulberry32(asset.seed ^ 0xa5f00d);
      const angle = rng() * Math.PI * 2;
      const radius = Math.sqrt(rng()) * def.radius;
      return {
        x: def.seed.x + Math.cos(angle) * radius,
        y: def.seed.y + Math.sin(angle) * radius
      };
    });
  }

  function forceStep(positions, velocities, opt) {
    const n = positions.length;
    const fx = new Float64Array(n);
    const fy = new Float64Array(n);
    const push = opt.push || new Map();
    const springsUsed = opt.springs || springs;

    for (let i = 0; i < n; i++) {
      fx[i] -= positions[i].x * opt.centering;
      fy[i] -= positions[i].y * opt.centering;
      const extra = push.get(i);
      if (extra) {
        fx[i] += extra.x;
        fy[i] += extra.y;
      }
    }

    for (let s = 0; s < springsUsed.length; s++) {
      const spring = springsUsed[s];
      const a = positions[spring.source];
      const b = positions[spring.target];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let d = Math.hypot(dx, dy);
      if (d < 0.001) { dx = 0.01; dy = 0; d = 0.01; }
      const f = (d - spring.rest) * spring.strength * opt.springScale;
      const ux = dx / d;
      const uy = dy / d;
      fx[spring.source] += ux * f;
      fy[spring.source] += uy * f;
      fx[spring.target] -= ux * f;
      fy[spring.target] -= uy * f;
    }

    for (let i = 0; i < n; i++) {
      const a = positions[i];
      for (let j = i + 1; j < n; j++) {
        const b = positions[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.0001) { dx = (i - j) * 0.01 + 0.01; dy = 0.01; d2 = dx * dx + dy * dy; }
        let d = Math.sqrt(d2);
        const ux = dx / d;
        const uy = dy / d;
        const repel = opt.charge / Math.max(d2, 420);
        fx[i] -= ux * repel;
        fy[i] -= uy * repel;
        fx[j] += ux * repel;
        fy[j] += uy * repel;

        const minDist = (assets[i].radius + assets[j].radius) * opt.collisionPad;
        if (d < minDist) {
          const overlap = (minDist - d) * opt.collisionScale;
          fx[i] -= ux * overlap;
          fy[i] -= uy * overlap;
          fx[j] += ux * overlap;
          fy[j] += uy * overlap;
        }
      }
    }

    let maxVelocity = 0;
    for (let i = 0; i < n; i++) {
      let vx = (velocities[i].x + fx[i]) * opt.decay;
      let vy = (velocities[i].y + fy[i]) * opt.decay;
      const speed = Math.hypot(vx, vy);
      if (speed > opt.maxStep) {
        vx = (vx / speed) * opt.maxStep;
        vy = (vy / speed) * opt.maxStep;
      }
      velocities[i].x = vx;
      velocities[i].y = vy;
      positions[i].x += vx;
      positions[i].y += vy;
      maxVelocity = Math.max(maxVelocity, Math.abs(vx) + Math.abs(vy));
    }
    return maxVelocity;
  }

  function coldLayout() {
    const positions = initialPositions();
    const velocities = assets.map(() => ({ x: 0, y: 0 }));
    const options = {
      centering: 0.0012,
      springScale: 0.055,
      charge: 6500,
      decay: 0.45,
      maxStep: 12,
      collisionPad: 1.0,
      collisionScale: 0.18
    };

    let stillFor = 0;
    for (let tick = 0; tick < CFG.coldTicks; tick++) {
      const speed = forceStep(positions, velocities, options);
      if (speed < 0.075) stillFor++; else stillFor = 0;
      if (stillFor > 24 && tick > 160) break;
    }
    return positions;
  }

  function regionSpreadLayout(homePositions, regionId) {
    const members = assets
      .map((asset, index) => ({ asset, index }))
      .filter(({ asset }) => asset.region === regionId);
    if (!members.length) return homePositions;

    const positions = homePositions.map((point) => ({ x: point.x, y: point.y }));
    const velocities = assets.map(() => ({ x: 0, y: 0 }));
    const centroid = members.reduce((acc, { index }) => {
      acc.x += homePositions[index].x;
      acc.y += homePositions[index].y;
      return acc;
    }, { x: 0, y: 0 });
    centroid.x /= members.length;
    centroid.y /= members.length;

    const memberSet = new Set(members.map((member) => member.index));
    const push = new Map();
    members.forEach(({ index, asset }) => {
      const dx = positions[index].x - centroid.x;
      const dy = positions[index].y - centroid.y;
      const d = Math.hypot(dx, dy) || 1;
      const targetDist = d + 46 + (asset.seed % 23);
      push.set(index, {
        x: (dx / d) * Math.min(1.4, (targetDist - d) * 0.03),
        y: (dy / d) * Math.min(1.4, (targetDist - d) * 0.03)
      });
    });

    const options = {
      centering: 0,
      springScale: 0.02,
      charge: 1200,
      decay: 0.4,
      maxStep: 6,
      collisionPad: 1.16,
      collisionScale: 0.22,
      push
    };

    for (let tick = 0; tick < 60; tick++) {
      // Move only the selected region; keep the rest of the field still.
      const before = positions.map((point) => ({ x: point.x, y: point.y }));
      forceStep(positions, velocities, options);
      for (let i = 0; i < positions.length; i++) {
        if (!memberSet.has(i)) {
          positions[i].x = before[i].x;
          positions[i].y = before[i].y;
          velocities[i].x = 0;
          velocities[i].y = 0;
        } else {
          const dx = positions[i].x - homePositions[i].x;
          const dy = positions[i].y - homePositions[i].y;
          const d = Math.hypot(dx, dy);
          if (d > 96) {
            positions[i].x = homePositions[i].x + (dx / d) * 96;
            positions[i].y = homePositions[i].y + (dy / d) * 96;
          }
        }
      }
    }
    return positions;
  }

  function computeRegions(positions) {
    return REGION_DEFS.map((def) => {
      const members = assets
        .map((asset, index) => ({ asset, index }))
        .filter(({ asset }) => asset.region === def.id);
      const points = members.map(({ index }) => positions[index]);
      const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
      const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      let radius = 0;
      points.forEach((point) => {
        minX = Math.min(minX, point.x);
        minY = Math.min(minY, point.y);
        maxX = Math.max(maxX, point.x);
        maxY = Math.max(maxY, point.y);
        radius = Math.max(radius, Math.hypot(point.x - cx, point.y - cy));
      });
      const hull = convexHull(points);
      const defLookup = REGION_DEFS.find((region) => region.id === def.id);
      return {
        id: def.id,
        name: def.name,
        blurb: def.blurb,
        centroid: { x: cx, y: cy },
        bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
        radius: Math.max(radius, defLookup.radius * 0.72),
        members: members.map(({ index }) => index),
        points,
        hull
      };
    });
  }

  function convexHull(points) {
    if (points.length <= 2) return points.slice();
    const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    sorted.forEach((point) => {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
      lower.push(point);
    });
    const upper = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      const point = sorted[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
      upper.push(point);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  function expandedHull(region, padding) {
    return region.hull.map((point) => {
      const dx = point.x - region.centroid.x;
      const dy = point.y - region.centroid.y;
      const d = Math.hypot(dx, dy) || 1;
      return { x: point.x + (dx / d) * padding, y: point.y + (dy / d) * padding };
    });
  }

  function pointInPolygon(point, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x, yi = polygon[i].y;
      const xj = polygon[j].x, yj = polygon[j].y;
      const intersect = ((yi > point.y) !== (yj > point.y)) &&
        (point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /* ==========================================================================
     4. Procedural thumbnails
     ========================================================================== */

  const HUE_COLOURS = {
    red: "#a6432b", orange: "#b86235", yellow: "#c39c42", green: "#5c7253",
    blue: "#3f5e73", purple: "#665574", pink: "#b47983", brown: "#795a40",
    neutral: "#3a352e"
  };

  function hexToRgb(hex) {
    const value = hex.replace("#", "");
    return {
      r: parseInt(value.slice(0, 2), 16),
      g: parseInt(value.slice(2, 4), 16),
      b: parseInt(value.slice(4, 6), 16)
    };
  }

  function rgbToHex(rgb) {
    return "#" + [rgb.r, rgb.g, rgb.b].map((channel) => {
      const hex = clamp(Math.round(channel), 0, 255).toString(16);
      return hex.length === 1 ? "0" + hex : hex;
    }).join("");
  }

  function mixColour(a, b, t) {
    const ca = hexToRgb(a);
    const cb = hexToRgb(b);
    return rgbToHex({
      r: ca.r + (cb.r - ca.r) * t,
      g: ca.g + (cb.g - ca.g) * t,
      b: ca.b + (cb.b - ca.b) * t
    });
  }

  function paletteFor(asset) {
    const hue = primaryHue(asset);
    const secondHue = asset.facets.hue[1] || hue;
    const treatment = asset.facets.color_treatment[0] || "limited";
    const accent = HUE_COLOURS[hue] || HUE_COLOURS.neutral;
    const second = HUE_COLOURS[secondHue] || accent;
    let bg = "#efe7d8";
    if (treatment === "pastel") bg = "#f2e6df";
    if (treatment === "muted" || treatment === "low_contrast") bg = "#e9e2d5";
    if (treatment === "monochrome") bg = "#eee9df";
    if (treatment === "vivid") bg = "#f3e7d5";
    const ink = hue === "neutral" ? "#27231e" : mixColour("#1e1b17", accent, 0.2);
    return {
      bg,
      ink,
      accent,
      second,
      pale: mixColour(bg, accent, 0.18),
      paleSecond: mixColour(bg, second, 0.22),
      light: mixColour(bg, "#ffffff", 0.36),
      wash: mixColour(bg, ink, 0.08)
    };
  }

  function drawTinyRule(g, x, y, w, colour, rng) {
    g.fillStyle = colour;
    g.globalAlpha = 0.5 + rng() * 0.28;
    g.fillRect(x, y, w, 1.2);
    g.globalAlpha = 1;
  }

  function drawDither(g, width, height, palette, rng, amount) {
    const cell = 5;
    for (let y = 0; y < height; y += cell) {
      for (let x = 0; x < width; x += cell) {
        const gradient = 0.22 + (x / width) * 0.55 + (y / height) * 0.2;
        if (rng() < gradient * amount) {
          g.fillStyle = rng() < 0.22 ? palette.accent : palette.ink;
          g.globalAlpha = 0.5 + rng() * 0.45;
          g.fillRect(x + (cell - 2.4) / 2, y + (cell - 2.4) / 2, 2.4, 2.4);
        }
      }
    }
    g.globalAlpha = 1;
  }

  function drawHalftone(g, width, height, palette, rng) {
    g.save();
    g.fillStyle = palette.ink;
    g.globalAlpha = 0.22;
    for (let y = 4; y < height; y += 6.4) {
      for (let x = 4; x < width; x += 6.4) {
        const rr = 0.75 + ((x * 3 + y * 5) % 7) * 0.18;
        g.beginPath();
        g.arc(x + (y % 2) * 2, y, rr, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.globalAlpha = 1;
    g.restore();
  }

  function drawGrain(g, width, height, palette, rng, count) {
    g.save();
    for (let i = 0; i < count; i++) {
      g.fillStyle = rng() < 0.5 ? palette.ink : palette.accent;
      g.globalAlpha = 0.08 + rng() * 0.22;
      const size = 0.6 + rng() * 1.6;
      g.fillRect(rng() * width, rng() * height, size, size);
    }
    g.globalAlpha = 1;
    g.restore();
  }

  function drawPhotoBlock(g, x, y, w, h, palette, rng) {
    g.fillStyle = palette.pale;
    g.fillRect(x, y, w, h);
    g.fillStyle = palette.ink;
    g.globalAlpha = 0.16;
    g.beginPath();
    g.moveTo(x, y + h * (0.32 + rng() * 0.16));
    g.lineTo(x + w, y + h * (0.16 + rng() * 0.2));
    g.lineTo(x + w, y + h);
    g.lineTo(x, y + h);
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = palette.accent;
    g.globalAlpha = 0.78;
    g.beginPath();
    g.arc(x + w * (0.66 + rng() * 0.12), y + h * (0.24 + rng() * 0.1), w * 0.13, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
  }

  function drawTypeBlock(g, x, y, w, colour, rows, rng) {
    g.fillStyle = colour;
    for (let i = 0; i < rows; i++) {
      const lineWidth = w * (0.42 + rng() * 0.56);
      g.globalAlpha = 0.17 + rng() * 0.18;
      g.fillRect(x, y + i * 6, lineWidth, 2.2);
    }
    g.globalAlpha = 1;
  }

  function drawGlyph(g, asset, palette, W, H, rng) {
    const typeClass = asset.facets.type_class[0];
    const typeStyle = asset.facets.type_style;
    let family = "'Helvetica Neue', Arial, sans-serif";
    if (typeClass === "serif_didone" || typeClass === "serif_old_style" || typeClass === "serif_slab") {
      family = "Georgia, 'Times New Roman', serif";
    } else if (typeClass === "monospace") {
      family = "Consolas, 'Courier New', monospace";
    } else if (typeClass === "display") {
      family = "'Arial Black', 'Helvetica Neue', Arial, sans-serif";
    }
    const weight = typeStyle.includes("black") ? 900 : typeStyle.includes("bold") ? 700 : typeStyle.includes("light") ? 300 : 400;
    const wide = typeStyle.includes("extended");
    const condensed = typeStyle.includes("condensed");
    const glyphs = ["Aa", "Rg", "Q", "&", "Mg", "Xy"];
    const glyph = glyphs[Math.floor(rng() * glyphs.length)];
    g.save();
    g.translate(W * (0.16 + rng() * 0.16), H * (0.66 + rng() * 0.09));
    if (wide) g.scale(1.35, 1);
    if (condensed) g.scale(0.72, 1);
    g.fillStyle = typeStyle.includes("light") ? palette.ink : palette.accent;
    g.font = weight + " " + Math.round(H * 0.5) + "px " + family;
    g.textBaseline = "alphabetic";
    g.fillText(glyph, 0, 0);
    if (rng() < 0.38) {
      g.strokeStyle = palette.ink;
      g.globalAlpha = 0.24;
      g.lineWidth = 1;
      g.strokeText(glyph, 0, 0);
      g.globalAlpha = 1;
    }
    g.restore();

    drawTinyRule(g, W * 0.78, H * 0.18, W * 0.13, palette.ink, rng);
    drawTypeBlock(g, W * 0.12, H * 0.8, W * 0.66, palette.ink, 4, rng);
  }

  function makeThumbnail(asset) {
    const W = 240;
    const H = 300;
    const c = document.createElement("canvas");
    c.width = W;
    c.height = H;
    const g = c.getContext("2d");
    const rng = mulberry32(asset.seed ^ 0x51f15e);
    const p = asset.palette;
    const comp = asset.facets.composition[0];
    const tech = asset.facets.technique[0];

    g.fillStyle = p.bg;
    g.fillRect(0, 0, W, H);

    if (comp === "diagonal") {
      g.fillStyle = p.pale;
      g.beginPath();
      g.moveTo(0, H * 0.2);
      g.lineTo(W, H * 0.62);
      g.lineTo(W, H);
      g.lineTo(0, H);
      g.closePath();
      g.fill();
    } else if (comp === "hero") {
      g.fillStyle = p.pale;
      g.fillRect(0, H * 0.34, W, H * 0.4);
    } else if (comp === "grid") {
      g.strokeStyle = p.ink;
      g.globalAlpha = 0.09;
      g.lineWidth = 1;
      for (let x = W * 0.16; x < W; x += W * 0.14) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
      }
      g.globalAlpha = 1;
    } else if (comp === "dense") {
      g.fillStyle = p.pale;
      for (let i = 0; i < 15; i++) {
        g.globalAlpha = 0.25 + rng() * 0.35;
        g.fillRect(rng() * W * 0.8, rng() * H * 0.8, 5 + rng() * 34, 4 + rng() * 38);
      }
      g.globalAlpha = 1;
    } else if (comp === "centred" || comp === "sparse") {
      g.fillStyle = p.pale;
      g.beginPath();
      g.arc(W * 0.52, H * 0.46, W * (comp === "sparse" ? 0.22 : 0.3), 0, Math.PI * 2);
      g.fill();
    }

    if (asset.kind === "font") {
      drawGlyph(g, asset, p, W, H, rng);
    } else if (asset.kind === "pdf") {
      g.fillStyle = p.light;
      g.globalAlpha = 0.7;
      g.fillRect(W * 0.13, H * 0.14, W * 0.74, H * 0.76);
      g.globalAlpha = 1;
      g.fillStyle = p.ink;
      g.fillRect(W * 0.19, H * 0.2, W * 0.4, 4);
      g.fillRect(W * 0.19, H * 0.25, W * 0.26, 2);
      drawPhotoBlock(g, W * 0.19, H * 0.32, W * 0.59, H * 0.24, p, rng);
      drawTypeBlock(g, W * 0.19, H * 0.61, W * 0.59, p.ink, 8, rng);
      g.fillStyle = p.accent;
      g.fillRect(W * 0.19, H * 0.82, W * 0.18, 2);
    } else if (asset.kind === "web") {
      g.fillStyle = p.ink;
      g.globalAlpha = 0.12;
      g.fillRect(0, 0, W, H * 0.07);
      g.globalAlpha = 1;
      g.fillStyle = p.ink;
      g.fillRect(W * 0.08, H * 0.028, W * 0.16, 2.4);
      g.fillRect(W * 0.77, H * 0.028, W * 0.05, 2);
      g.fillRect(W * 0.85, H * 0.028, W * 0.05, 2);
      if (comp === "hero" || comp === "centred" || comp === "diagonal") {
        g.fillStyle = p.accent;
        g.globalAlpha = 0.9;
        g.fillRect(W * 0.1, H * 0.16, W * 0.55, H * 0.09);
        g.fillStyle = p.ink;
        g.globalAlpha = 0.7;
        g.fillRect(W * 0.1, H * 0.29, W * 0.68, 3);
        g.globalAlpha = 0.32;
        g.fillRect(W * 0.1, H * 0.33, W * 0.48, 2);
        g.globalAlpha = 1;
        drawPhotoBlock(g, W * 0.1, H * 0.42, W * 0.8, H * 0.36, p, rng);
        drawTypeBlock(g, W * 0.1, H * 0.83, W * 0.52, p.ink, 3, rng);
      } else {
        drawPhotoBlock(g, W * 0.1, H * 0.15, W * 0.38, H * 0.4, p, rng);
        g.fillStyle = p.ink;
        g.globalAlpha = 0.7;
        g.fillRect(W * 0.54, H * 0.19, W * 0.34, 3);
        g.globalAlpha = 0.4;
        g.fillRect(W * 0.54, H * 0.24, W * 0.26, 2);
        drawTypeBlock(g, W * 0.1, H * 0.63, W * 0.78, p.ink, 7, rng);
      }
    } else {
      const inset = comp === "full_bleed" ? 0 : 18;
      if (comp === "diagonal") {
        g.fillStyle = p.accent;
        g.globalAlpha = 0.74;
        g.beginPath();
        g.moveTo(W * 0.04, H * 0.64);
        g.lineTo(W * 0.88, H * 0.16);
        g.lineTo(W * 0.96, H * 0.42);
        g.lineTo(W * 0.18, H * 0.9);
        g.closePath();
        g.fill();
        g.globalAlpha = 1;
      } else if (comp === "full_bleed" || comp === "hero") {
        drawPhotoBlock(g, inset, inset, W - inset * 2, H * 0.56, p, rng);
        g.fillStyle = p.accent;
        g.fillRect(inset, H * 0.56, W - inset * 2, H * 0.1);
      } else {
        drawPhotoBlock(g, inset + 8, inset + 10, W - inset * 2 - 16, H * 0.5, p, rng);
        g.fillStyle = p.accent;
        g.fillRect(inset + 8, H * 0.66, W * 0.26, 4);
      }
      g.fillStyle = p.ink;
      g.globalAlpha = 0.72;
      g.fillRect(W * 0.11, H * 0.72, W * 0.46, 3.5);
      g.globalAlpha = 0.35;
      g.fillRect(W * 0.11, H * 0.765, W * 0.33, 2);
      g.globalAlpha = 1;
      drawTinyRule(g, W * 0.11, H * 0.83, W * 0.18, p.accent, rng);
    }

    if (tech === "dithering") drawDither(g, W, H, p, rng, 0.92);
    if (tech === "halftone") drawHalftone(g, W, H, p, rng);
    if (tech === "grain" || tech === "photocopy") drawGrain(g, W, H, p, rng, tech === "photocopy" ? 380 : 180);
    if (tech === "photocopy") {
      g.fillStyle = p.ink;
      g.globalAlpha = 0.12;
      for (let i = 0; i < 5; i++) g.fillRect(0, rng() * H, W, 1);
      g.globalAlpha = 1;
    }
    if (tech === "screen_print") {
      g.save();
      g.globalAlpha = 0.35;
      g.fillStyle = p.second;
      g.fillRect(8, 12, W * 0.34, H * 0.16);
      g.restore();
    }
    if (tech === "pixel_art") {
      g.fillStyle = p.accent;
      g.globalAlpha = 0.45;
      for (let i = 0; i < 22; i++) {
        g.fillRect(Math.floor(rng() * 20) * 12, Math.floor(rng() * 25) * 12, 12, 12);
      }
      g.globalAlpha = 1;
    }
    if (tech === "collage") {
      g.save();
      g.globalAlpha = 0.55;
      g.fillStyle = p.light;
      g.fillRect(W * 0.48, H * 0.12, W * 0.36, H * 0.3);
      g.fillStyle = p.paleSecond;
      g.fillRect(W * 0.08, H * 0.72, W * 0.5, H * 0.16);
      g.restore();
    }
    if (tech === "glitch") {
      g.fillStyle = p.second;
      g.globalAlpha = 0.45;
      for (let i = 0; i < 4; i++) {
        g.fillRect(rng() * W * 0.2, rng() * H, W * 0.25, 3);
      }
      g.globalAlpha = 1;
    }

    // A faint page edge; the map adds the interactive frame.
    g.strokeStyle = "rgba(30,27,23,0.16)";
    g.lineWidth = 2;
    g.strokeRect(1, 1, W - 2, H - 2);

    return { canvas: c, url: c.toDataURL("image/png") };
  }

  function generateThumbnails() {
    assets.forEach((asset) => {
      asset.palette = paletteFor(asset);
      asset.thumbnail = makeThumbnail(asset);
      const rng = mulberry32(asset.seed ^ 0xc0111de);
      asset.radius = 42 + Math.floor(rng() * 17);
      asset.dotColour = asset.palette.accent;
    });
  }

  /* ==========================================================================
     5. Camera
     ========================================================================== */

  const state = {
    camera: { x: 0, y: 0, scale: 0.34 },
    cameraTween: null,
    home: [],
    current: [],
    layoutTween: null,
    regions: [],
    bounds: null,
    hover: null,
    pointer: { x: 0, y: 0, inside: false },
    dragging: false,
    dragStart: null,
    dragMoved: false,
    selectedNodeId: null,
    selectedEdgeId: null,
    selectedRegionId: null,
    result: null,
    query: "",
    queryTargets: null,
    regionTargets: null,
    visibleEdges: [],
    originsOpen: false,
    captureNote: false,
    activeSet: null,
    panelMode: "library",
    lastStatus: "",
    statusDirty: true
  };

  let dpr = 1;
  let viewWidth = 0;
  let viewHeight = 0;
  let rafId = 0;
  let dirty = true;

  function stageMetrics() {
    const rect = stage.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      panelWidth: panel.offsetWidth,
      panelVisible: window.getComputedStyle(panel).display !== "none"
    };
  }

  function usableRect() {
    const metrics = stageMetrics();
    const isNarrow = window.innerWidth <= 760;
    return {
      left: isNarrow ? 20 : 30,
      right: metrics.width - (isNarrow ? 20 : metrics.panelWidth + 26),
      top: 24,
      bottom: metrics.height - (isNarrow ? 24 : 86)
    };
  }

  function worldBounds(points) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    points.forEach((point) => {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    });
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  function cameraForBounds(bounds, padding, maxScale) {
    const metrics = stageMetrics();
    const usable = usableRect();
    const availW = Math.max(80, usable.right - usable.left);
    const availH = Math.max(80, usable.bottom - usable.top);
    const scale = Math.min(
      maxScale || 99,
      availW / Math.max(1, bounds.width + padding * 2),
      availH / Math.max(1, bounds.height + padding * 2)
    );
    const usableCx = (usable.left + usable.right) / 2;
    const usableCy = (usable.top + usable.bottom) / 2;
    const cx = bounds.minX + bounds.width / 2;
    const cy = bounds.minY + bounds.height / 2;
    return {
      scale,
      x: cx - (usableCx - metrics.width / 2) / scale,
      y: cy - (usableCy - metrics.height / 2) / scale
    };
  }

  function applyCamera(camera) {
    state.camera = {
      x: camera.x,
      y: camera.y,
      scale: clamp(camera.scale, 0.16, 2.8)
    };
    updateVisibleEdges();
    dirty = true;
  }

  function fitHome(animate) {
    const target = cameraForBounds(state.bounds, 30, 0.38);
    animateCamera(target, animate ? 620 : 0);
  }

  function animateCamera(target, duration) {
    if (!duration || prefersReducedMotion) {
      state.cameraTween = null;
      applyCamera(target);
      return;
    }
    state.cameraTween = {
      from: { ...state.camera },
      to: target,
      start: now(),
      duration
    };
    schedule();
  }

  function zoomAround(screenX, screenY, factor) {
    const metrics = stageMetrics();
    const old = state.camera;
    const nextScale = clamp(old.scale * factor, 0.16, 2.8);
    const worldX = (screenX - metrics.width / 2) / old.scale + old.x;
    const worldY = (screenY - metrics.height / 2) / old.scale + old.y;
    const next = {
      scale: nextScale,
      x: worldX - (screenX - metrics.width / 2) / nextScale,
      y: worldY - (screenY - metrics.height / 2) / nextScale
    };
    state.cameraTween = null;
    applyCamera(next);
  }

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = stage.getBoundingClientRect();
    viewWidth = Math.max(1, rect.width);
    viewHeight = Math.max(1, rect.height);
    canvas.width = Math.round(viewWidth * dpr);
    canvas.height = Math.round(viewHeight * dpr);
    canvas.style.width = viewWidth + "px";
    canvas.style.height = viewHeight + "px";
    dirty = true;
    schedule();
  }

  function schedule() {
    if (!rafId) rafId = requestAnimationFrame(frame);
  }

  function frame(timestamp) {
    rafId = 0;
    let animating = false;

    if (state.cameraTween) {
      const t = clamp((timestamp - state.cameraTween.start) / state.cameraTween.duration, 0, 1);
      const eased = easeInOut(t);
      state.camera.x = lerp(state.cameraTween.from.x, state.cameraTween.to.x, eased);
      state.camera.y = lerp(state.cameraTween.from.y, state.cameraTween.to.y, eased);
      state.camera.scale = lerp(state.cameraTween.from.scale, state.cameraTween.to.scale, eased);
      updateVisibleEdges();
      if (t >= 1) state.cameraTween = null;
      animating = true;
    }

    if (state.layoutTween) {
      const tw = state.layoutTween;
      const elapsed = timestamp - tw.start;
      const maxEnd = tw.start + tw.total;
      if (prefersReducedMotion) {
        state.current = tw.targets.map((point) => ({ x: point.x, y: point.y }));
        state.layoutTween = null;
      } else {
        for (let i = 0; i < state.current.length; i++) {
          const delay = tw.delays[i];
          const duration = tw.durations[i];
          const local = clamp((elapsed - delay) / duration, 0, 1);
          const eased = easeInOut(local);
          const from = tw.from[i];
          const to = tw.targets[i];
          state.current[i].x = lerp(from.x, to.x, eased);
          state.current[i].y = lerp(from.y, to.y, eased);
        }
        if (timestamp >= maxEnd) {
          state.current = tw.targets.map((point) => ({ x: point.x, y: point.y }));
          state.layoutTween = null;
        }
        animating = true;
      }
      updateRegionsLive();
      updateVisibleEdges();
      dirty = true;
    }

    if (dirty || animating) {
      render(timestamp);
      dirty = false;
    }

    if (animating) schedule();
  }

  function tweenLayout(targets, options) {
    const opts = options || {};
    return new Promise((resolve) => {
      if (prefersReducedMotion || opts.instant) {
        state.current = targets.map((point) => ({ x: point.x, y: point.y }));
        state.layoutTween = null;
        updateRegionsLive();
        dirty = true;
        schedule();
        resolve();
        return;
      }
      const from = state.current.map((point) => ({ x: point.x, y: point.y }));
      const t0 = now();
      const delays = new Array(assets.length).fill(0);
      const durations = new Array(assets.length).fill(opts.duration || 700);
      if (opts.stagger) {
        const source = opts.origin || { x: 0, y: 0 };
        const distances = state.home.map((point) => Math.hypot(point.x - source.x, point.y - source.y));
        const maxDistance = Math.max.apply(null, distances) || 1;
        distances.forEach((d, i) => {
          const norm = d / maxDistance;
          delays[i] = Math.round(norm * 120);
          durations[i] = Math.round(560 + (1 - norm) * 170);
        });
      }
      const total = Math.max(550, opts.duration || 700) + Math.max.apply(null, delays);
      state.layoutTween = { from, targets, start: t0, delays, durations, total };
      dirty = true;
      schedule();
      const poll = () => {
        if (!state.layoutTween) resolve();
        else requestAnimationFrame(poll);
      };
      requestAnimationFrame(poll);
    });
  }

  function updateRegionsLive() {
    const live = computeRegions(state.current);
    state.regions = live;
    dirty = true;
  }

  /* ==========================================================================
     6. Rendering
     ========================================================================== */

  function worldToScreen(point) {
    return {
      x: (point.x - state.camera.x) * state.camera.scale + viewWidth / 2,
      y: (point.y - state.camera.y) * state.camera.scale + viewHeight / 2
    };
  }

  function zoomTier() {
    if (state.camera.scale < 0.4) return "library";
    if (state.camera.scale < 1.2) return "region";
    return "detail";
  }

  function dimFactor(index) {
    if (state.selectedNodeId !== null) {
      return state.activeSet && state.activeSet.has(index) ? 1 : 0.15;
    }
    if (state.result) {
      if (state.result.state === "nothing") return 1;
      return state.result.matchedIds.has(index) ? 1 : 0.22;
    }
    if (state.selectedEdgeId) {
      const edge = edges.find((item) => item.id === state.selectedEdgeId);
      if (edge && (edge.source === index || edge.target === index)) return 1;
      return 0.45;
    }
    return 1;
  }

  function render(timestamp) {
    if (!viewWidth || !viewHeight) return;
    const cam = state.camera;
    const scale = cam.scale;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewWidth, viewHeight);
    ctx.fillStyle = "#f6f2ea";
    ctx.fillRect(0, 0, viewWidth, viewHeight);

    ctx.setTransform(
      dpr * scale, 0, 0, dpr * scale,
      dpr * (viewWidth / 2 - cam.x * scale),
      dpr * (viewHeight / 2 - cam.y * scale)
    );

    drawRegionTints();
    drawEdges();
    drawNodes();
    drawSelectedHull();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (zoomTier() === "library") drawRegionLabels();
    if (zoomTier() === "detail") drawDetailCaptions();
    drawHoverRing();

    updateStatusLine();
  }

  function drawRegionTints() {
    state.regions.forEach((region) => {
      const radius = Math.max(region.radius * 1.65, 170);
      const gradient = ctx.createRadialGradient(
        region.centroid.x, region.centroid.y, Math.max(20, region.radius * 0.1),
        region.centroid.x, region.centroid.y, radius
      );
      gradient.addColorStop(0, "rgba(30, 27, 23, 0.030)");
      gradient.addColorStop(0.72, "rgba(30, 27, 23, 0.017)");
      gradient.addColorStop(1, "rgba(30, 27, 23, 0)");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(region.centroid.x, region.centroid.y, radius, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function drawEdges() {
    const scale = state.camera.scale;
    const selectedEdge = state.selectedEdgeId
      ? edges.find((edge) => edge.id === state.selectedEdgeId)
      : null;

    state.visibleEdges.forEach((edge) => {
      if (selectedEdge && edge.id === selectedEdge.id) return;
      const a = state.current[edge.source];
      const b = state.current[edge.target];
      const alpha = edgeAlpha(edge);
      if (alpha <= 0.012) return;

      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = "rgba(30, 27, 23, " + alpha.toFixed(3) + ")";
      ctx.lineWidth = (edge.kind === "likeness" ? 0.72 : 0.82) / scale;
      if (edge.kind === "traits") {
        ctx.setLineDash([4.5 / scale, 4.5 / scale]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.stroke();
    });
    ctx.setLineDash([]);

    if (selectedEdge) {
      const a = state.current[selectedEdge.source];
      const b = state.current[selectedEdge.target];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = "#a6432b";
      ctx.lineWidth = 1.5 / scale;
      ctx.stroke();
    }
  }

  function edgeAlpha(edge) {
    let alpha = 0.13 + clamp((edge.a - CFG.edgeThreshold) / 0.38, 0, 1) * 0.42;
    if (state.selectedEdgeId) {
      return edge.id === state.selectedEdgeId ? 1 : alpha * 0.16;
    }
    if (state.selectedNodeId !== null) {
      const inActive = state.activeSet && state.activeSet.has(edge.source) && state.activeSet.has(edge.target);
      return inActive ? Math.min(0.58, alpha + 0.1) : alpha * 0.1;
    }
    if (state.result) {
      if (state.result.state === "nothing") return alpha;
      const bothMatched = state.result.matchedIds.has(edge.source) && state.result.matchedIds.has(edge.target);
      return bothMatched ? Math.min(0.62, alpha + 0.16) : alpha * 0.18;
    }
    if (state.selectedRegionId) {
      return Math.min(0.58, alpha + 0.05);
    }
    return alpha;
  }

  function drawNodes() {
    const scale = state.camera.scale;
    const tier = zoomTier();
    const w = CFG.thumbnailW;
    const h = CFG.thumbnailH;

    assets.forEach((asset, index) => {
      const point = state.current[index];
      const dim = dimFactor(index);
      const isSelected = state.selectedNodeId === index;
      const isMatched = state.selectedNodeId === null && state.result && state.result.matchedIds.has(index);
      const near = state.selectedNodeId !== null && state.activeSet && state.activeSet.has(index);

      if (scale < 0.4) {
        const radius = (isSelected ? 5.2 : isMatched ? 4.4 : near ? 4.1 : 3.4) / scale;
        ctx.globalAlpha = dim;
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = asset.dotColour;
        ctx.fill();
        if (isMatched || isSelected) {
          ctx.beginPath();
          ctx.arc(point.x, point.y, radius + 2.5 / scale, 0, Math.PI * 2);
          ctx.strokeStyle = "#a6432b";
          ctx.lineWidth = 1 / scale;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        return;
      }

      ctx.globalAlpha = dim;
      ctx.drawImage(asset.thumbnail.canvas, point.x - w / 2, point.y - h / 2, w, h);
      ctx.globalAlpha = 1;

      ctx.strokeStyle = isSelected || isMatched
        ? "rgba(166, 67, 43, 0.9)"
        : "rgba(30, 27, 23, 0.28)";
      ctx.lineWidth = (isSelected ? 1.6 : isMatched ? 1.2 : 0.8) / scale;
      ctx.strokeRect(point.x - w / 2, point.y - h / 2, w, h);

      if (isSelected) {
        ctx.strokeStyle = "#a6432b";
        ctx.lineWidth = 1.4 / scale;
        ctx.setLineDash([3 / scale, 3 / scale]);
        ctx.strokeRect(point.x - w / 2 - 5 / scale, point.y - h / 2 - 5 / scale, w + 10 / scale, h + 10 / scale);
        ctx.setLineDash([]);
      }

      if (tier === "detail" && (dim > 0.5 || isSelected)) {
        const screen = worldToScreen(point);
        const labelWidth = w * scale;
        if (screen.x > -labelWidth && screen.x < viewWidth + labelWidth &&
            screen.y > -80 && screen.y < viewHeight + 80) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          drawNodeCaption(asset, point, scale, dim);
          ctx.setTransform(
            dpr * scale, 0, 0, dpr * scale,
            dpr * (viewWidth / 2 - state.camera.x * scale),
            dpr * (viewHeight / 2 - state.camera.y * scale)
          );
        }
      }
    });
  }

  function drawNodeCaption(asset, point, scale, dim) {
    const screen = worldToScreen(point);
    const maxWidth = CFG.thumbnailW * scale;
    const y = screen.y + (CFG.thumbnailH * scale) / 2 + 13;
    ctx.globalAlpha = dim;
    ctx.font = "10px 'Inter Tight', Arial, sans-serif";
    ctx.fillStyle = "#1e1b17";
    let text = asset.label;
    while (ctx.measureText(text).width > maxWidth && text.length > 4) {
      text = text.slice(0, -2);
    }
    if (text !== asset.label) text += "…";
    const width = ctx.measureText(text).width;
    ctx.fillStyle = "rgba(246, 242, 234, 0.86)";
    ctx.fillRect(screen.x - width / 2 - 2, y - 8, width + 4, 12);
    ctx.fillStyle = "#1e1b17";
    ctx.textAlign = "center";
    ctx.fillText(text, screen.x, y);
    ctx.textAlign = "left";
    ctx.globalAlpha = 1;
  }

  function drawRegionLabels() {
    ctx.textAlign = "center";
    state.regions.forEach((region) => {
      const point = worldToScreen({ x: region.centroid.x, y: region.bounds.minY });
      const y = point.y - 24;
      const x = clamp(point.x, 96, viewWidth - 96);
      if (y < 12 || y > viewHeight - 80) return;

      const isSelected = state.selectedRegionId === region.id;
      const isWinner = state.result && state.result.winnerRegion === region.id;
      const name = region.name.toUpperCase();
      ctx.font = "600 9px 'Inter Tight', Arial, sans-serif";
      const nameWidth = ctx.measureText(name).width + name.length * 0.7;
      const countText = String(region.members.length);
      ctx.font = "8px 'IBM Plex Mono', Consolas, monospace";
      const countWidth = ctx.measureText(countText).width;
      const total = nameWidth + countWidth + 17;
      const left = x - total / 2;

      ctx.fillStyle = "rgba(246, 242, 234, 0.88)";
      ctx.fillRect(left - 5, y - 10, total + 10, 18);
      ctx.strokeStyle = "rgba(30, 27, 23, 0.14)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left - 5, y + 8.5);
      ctx.lineTo(left + total + 5, y + 8.5);
      ctx.stroke();

      ctx.fillStyle = isSelected || isWinner ? "#a6432b" : "rgba(30, 27, 23, 0.68)";
      ctx.font = "600 9px 'Inter Tight', Arial, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(name, left + 7, y + 3.5);
      ctx.fillStyle = isSelected || isWinner ? "#a6432b" : "rgba(30, 27, 23, 0.4)";
      ctx.font = "8px 'IBM Plex Mono', Consolas, monospace";
      ctx.fillText(countText, left + 7 + nameWidth + 5, y + 3.5);

      // A rust tick marks the label without adding an icon.
      ctx.fillStyle = "#a6432b";
      ctx.fillRect(left - 1, y - 3, 2, 6);

      region.labelHit = { x: left - 6, y: y - 12, width: total + 12, height: 22 };
      ctx.textAlign = "center";
    });
    ctx.textAlign = "left";
  }

  function drawSelectedHull() {
    if (!state.selectedRegionId || state.result) return;
    const region = state.regions.find((item) => item.id === state.selectedRegionId);
    if (!region) return;
    const hull = expandedHull(region, 40);
    if (hull.length < 3) return;
    ctx.beginPath();
    hull.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    ctx.closePath();
    ctx.strokeStyle = "rgba(30, 27, 23, 0.52)";
    ctx.lineWidth = 1 / state.camera.scale;
    ctx.stroke();
  }

  function drawHoverRing() {
    if (!state.hover || state.hover.type !== "node" || state.dragging) return;
    const index = state.hover.index;
    const point = state.current[index];
    const scale = state.camera.scale;
    ctx.setTransform(
      dpr * scale, 0, 0, dpr * scale,
      dpr * (viewWidth / 2 - state.camera.x * scale),
      dpr * (viewHeight / 2 - state.camera.y * scale)
    );
    if (scale < 0.4) {
      ctx.beginPath();
      ctx.arc(point.x, point.y, 8 / scale, 0, Math.PI * 2);
      ctx.strokeStyle = "#a6432b";
      ctx.lineWidth = 1 / scale;
      ctx.stroke();
    } else {
      const w = CFG.thumbnailW;
      const h = CFG.thumbnailH;
      ctx.strokeStyle = "#a6432b";
      ctx.lineWidth = 1.2 / scale;
      ctx.strokeRect(point.x - w / 2 - 3 / scale, point.y - h / 2 - 3 / scale, w + 6 / scale, h + 6 / scale);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function updateStatusLine() {
    const tier = zoomTier();
    const tierLabel = tier === "library" ? "Library" : tier === "region" ? "Region" : "Detail";
    const edgeCount = state.visibleEdges.length;
    const status = assets.length + " nodes · " + edgeCount + " edges visible";
    const scaleText = state.camera.scale.toFixed(2) + "×";
    if (zoomMode.textContent !== tierLabel) zoomMode.textContent = tierLabel;
    if (zoomScale.textContent !== scaleText) zoomScale.textContent = scaleText;
    if (mapStatus.textContent !== status) mapStatus.textContent = status;
  }

  /* ==========================================================================
     7. Visible edges and hit testing
     ========================================================================== */

  function updateVisibleEdges() {
    const tier = zoomTier();
    const budget = tier === "library" ? CFG.libraryEdgeBudget : tier === "region" ? CFG.regionEdgeBudget : CFG.detailEdgeBudget;
    let candidates;

    if (state.selectedRegionId) {
      const region = state.regions.find((item) => item.id === state.selectedRegionId);
      const memberSet = new Set(region ? region.members : []);
      candidates = edges.filter((edge) => memberSet.has(edge.source) && memberSet.has(edge.target));
    } else if (tier === "detail" && state.selectedNodeId !== null) {
      const active = state.activeSet || new Set([state.selectedNodeId]);
      candidates = edges.filter((edge) => active.has(edge.source) && active.has(edge.target));
    } else if (tier !== "library") {
      const margin = 90;
      const within = (index) => {
        const screen = worldToScreen(state.current[index]);
        return screen.x > -margin && screen.x < viewWidth + margin &&
          screen.y > -margin && screen.y < viewHeight + margin;
      };
      candidates = edges.filter((edge) => within(edge.source) && within(edge.target));
      if (candidates.length < 8) {
        candidates = edges.filter((edge) => within(edge.source) || within(edge.target));
      }
    } else {
      candidates = edges;
    }

    const sorted = candidates.slice().sort((a, b) => b.a - a.a).slice(0, budget);
    if (state.selectedEdgeId && !sorted.some((edge) => edge.id === state.selectedEdgeId)) {
      const selected = edges.find((edge) => edge.id === state.selectedEdgeId);
      if (selected) {
        sorted.pop();
        sorted.push(selected);
      }
    }
    state.visibleEdges = sorted;
    updateStatusLine();
  }

  function screenPosition(index) {
    return worldToScreen(state.current[index]);
  }

  function nodeAt(screenX, screenY) {
    const scale = state.camera.scale;
    let best = null;
    let bestDistance = Infinity;
    for (let i = assets.length - 1; i >= 0; i--) {
      const screen = screenPosition(i);
      let hitRadius;
      if (scale < 0.4) {
        hitRadius = 11;
      } else {
        const halfW = (CFG.thumbnailW * scale) / 2 + 4;
        const halfH = (CFG.thumbnailH * scale) / 2 + 4;
        if (Math.abs(screenX - screen.x) <= halfW && Math.abs(screenY - screen.y) <= halfH) {
          const d = Math.hypot(screenX - screen.x, screenY - screen.y);
          if (d < bestDistance) {
            bestDistance = d;
            best = { type: "node", index: i };
          }
        }
        continue;
      }
      const d = Math.hypot(screenX - screen.x, screenY - screen.y);
      if (d <= hitRadius && d < bestDistance) {
        bestDistance = d;
        best = { type: "node", index: i };
      }
    }
    return best;
  }

  function pointSegmentDistance(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq === 0) return Math.hypot(px - ax, py - ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / lengthSq;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function edgeAt(screenX, screenY) {
    let best = null;
    let bestDistance = 7.5;
    state.visibleEdges.forEach((edge) => {
      const a = screenPosition(edge.source);
      const b = screenPosition(edge.target);
      const d = pointSegmentDistance(screenX, screenY, a.x, a.y, b.x, b.y);
      if (d < bestDistance) {
        bestDistance = d;
        best = { type: "edge", edge };
      }
    });
    return best;
  }

  function regionLabelAt(screenX, screenY) {
    if (zoomTier() !== "library") return null;
    for (const region of state.regions) {
      const hit = region.labelHit;
      if (hit && screenX >= hit.x && screenX <= hit.x + hit.width &&
          screenY >= hit.y && screenY <= hit.y + hit.height) {
        return { type: "region-label", region };
      }
    }
    return null;
  }

  function regionAt(screenX, screenY) {
    const world = {
      x: (screenX - viewWidth / 2) / state.camera.scale + state.camera.x,
      y: (screenY - viewHeight / 2) / state.camera.scale + state.camera.y
    };
    for (const region of state.regions) {
      const hull = expandedHull(region, 24);
      if (hull.length >= 3 && pointInPolygon(world, hull)) {
        return { type: "region", region };
      }
    }
    return null;
  }

  function hitTest(screenX, screenY) {
    return nodeAt(screenX, screenY) ||
      regionLabelAt(screenX, screenY) ||
      edgeAt(screenX, screenY) ||
      regionAt(screenX, screenY) ||
      null;
  }

  /* ==========================================================================
     8. Tooltips
     ========================================================================== */

  function tooltipPosition(clientX, clientY) {
    const stageRect = stage.getBoundingClientRect();
    let x = clientX - stageRect.left;
    let y = clientY - stageRect.top;
    tooltip.hidden = false;
    const tw = tooltip.offsetWidth;
    const th = tooltip.offsetHeight;
    if (x + tw + 28 > viewWidth) x = Math.max(8, x - tw - 18);
    if (y + th + 24 > viewHeight) y = Math.max(8, y - th - 18);
    tooltip.style.left = x + "px";
    tooltip.style.top = y + "px";
  }

  function showNodeTooltip(index, clientX, clientY) {
    const asset = assets[index];
    const matched = state.result && state.result.matchedIds.has(index);
    tooltip.innerHTML =
      '<span class="tooltip-title">' + escapeHTML(asset.label) + "</span>" +
      '<span class="tooltip-meta">' + kindLabel(asset.kind) + " · " + escapeHTML(asset.regionName) +
      (matched ? " · query match" : "") + "</span>" +
      '<span class="tooltip-body">' + escapeHTML(asset.summary.slice(0, 150)) + (asset.summary.length > 150 ? "…" : "") + "</span>" +
      '<span class="tooltip-hint">Select to inspect this reference</span>';
    tooltipPosition(clientX, clientY);
  }

  function showEdgeTooltip(edge, clientX, clientY) {
    const source = assets[edge.source];
    const target = assets[edge.target];
    const traitRows = edge.shared.length
      ? '<ul class="tooltip-traits">' + edge.shared.slice(0, 7).map((trait) =>
        "<li><span>" + escapeHTML(FACETS[trait.facet].label.toLowerCase() + " · " + facetLabel(trait.facet, trait.value).toLowerCase()) +
        "</span><span>" + trait.df + "/120</span></li>"
      ).join("") + (edge.shared.length > 7 ? "<li><span>+" + (edge.shared.length - 7) + " more shared</span><span></span></li>" : "") + "</ul>"
      : '<span class="tooltip-body">No shared facet values; likeness carries this edge.</span>';
    tooltip.innerHTML =
      '<span class="tooltip-title">' + escapeHTML(source.label) + " ↔ " + escapeHTML(target.label) + "</span>" +
      '<span class="tooltip-meta">' + (edge.kind === "likeness" ? "Likeness edge" : "Shared-trait edge") +
      " · a " + edge.a.toFixed(2) + " · likeness " + edge.likeness.toFixed(2) + " · traits " + edge.traits.toFixed(2) + "</span>" +
      traitRows +
      '<span class="tooltip-hint">Click to see the full reasoning</span>';
    tooltipPosition(clientX, clientY);
  }

  function showRegionTooltip(region, clientX, clientY) {
    tooltip.innerHTML =
      '<span class="tooltip-title">' + escapeHTML(region.name) + "</span>" +
      '<span class="tooltip-meta">' + region.members.length + " synthetic references</span>" +
      '<span class="tooltip-body">' + escapeHTML(region.blurb) + "</span>" +
      '<span class="tooltip-hint">' + (state.result ? "Return to the result card" : "Select this region") + "</span>";
    tooltipPosition(clientX, clientY);
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  function updateHover(screenX, screenY, clientX, clientY) {
    const hit = hitTest(screenX, screenY);
    state.hover = hit;
    canvas.classList.toggle("is-over-node", !!(hit && hit.type === "node"));
    canvas.classList.toggle("is-over-edge", !!(hit && hit.type === "edge"));
    canvas.classList.toggle("is-over-region", !!(hit && (hit.type === "region-label" || hit.type === "region")));
    if (!hit) {
      hideTooltip();
      dirty = true;
      return;
    }
    if (hit.type === "node") showNodeTooltip(hit.index, clientX, clientY);
    else if (hit.type === "edge") showEdgeTooltip(hit.edge, clientX, clientY);
    else showRegionTooltip(hit.region, clientX, clientY);
    dirty = true;
  }

  /* ==========================================================================
     9. Query engine
     ========================================================================== */

  const SAMPLE_COPY = {
    "dithering": {
      state: "thin",
      winnerRegion: "dither",
      preferredRunner: "halftone",
      confidence: (r) => "Thin — " + r.refs + " references from " + r.origins +
        " independent sources share a one-bit screen, but they disagree on what it is for.",
      runnerReason: "Shares the print temperament, but its screen is a dot lattice rather than a one-bit threshold."
    },
    "red": {
      state: "strong",
      winnerRegion: "rust",
      preferredRunner: "halftone",
      confidence: (r) => "Strong — " + r.refs + " references from " + r.origins +
        " independent sources carry red as the dominant ink, not a trace.",
      runnerReason: "Close on ink temperature, but the red there is a supporting note; its organising idea is the photograph."
    },
    "wide font": {
      state: "strong",
      winnerRegion: "wide",
      preferredRunner: "heroes",
      confidence: (r) => "Strong — " + r.refs + " references from " + r.origins +
        " independent sources treat the extended width as structure, not decoration.",
      runnerReason: "Shares the wide sans and the grid, but it is specimen-led rather than a first fold."
    },
    "website heroes": {
      state: "emerging",
      winnerRegion: "heroes",
      preferredRunner: "wide",
      confidence: (r) => "Emerging — " + r.refs + " references drawing on " + r.origins +
        " independent sources open on a hero; one more source would settle the pattern.",
      runnerReason: "Uses the same wide grotesque vocabulary, but the references are type sheets, not opening screens."
    },
    "didone editorial": {
      state: "strong",
      winnerRegion: "didone",
      preferredRunner: "books",
      confidence: (r) => "Strong — " + r.refs + " references from " + r.origins +
        " independent sources pair a Didone with an editorial page.",
      runnerReason: "Old-style serifs and paper calm are close, but only a few references make an editorial page of it."
    },
    "diagonal gradient mesh": {
      state: "nothing",
      winnerRegion: "soft",
      preferredRunner: "soft",
      nothing: true,
      confidence: () => "Nothing yet — no reference combines a diagonal composition with a gradient mesh. Four nearest values are below.",
      runnerReason: "The diagonal is present in a few soft studies, but a gradient mesh is not in the vocabulary or the library."
    }
  };

  const CUSTOM_ALIASES = {
    "type_style:extended": ["wide font", "wide type", "wide", "extended", "expanded", "broad"],
    "type_style:condensed": ["condensed", "narrow", "compressed"],
    "type_style:light": ["light", "thin weight"],
    "type_style:high_contrast": ["high contrast", "thick thin", "stroke contrast"],
    "format:editorial_page": ["editorial", "editorial page", "editorial pages", "spread", "spreads", "dps", "magazine page"],
    "format:website": ["website", "websites", "web", "webpage", "landing page", "site"],
    "format:poster": ["poster", "posters", "billboard", "flyer", "broadside"],
    "format:book_cover": ["book cover", "book covers", "jacket", "paperback"],
    "format:packaging": ["packaging", "package", "label", "wrapper", "tin"],
    "format:type_specimen": ["type specimen", "specimen", "type sheet", "font specimen"],
    "composition:hero": ["hero", "heroes", "above the fold", "opening screen", "first fold"],
    "composition:diagonal": ["diagonal", "diagonals", "slant", "tilted"],
    "composition:sparse": ["sparse", "minimal", "airy", "white space"],
    "technique:dithering": ["dithering", "dither", "bayer", "one bit", "one bit screen", "quantised", "early screen"],
    "technique:halftone": ["halftone", "halftones", "dot screen", "newsprint"],
    "technique:photocopy": ["photocopy", "photocopies", "xerox", "toner"],
    "technique:screen_print": ["screen print", "silkscreen", "screen printed"],
    "technique:vector_flat": ["flat vector", "vector flat", "vector"],
    "hue:red": ["red", "rust", "terracotta", "crimson", "vermillion", "scarlet"],
    "hue:neutral": ["neutral", "black and white", "cream", "grey", "gray"],
    "color_treatment:monochrome": ["monochrome", "black and white", "greyscale", "grayscale"],
    "color_treatment:pastel": ["pastel", "pale", "soft colour", "soft color"],
    "color_treatment:vivid": ["vivid", "saturated", "bright", "acid"],
    "type_class:serif_didone": ["didone", "didot", "bodoni", "modern serif", "high contrast serif"],
    "type_class:serif_old_style": ["old style", "old style serif", "garalde"],
    "type_class:sans_grotesque": ["grotesque", "grotesk", "neo grotesque", "swiss sans"],
    "type_class:sans_geometric": ["geometric sans", "geometric", "futura"],
    "type_class:monospace": ["monospace", "mono", "code font", "typewriter"],
    "image_kind:photograph": ["photograph", "photo", "photography"],
    "image_kind:illustration": ["illustration", "drawing", "painted"],
    "image_kind:render_3d": ["3d render", "render", "cgi"],
    "style:swiss": ["swiss", "international style"],
    "style:constructivist": ["constructivist", "constructivism"],
    "style:brutalist": ["brutalist", "brutalism", "web brutalism"],
    "style:y2k": ["y2k", "chrome", "early digital"]
  };

  function normaliseText(text) {
    return text
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function buildLexicon() {
    const entries = [];
    FACET_ORDER.forEach((facet) => {
      Object.keys(FACETS[facet].values).forEach((value) => {
        const label = facetLabel(facet, value).toLowerCase();
        const valueWords = value.replace(/_/g, " ");
        const terms = new Set([label, valueWords]);
        if (!label.endsWith("s")) terms.add(label + "s");
        (CUSTOM_ALIASES[facet + ":" + value] || []).forEach((term) => terms.add(term));
        const clean = Array.from(terms)
          .map(normaliseText)
          .filter((term) => term.length > 1);
        clean.forEach((term) => { if (!term) terms.delete(term); });
        entries.push({ facet, value, terms: Array.from(new Set(clean)) });
      });
    });
    return entries;
  }

  const LEXICON = buildLexicon();
  const SORTED_TERMS = [];
  LEXICON.forEach((entry) => {
    entry.terms.forEach((term) => SORTED_TERMS.push({ facet: entry.facet, value: entry.value, term }));
  });
  SORTED_TERMS.sort((a, b) => b.term.length - a.term.length || a.term.localeCompare(b.term));

  function parseQuery(text) {
    let remaining = " " + normaliseText(text) + " ";
    const slots = [];
    const seen = new Set();

    SORTED_TERMS.forEach((candidate) => {
      const key = candidate.facet + ":" + candidate.value;
      if (seen.has(key)) return;
      const needle = " " + candidate.term + " ";
      if (remaining.indexOf(needle) === -1) return;
      seen.add(key);
      slots.push({ facet: candidate.facet, value: candidate.value, term: candidate.term });
      remaining = remaining.replace(needle, " ");
    });

    const unknown = remaining
      .trim()
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOPWORDS.has(word));

    return { slots, unknown, normalised: normaliseText(text) };
  }

  const summaryTokens = new Map(assets.map((asset) => [asset.index, new Set(tokenizeSummary(asset.summary))]));

  function slotMatchCount(asset, slots) {
    return slots.reduce((count, slot) =>
      count + ((asset.facets[slot.facet] || []).includes(slot.value) ? 1 : 0), 0);
  }

  function assetSummaryHits(asset, unknown) {
    const tokens = summaryTokens.get(asset.index);
    return unknown.reduce((count, word) => count + (tokens.has(word) ? 1 : 0), 0);
  }

  // A source is one host + collection path. One reference may draw on several
  // sources, so source counts can exceed reference counts by design.
  function uniqueOrigins(indices) {
    const map = new Map();
    indices.forEach((index) => {
      assets[index].sources.forEach((source) => {
        map.set(source.host + "|" + source.collection, source);
      });
    });
    return Array.from(map.values());
  }

  function regionAffinity(regionId) {
    const sourceRegion = regionId;
    const scores = new Map();
    REGION_DEFS.forEach((def) => { if (def.id !== sourceRegion) scores.set(def.id, 0); });
    edges.forEach((edge) => {
      const a = assets[edge.source].region;
      const b = assets[edge.target].region;
      if (a === b) return;
      if (a === sourceRegion) scores.set(b, (scores.get(b) || 0) + edge.a);
      if (b === sourceRegion) scores.set(a, (scores.get(a) || 0) + edge.a);
    });
    let best = null;
    let bestScore = -1;
    scores.forEach((score, id) => {
      if (score > bestScore) { bestScore = score; best = id; }
    });
    return best || REGION_DEFS.find((def) => def.id !== sourceRegion).id;
  }

  function topValues(indices, limit) {
    const counts = new Map();
    indices.forEach((index) => {
      const seen = new Set();
      facetList(assets[index]).forEach(({ facet, value }) => {
        const key = facet + ":" + value;
        if (seen.has(key)) return;
        seen.add(key);
        counts.set(key, (counts.get(key) || 0) + 1);
      });
    });
    return Array.from(counts.entries()).map(([key, count]) => {
      const [facet, value] = key.split(":");
      return { facet, value, count, df: similarity.valueDf.get(key) || 1 };
    }).sort((a, b) => b.count - a.count || a.df - b.df).slice(0, limit);
  }

  function chooseEvidence(indices, slots, unknown, max) {
    const sorted = indices.slice().sort((a, b) => {
      const aHits = slotMatchCount(assets[a], slots);
      const bHits = slotMatchCount(assets[b], slots);
      if (aHits !== bHits) return bHits - aHits;
      const aSummary = assetSummaryHits(assets[a], unknown);
      const bSummary = assetSummaryHits(assets[b], unknown);
      if (aSummary !== bSummary) return bSummary - aSummary;
      return a - b;
    });
    const chosen = [];
    const seenKind = new Set();
    for (let i = 0; i < sorted.length && chosen.length < max; i++) {
      const asset = assets[sorted[i]];
      if (!seenKind.has(asset.kind) || chosen.length >= Math.min(3, sorted.length)) {
        chosen.push(sorted[i]);
        seenKind.add(asset.kind);
      }
    }
    for (let i = 0; i < sorted.length && chosen.length < max; i++) {
      if (!chosen.includes(sorted[i])) chosen.push(sorted[i]);
    }
    return chosen;
  }

  function sampleConfidence(copy, result) {
    if (!copy) return "";
    return copy.confidence({
      refs: result.matchedIds.size,
      origins: result.origins.length,
      query: result.query
    });
  }

  function genericConfidence(result) {
    const n = result.matchedIds.size;
    const origins = result.origins.length;
    if (result.state === "nothing") {
      return "Nothing yet — no reference carries this combination. The nearest values are below.";
    }
    if (result.state === "thin conjunction") {
      return "Thin conjunction — the two anchors exist separately, but no single reference shows both.";
    }
    if (result.state === "strong") {
      return "Strong — " + n + " references from " + origins +
        " independent sources agree on the same facets.";
    }
    if (result.state === "emerging") {
      return "Emerging — " + n + " references from " + origins +
        " sources line up, but the pattern needs another source.";
    }
    return "Thin — " + n + " references are close enough to point at, but the group is not yet consistent.";
  }

  function genericRunnerReason(runner, winner, anchorText, candidateCount) {
    const winnerValues = new Set(topValues(state.regions.find((r) => r.id === winner.id).members, 14)
      .map((value) => value.facet + ":" + value.value));
    const overlap = topValues(runner.members, 14)
      .find((value) => winnerValues.has(value.facet + ":" + value.value));
    const overlapText = overlap
      ? facetLabel(overlap.facet, overlap.value).toLowerCase()
      : "the same visual temperature";
    return "Shares " + overlapText + " with the winner, but only " + candidateCount +
      " of its " + runner.members.length + " references carry " + anchorText + ".";
  }

  function buildNothingResult(query, parsed, sample) {
    const preview = {};
    preview.query = query;
    preview.normalised = parsed.normalised;
    preview.slots = parsed.slots;
    preview.state = "nothing";
    preview.stateLabel = "Nothing yet";
    preview.confidence = sample ? sample.confidence({ refs: 0, origins: 0, query }) : genericConfidence({ state: "nothing" });
    preview.matchedIds = new Set();
    preview.evidence = [];
    preview.candidateIndices = [];
    preview.origins = [];
    preview.originCount = 0;
    preview.clusterSize = 0;
    preview.winnerRegion = sample ? sample.winnerRegion : (REGION_DEFS.find((def) =>
      assets.some((asset) => asset.region === def.id && parsed.slots.every((slot) =>
        (asset.facets[slot.facet] || []).includes(slot.value)))) || REGION_DEFS[9]).id;
    preview.facetChips = [];

    const nearest = [];
    const addNearest = (facet, value) => {
      if (!FACETS[facet] || !FACETS[facet].values[value]) return;
      if (nearest.some((item) => item.facet === facet && item.value === value)) return;
      nearest.push({
        facet,
        value,
        count: similarity.valueDf.get(facet + ":" + value) || 0
      });
    };
    parsed.slots.forEach((slot) => addNearest(slot.facet, slot.value));
    addNearest("color_treatment", "pastel");
    addNearest("technique", "vector_flat");
    addNearest("style", "y2k");
    addNearest("hue", "purple");
    preview.nearestValues = nearest.slice(0, 4);

    // Three nearby references make the absence inspectable without pretending they match.
    const scoreFor = (asset) => {
      let score = 0;
      parsed.slots.forEach((slot) => { if ((asset.facets[slot.facet] || []).includes(slot.value)) score += 3; });
      if ((asset.facets.composition || []).includes("diagonal")) score += 2;
      if ((asset.facets.color_treatment || []).includes("pastel")) score += 1;
      if ((asset.facets.technique || []).includes("vector_flat")) score += 1;
      return score;
    };
    const ranked = assets.map((asset) => ({ index: asset.index, score: scoreFor(asset) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, 3)
      .map((item) => item.index);
    preview.nearestIndices = ranked;
    preview.evidence = ranked;

    const runnerId = sample && sample.preferredRunner || "soft";
    const runnerDef = REGION_DEFS.find((def) => def.id === runnerId) || REGION_DEFS[9];
    const runnerRegion = state.regions.find((region) => region.id === runnerDef.id) || state.regions[9];
    preview.runnerUp = {
      id: runnerRegion.id,
      name: runnerRegion.name,
      count: runnerRegion.members.length,
      reason: sample ? sample.runnerReason : "The nearest region shares a pale, low-contrast surface, but nothing in it carries a gradient mesh."
    };
    preview.anchorLabels = parsed.slots.map((slot) => facetLabel(slot.facet, slot.value));
    return preview;
  }

  function buildResult(query) {
    const parsed = parseQuery(query);
    const normalised = parsed.normalised;
    const sample = SAMPLE_COPY[normalised] || null;
    const unknown = parsed.unknown;

    const forcedNothing = sample && sample.nothing;
    const tooManyUnknown = unknown.length >= 2 && parsed.slots.length <= 1;

    let candidates = [];
    if (parsed.slots.length) {
      candidates = assets
        .filter((asset) => slotMatchCount(asset, parsed.slots) > 0)
        .map((asset) => asset.index);
    } else if (unknown.length) {
      candidates = assets
        .filter((asset) => assetSummaryHits(asset, unknown) > 0)
        .map((asset) => asset.index);
    }

    if (!candidates.length || forcedNothing || tooManyUnknown) {
      return buildNothingResult(query, parsed, sample);
    }

    const allSlotIds = parsed.slots.length
      ? new Set(assets
        .filter((asset) => parsed.slots.every((slot) => (asset.facets[slot.facet] || []).includes(slot.value)))
        .map((asset) => asset.index))
      : new Set(candidates);

    const regionStats = REGION_DEFS.map((def) => {
      const all = candidates.filter((index) => assets[index].region === def.id);
      const tight = all.filter((index) => allSlotIds.has(index));
      return {
        def,
        id: def.id,
        name: def.name,
        all,
        tight,
        count: parsed.slots.length > 1 && tight.length ? tight.length : all.length,
        anyCount: all.length
      };
    });

    let winnerStat = null;
    const forcedWinner = sample && sample.winnerRegion;
    if (forcedWinner) winnerStat = regionStats.find((stat) => stat.id === forcedWinner) || null;
    if (!winnerStat || (!winnerStat.all.length && !winnerStat.tight.length)) {
      winnerStat = regionStats.slice().sort((a, b) =>
        b.count - a.count || b.anyCount - a.anyCount || a.def.seed.x - b.def.seed.x)[0];
    }

    let winnerIndices = parsed.slots.length > 1 && winnerStat.tight.length >= 2
      ? winnerStat.tight.slice()
      : winnerStat.all.slice();
    if (!winnerIndices.length) winnerIndices = Array.from(allSlotIds);
    if (!winnerIndices.length) winnerIndices = candidates.slice();

    // A small cluster must still fill a card: supplement with the closest matches.
    if (winnerIndices.length < 3) {
      const extras = candidates
        .filter((index) => !winnerIndices.includes(index))
        .sort((a, b) => slotMatchCount(assets[b], parsed.slots) - slotMatchCount(assets[a], parsed.slots) || a - b)
        .slice(0, 3 - winnerIndices.length);
      winnerIndices = winnerIndices.concat(extras);
    }

    const matchedIds = new Set(winnerIndices);
    const evidence = chooseEvidence(winnerIndices, parsed.slots, unknown, 6);
    const origins = uniqueOrigins(Array.from(matchedIds));

    let computedState;
    if (parsed.slots.length > 1 && allSlotIds.size < 2 && winnerIndices.length < 2) {
      computedState = "thin conjunction";
    } else if (matchedIds.size >= 5 && origins.length >= 3) {
      computedState = "strong";
    } else if (matchedIds.size >= 3 && origins.length >= 2) {
      computedState = "emerging";
    } else {
      computedState = "thin";
    }
    const resultState = sample ? sample.state : computedState;

    const facetCounts = new Map();
    evidence.forEach((index) => {
      const seen = new Set();
      facetList(assets[index]).forEach(({ facet, value }) => {
        const key = facet + ":" + value;
        if (seen.has(key)) return;
        seen.add(key);
        facetCounts.set(key, (facetCounts.get(key) || 0) + 1);
      });
    });
    const chipCandidates = Array.from(facetCounts.entries()).map(([key, count]) => {
      const [facet, value] = key.split(":");
      return { facet, value, count, df: similarity.valueDf.get(key) || 1 };
    });
    const threshold = evidence.length >= 4 ? Math.max(2, Math.ceil(evidence.length * 0.32)) : 1;
    const facetChips = chipCandidates
      .filter((chip) => chip.count >= threshold)
      .sort((a, b) => a.df - b.df || b.count - a.count)
      .slice(0, 6);
    parsed.slots.forEach((slot) => {
      if (facetChips.length >= 6) return;
      if (facetChips.some((chip) => chip.facet === slot.facet && chip.value === slot.value)) return;
      const count = evidence.filter((index) => (assets[index].facets[slot.facet] || []).includes(slot.value)).length;
      if (count) facetChips.unshift({ facet: slot.facet, value: slot.value, count, df: similarity.valueDf.get(slot.facet + ":" + slot.value) || 1 });
    });

    const winnerRegion = state.regions.find((region) => region.id === winnerStat.id) || state.regions[0];
    let runnerId = sample && sample.preferredRunner;
    if (!runnerId || runnerId === winnerStat.id) runnerId = regionAffinity(winnerStat.id);
    if (runnerId === winnerStat.id) {
      runnerId = REGION_DEFS.find((def) => def.id !== winnerStat.id).id;
    }
    const runnerDef = REGION_DEFS.find((def) => def.id === runnerId) || REGION_DEFS[0];
    const runnerRegion = state.regions.find((region) => region.id === runnerDef.id) || state.regions[0];
    const runnerCandidateCount = candidates.filter((index) => assets[index].region === runnerDef.id).length;
    const anchorText = parsed.slots.length
      ? parsed.slots.map((slot) => facetLabel(slot.facet, slot.value).toLowerCase()).join(" + ")
      : (unknown.length ? unknown.join(" ") : "the query");

    let runnerReason;
    if (sample && sample.preferredRunner === runnerId) {
      runnerReason = sample.runnerReason;
    } else {
      runnerReason = genericRunnerReason(runnerStat, runnerRegion, anchorText, runnerCandidateCount);
    }

    const result = {
      query,
      normalised,
      slots: parsed.slots,
      unknown,
      state: resultState,
      stateLabel: resultState === "thin conjunction" ? "Thin conjunction" : resultState.charAt(0).toUpperCase() + resultState.slice(1),
      matchedIds,
      evidence,
      candidateIndices: candidates,
      origins,
      originCount: origins.length,
      clusterSize: matchedIds.size,
      winnerRegion: winnerStat.id,
      winnerRegionName: winnerStat.name,
      winnerRegionObject: winnerRegion,
      facetChips: facetChips.slice(0, 6),
      runnerUp: {
        id: runnerDef.id,
        name: runnerRegion.name,
        count: runnerRegion.members.length,
        candidateCount: runnerCandidateCount,
        reason: runnerReason
      },
      anchorLabels: parsed.slots.map((slot) => ({
        facet: slot.facet,
        value: slot.value,
        label: facetLabel(slot.facet, slot.value)
      }))
    };

    result.confidence = sample
      ? sampleConfidence(sample, result)
      : (computedState === "thin conjunction"
        ? "Thin conjunction — the anchors are present separately, but no single reference shows both."
        : genericConfidence(result));

    return result;
  }

  /* ==========================================================================
     10. Panel rendering
     ========================================================================== */

  function panelKicker(left, right) {
    return '<p class="panel-kicker"><span>' + escapeHTML(left) + '</span><span class="kicker-rule"></span><span>' +
      escapeHTML(right || "") + "</span></p>";
  }

  function stateContext(result) {
    if (result.state === "strong") return "winning cluster";
    if (result.state === "emerging") return "winning cluster";
    if (result.state === "thin") return "closest match";
    if (result.state === "thin conjunction") return "two anchors, no bridge";
    return "no candidate";
  }

  function evidenceHTML(indices, labelPrefix) {
    return '<div class="evidence-grid">' + indices.map((index) => {
      const asset = assets[index];
      return '<button class="evidence-item" type="button" data-node="' + asset.index + '" aria-label="Inspect ' +
        escapeHTML(asset.label) + '">' +
        '<span class="evidence-thumb"><img src="' + asset.thumbnail.url + '" alt="" width="240" height="300"></span>' +
        '<span class="evidence-caption">' + escapeHTML(asset.label) + "</span></button>";
    }).join("") + "</div>";
  }

  function chipHTML(chip, clickable) {
    const facet = FACETS[chip.facet];
    const label = facetLabel(chip.facet, chip.value);
    const title = facet.label + " · " + label + " · " + chip.count + " references";
    if (clickable) {
      return '<button type="button" class="facet-chip" data-query="' + escapeHTML(label) + '" title="' +
        escapeHTML(title) + '"><span class="chip-facet">' + escapeHTML(facet.label.toLowerCase()) +
        "</span>" + escapeHTML(label) + "</button>";
    }
    return '<span class="facet-chip is-static" title="' + escapeHTML(title) + '"><span class="chip-facet">' +
      escapeHTML(facet.label.toLowerCase()) + "</span>" + escapeHTML(label) +
      (chip.count ? " · " + chip.count : "") + "</span>";
  }

  function referenceCount(count) {
    return count + (count === 1 ? " reference" : " references");
  }

  function originsHTML(result) {
    const open = state.originsOpen;
    const sourceCount = result.origins.length;
    const sourceText = sourceCount + " independent " + (sourceCount === 1 ? "source" : "sources");
    return '<div class="origin-line" title="A source is one host and collection path. A reference may draw on more than one source.">' +
      "<span><strong>" + referenceCount(result.clusterSize) + "</strong> · " + sourceText + "</span>" +
      '<button type="button" class="origin-button" data-action="toggle-origins" aria-expanded="' + open + '">' +
      (open ? "Hide sources" : "Sources") + "</button></div>" +
      '<ul class="origin-list" ' + (open ? "" : "hidden") + ">" + result.origins.map((source) =>
        "<li><span>" + escapeHTML(source.name) + "</span><span>" + escapeHTML(source.host) + " / " +
        escapeHTML(source.collection) + "</span></li>"
      ).join("") + "</ul>";
  }

  function renderLibrary() {
    const originCount = uniqueOrigins(assets.map((asset) => asset.index)).length;
    const kindCounts = assets.reduce((acc, asset) => {
      acc[asset.kind] = (acc[asset.kind] || 0) + 1;
      return acc;
    }, {});
    const regions = state.regions.slice().sort((a, b) => a.name.localeCompare(b.name));

    panelContent.innerHTML =
      '<div class="panel-main">' +
      panelKicker("Field notes", assets.length + " references") +
      '<h2 class="panel-title">A field of<br>references.</h2>' +
      '<p class="panel-lede">Every point is a synthetic reference. Near means it shares likeness or rare traits.</p>' +
      '<p class="library-note">Ask a short question above. One cluster tightens, the rest of the field steps back, and this column gives you the evidence and the runner-up. Clear the query to restore the exact home arrangement.</p>' +
      '<div class="library-stats">' +
      '<div class="stat"><span class="stat-value">' + assets.length + '</span><span class="stat-label">references</span></div>' +
      '<div class="stat"><span class="stat-value">' + originCount + '</span><span class="stat-label" title="A source is one host and collection path. A reference may draw on more than one source.">sources</span></div>' +
      '<div class="stat"><span class="stat-value">' + Object.keys(kindCounts).length + '</span><span class="stat-label">formats of capture</span></div>' +
      '<div class="stat"><span class="stat-value">' + state.regions.length + '</span><span class="stat-label">regions</span></div>' +
      '</div>' +
      '<div class="panel-section"><div class="section-head"><span>Regions</span><span class="section-meta">select to open</span></div>' +
      '<ul class="region-list">' + regions.map((region) =>
        '<li><button type="button" class="region-row" data-focus-region="' + region.id + '">' +
        '<span class="region-name">' + escapeHTML(region.name) + '</span>' +
        '<span class="region-count">' + region.members.length + "</span></button></li>"
      ).join("") + "</ul></div>" +
      '<p class="panel-footnote">Synthetic map prototype · deterministic from seed 0x' + DATA.SEED.toString(16).toUpperCase() +
      " · no real assets, sources or measurements.</p>" +
      "</div>";
    state.panelMode = "library";
    updateMapSummary();
  }

  function renderResult(result) {
    const queryText = result.query;
    const evidenceLabel = result.state === "nothing" ? "Nearest references — not a match" : "Evidence";
    const shownCount = result.evidence.length;
    const capped = result.state !== "nothing" && shownCount < result.clusterSize;
    const evidenceMeta = result.state === "nothing"
      ? "inspect, but do not trust"
      : capped
        ? shownCount + " of " + referenceCount(result.clusterSize)
        : referenceCount(result.clusterSize);
    const kickerMeta = result.state === "nothing"
      ? shownCount + " shown"
      : capped
        ? shownCount + " of " + result.clusterSize + " shown"
        : result.clusterSize + " shown";
    const chipsSection = result.state === "nothing"
      ? '<div class="panel-section"><div class="section-head"><span>Nearest facet values</span><span class="section-meta">the vocabulary is close</span></div>' +
        '<div class="facet-chips">' + result.nearestValues.map((value) => chipHTML(value, false)).join("") + "</div>" +
        '<div class="origin-line"><span><strong>No candidate</strong> · 0 independent sources</span><span>Nothing matches the full query</span></div>' +
        "</div>"
      : '<div class="panel-section"><div class="section-head"><span>Facets in the cluster</span><span class="section-meta">click to ask again</span></div>' +
        '<div class="facet-chips">' + result.facetChips.map((chip) => chipHTML(chip, true)).join("") + "</div>" +
        originsHTML(result) +
        "</div>";

    let captureHTML = "";
    if (result.state === "nothing") {
      captureHTML = '<div class="panel-section"><button type="button" class="capture-button" data-action="capture">Capture the missing reference</button>' +
        (state.captureNote ? '<p class="capture-note">Capture would open the ingest sheet. In the real app, the new reference would join this map and the query would have somewhere to land.</p>' : "") +
        "</div>";
    }

    panelContent.innerHTML =
      '<div class="panel-main">' +
      panelKicker("Result", kickerMeta) +
      '<h2 class="panel-title is-query">' + escapeHTML(queryText) + "</h2>" +
      '<div class="state-row"><span class="state-badge" data-state="' + result.state.replace(/\s+/g, "-") + '">' +
      escapeHTML(result.stateLabel) + '</span><span class="state-context">' + escapeHTML(stateContext(result)) + "</span></div>" +
      '<p class="confidence">' + escapeHTML(result.confidence) + "</p>" +
      (result.state === "nothing" ? chipsSection : "") +
      '<div class="panel-section"><div class="section-head"><span>' + escapeHTML(evidenceLabel) +
      '</span><span class="section-meta">' + escapeHTML(evidenceMeta) + "</span></div>" +
      evidenceHTML(result.evidence, result.state === "nothing" ? "nearest" : "evidence") + "</div>" +
      (result.state === "nothing" ? captureHTML : "") +
      (result.state === "nothing" ? "" : chipsSection) +
      "</div>" +
      '<div class="result-footer">' +
      '<div class="runner-label"><span>Runner-up</span><span class="runner-count">' + result.runnerUp.count + " references</span></div>" +
      '<button type="button" class="runner-title" data-show-region="' + result.runnerUp.id + '">' + escapeHTML(result.runnerUp.name) + "</button>" +
      '<p class="runner-reason">' + escapeHTML(result.runnerUp.reason) + "</p>" +
      "</div>";

    state.panelMode = "result";
    updateMapSummary();
  }

  function renderAsset(asset) {
    const neighbourCount = state.activeSet ? state.activeSet.size - 1 : 0;
    const rows = FACET_ORDER.map((facet) => {
      const values = asset.facets[facet] || [];
      if (!values.length) return "";
      return '<div class="facet-row"><dt>' + escapeHTML(FACETS[facet].label) + "</dt><dd>" +
        values.map((value) => '<span class="facet-value">' + escapeHTML(facetLabel(facet, value)) + "</span>").join("") +
        "</dd></div>";
    }).join("");

    panelContent.innerHTML =
      '<div class="panel-main">' +
      '<button type="button" class="back-link" data-action="back">← Back to ' + (state.result ? "result" : state.selectedRegionId ? "region" : "field") + "</button>" +
      '<img class="inspector-preview" src="' + asset.thumbnail.url + '" alt="Procedurally generated preview for ' + escapeHTML(asset.label) + '" width="240" height="300">' +
      panelKicker(kindLabel(asset.kind), asset.id) +
      '<h2 class="panel-title is-small">' + escapeHTML(asset.label) + "</h2>" +
      '<p class="asset-kind">' + escapeHTML(asset.regionName) + "</p>" +
      '<p class="asset-summary">' + escapeHTML(asset.summary) + "</p>" +
      '<div class="panel-section"><div class="section-head"><span>Facets</span><span class="section-meta">v2 vocabulary</span></div>' +
      '<dl class="facet-table">' + rows + "</dl></div>" +
      '<div class="panel-section"><div class="section-head"><span>Sources</span><span class="section-meta">' + asset.sources.length + " synthetic sources</span></div>" +
      '<ul class="source-list">' + asset.sources.map((source) =>
        "<li><span>" + escapeHTML(source.name) + '</span><span class="source-meta">' + escapeHTML(source.host) +
        " / " + escapeHTML(source.collection) + "</span></li>"
      ).join("") + "</ul></div>" +
      '<p class="neighbour-note"><strong>' + neighbourCount + " references</strong> sit within two hops and stay lit on the map. Click empty space to return.</p>" +
      '<p class="panel-footnote">Synthetic reference · generated thumbnail · not a real asset or source.</p>' +
      "</div>";
    state.panelMode = "asset";
    updateMapSummary();
  }

  function renderEdge(edge) {
    const source = assets[edge.source];
    const target = assets[edge.target];
    panelContent.innerHTML =
      '<div class="panel-main">' +
      '<button type="button" class="back-link" data-action="back">← Back to ' + (state.result ? "result" : "field") + "</button>" +
      panelKicker("Edge", edge.kind === "likeness" ? "likeness" : "shared traits only") +
      '<h2 class="panel-title is-small">A closeness<br>with receipts.</h2>' +
      '<div class="edge-value"><strong>' + edge.a.toFixed(2) + '</strong><span>attraction a</span></div>' +
      '<p class="edge-formula">a = 0.65 × likeness ' + edge.likeness.toFixed(2) + " + 0.35 × traits " + edge.traits.toFixed(2) + "</p>" +
      '<div class="endpoint-pair">' +
      '<button type="button" class="endpoint" data-node="' + source.index + '"><span class="endpoint-kind">' + kindLabel(source.kind) + '</span><span class="endpoint-name">' + escapeHTML(source.label) + "</span></button>" +
      '<button type="button" class="endpoint" data-node="' + target.index + '"><span class="endpoint-kind">' + kindLabel(target.kind) + '</span><span class="endpoint-name">' + escapeHTML(target.label) + "</span></button>" +
      "</div>" +
      '<div class="panel-section"><div class="section-head"><span>Shared traits</span><span class="section-meta">rarer values pull harder</span></div>' +
      (edge.shared.length
        ? '<ul class="trait-list">' + edge.shared.map((trait) =>
          '<li><span><span class="trait-facet">' + escapeHTML(FACETS[trait.facet].label.toLowerCase()) + "</span>" +
          escapeHTML(facetLabel(trait.facet, trait.value)) + '</span><span class="trait-count"><strong>' +
          trait.df + "</strong>/120 refs</span></li>"
        ).join("") + "</ul>"
        : '<p class="runner-reason">No shared facet values. This edge is held by likeness alone.</p>') +
      "</div>" +
      '<p class="panel-footnote">Synthetic edge · threshold a ≥ 0.55 · not a measured relationship.</p>' +
      "</div>";
    state.panelMode = "edge";
    updateMapSummary();
  }

  function renderRegion(region) {
    const top = topValues(region.members, 6);
    const origins = uniqueOrigins(region.members);
    const examples = chooseEvidence(region.members, [], [], 3);
    panelContent.innerHTML =
      '<div class="panel-main">' +
      '<button type="button" class="back-link" data-action="back">← Back to field</button>' +
      panelKicker("Region", region.members.length + " references") +
      '<h2 class="panel-title">' + escapeHTML(region.name) + "</h2>" +
      '<p class="panel-lede">' + escapeHTML(region.blurb) + "</p>" +
      '<p class="library-note">The region is open: its references have stepped apart so the thumbnails can be read. A hairline hull marks the selected edge of the cluster.</p>' +
      '<div class="panel-section"><div class="section-head"><span>Recurring facets</span><span class="section-meta">shared in this region</span></div>' +
      '<div class="facet-chips">' + top.map((value) => chipHTML(value, true)).join("") + "</div>" +
      '<div class="origin-line"><span><strong>' + origins.length + "</strong> independent sources</span><span>" +
      region.members.length + " references</span></div></div>" +
      '<div class="panel-section"><div class="section-head"><span>Look inside</span><span class="section-meta">three references</span></div>' +
      evidenceHTML(examples, "example") + "</div>" +
      '<p class="panel-footnote">Synthetic region · vector-space membership, placed by geometry.</p>' +
      "</div>";
    state.panelMode = "region";
    updateMapSummary();
  }

  function renderPanel(preserveScroll) {
    const scroll = preserveScroll ? panel.scrollTop : 0;
    if (state.selectedEdgeId) {
      const edge = edges.find((item) => item.id === state.selectedEdgeId);
      if (edge) renderEdge(edge);
    } else if (state.selectedNodeId !== null) {
      renderAsset(assets[state.selectedNodeId]);
    } else if (state.result) {
      renderResult(state.result);
    } else if (state.selectedRegionId) {
      const region = state.regions.find((item) => item.id === state.selectedRegionId);
      if (region) renderRegion(region);
      else renderLibrary();
    } else {
      renderLibrary();
    }
    panel.scrollTop = scroll;
  }

  function updateMapSummary() {
    let text = "";
    if (state.selectedNodeId !== null) {
      const asset = assets[state.selectedNodeId];
      const neighbours = state.activeSet ? state.activeSet.size - 1 : 0;
      text = "Selected synthetic " + kindLabel(asset.kind).toLowerCase() + ", " + asset.label + ", in " +
        asset.regionName + ". " + neighbours + " references are within two hops. Facets: " +
        facetList(asset).map(({ facet, value }) => FACETS[facet].label + " " + facetLabel(facet, value)).join(", ") +
        ". " + asset.summary;
    } else if (state.selectedEdgeId) {
      const edge = edges.find((item) => item.id === state.selectedEdgeId);
      if (edge) {
        text = "Selected edge between " + assets[edge.source].label + " and " + assets[edge.target].label +
          ". Attraction " + edge.a.toFixed(2) + ", likeness " + edge.likeness.toFixed(2) +
          ", shared traits " + edge.traits.toFixed(2) + ". Shared traits: " +
          (edge.shared.length ? edge.shared.map((trait) => facetLabel(trait.facet, trait.value)).join(", ") : "none") + ".";
      }
    } else if (state.result) {
      text = "Query " + state.result.query + ". " + state.result.stateLabel + ". " +
        state.result.confidence + " Winner: " + state.result.winnerRegionName + ". Runner-up: " +
        state.result.runnerUp.name + ". " + state.result.runnerUp.reason;
    } else if (state.selectedRegionId) {
      const region = state.regions.find((item) => item.id === state.selectedRegionId);
      if (region) {
        text = "Region " + region.name + ", " + region.members.length + " synthetic references. " + region.blurb;
      }
    } else {
      text = "Library view. " + assets.length + " synthetic references in " + state.regions.length +
        " regions. " + state.visibleEdges.length + " edges visible. Use the query field to bend the field.";
    }
    mapSummary.textContent = text;
  }

  function announce(text) {
    live.textContent = "";
    window.setTimeout(() => { live.textContent = text; }, 30);
  }

  /* ==========================================================================
     11. Query layout and state transitions
     ========================================================================== */

  function computeQueryTargets(result) {
    if (!result || result.state === "nothing") {
      return state.home.map((point) => ({ x: point.x, y: point.y }));
    }
    const matched = Array.from(result.matchedIds);
    if (!matched.length) return state.home.map((point) => ({ x: point.x, y: point.y }));
    const matchedSet = new Set(matched);

    let cx = 0, cy = 0;
    matched.forEach((index) => { cx += state.home[index].x; cy += state.home[index].y; });
    cx /= matched.length;
    cy /= matched.length;

    const positions = state.home.map((point) => ({ x: point.x, y: point.y }));
    const velocities = assets.map(() => ({ x: 0, y: 0 }));
    const push = new Map();

    assets.forEach((asset, index) => {
      if (matchedSet.has(index)) {
        push.set(index, {
          x: (cx - positions[index].x) * 0.006,
          y: (cy - positions[index].y) * 0.006
        });
      } else {
        let dx = positions[index].x - cx;
        let dy = positions[index].y - cy;
        let d = Math.hypot(dx, dy);
        if (d < 1) {
          const angle = (asset.seed % 628) / 100;
          dx = Math.cos(angle);
          dy = Math.sin(angle);
          d = 1;
        }
        const magnitude = Math.min(1.1, 0.48 + d * 0.00055);
        push.set(index, { x: (dx / d) * magnitude, y: (dy / d) * magnitude });
      }
    });

    const matchedSprings = springs.filter((spring) =>
      matchedSet.has(spring.source) && matchedSet.has(spring.target));

    const options = {
      centering: 0,
      springScale: 0.045,
      charge: 2600,
      decay: 0.44,
      maxStep: 10,
      collisionPad: 1.04,
      collisionScale: 0.2,
      springs: matchedSprings,
      push
    };

    for (let tick = 0; tick < CFG.queryTicks; tick++) {
      forceStep(positions, velocities, options);
    }

    // Unmatched nodes drift, but never more than 120 world units from home.
    assets.forEach((asset, index) => {
      if (matchedSet.has(index)) return;
      const dx = positions[index].x - state.home[index].x;
      const dy = positions[index].y - state.home[index].y;
      const d = Math.hypot(dx, dy);
      if (d > 120) {
        positions[index].x = state.home[index].x + (dx / d) * 120;
        positions[index].y = state.home[index].y + (dy / d) * 120;
      }
    });

    return positions;
  }

  function updateQueryButtons(normalised) {
    queryButtons.forEach((button) => {
      button.setAttribute("aria-pressed", normaliseText(button.dataset.query) === normalised ? "true" : "false");
    });
  }

  let queryTimer = 0;

  function runQuery(raw) {
    const text = String(raw || "").trim();
    if (!text) { clearQuery(); return; }
    window.clearTimeout(queryTimer);

    const result = buildResult(text);
    state.query = text;
    state.result = result;
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    state.selectedRegionId = null;
    state.activeSet = null;
    state.regionTargets = null;
    state.originsOpen = false;
    state.captureNote = false;
    queryInput.value = text;
    updateQueryButtons(result.normalised);

    const targets = computeQueryTargets(result);
    state.queryTargets = targets;
    if (result.state === "nothing") {
      tweenLayout(state.home, { duration: 620 });
    } else {
      tweenLayout(targets, {
        duration: 700,
        stagger: true,
        origin: result.winnerRegionObject ? result.winnerRegionObject.centroid : { x: 0, y: 0 }
      });
    }

    renderPanel();
    updateVisibleEdges();
    dirty = true;
    schedule();
    const message = result.stateLabel + ". " + result.confidence + " Winner: " +
      result.winnerRegionName + ".";
    announce(message);
  }

  function clearQuery() {
    const hadSomething = !!state.query || !!state.result || state.selectedNodeId !== null ||
      state.selectedEdgeId !== null || !!state.selectedRegionId;
    window.clearTimeout(queryTimer);
    state.query = "";
    state.result = null;
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    state.selectedRegionId = null;
    state.activeSet = null;
    state.regionTargets = null;
    state.originsOpen = false;
    state.captureNote = false;
    state.queryTargets = null;
    queryInput.value = "";
    updateQueryButtons("");
    if (hadSomething) {
      tweenLayout(state.home, { duration: 700 });
      renderPanel();
      updateVisibleEdges();
      dirty = true;
      schedule();
      announce("Query cleared. The field has returned to its exact home arrangement.");
    }
  }

  function selectNode(index) {
    if (!assets[index]) return;
    state.selectedNodeId = index;
    state.selectedEdgeId = null;
    state.activeSet = twoHop(index);
    if (state.selectedRegionId) {
      const region = state.regions.find((item) => item.id === state.selectedRegionId);
      if (!region || !region.members.includes(index)) {
        state.selectedRegionId = null;
        state.regionTargets = null;
        tweenLayout(state.home, { duration: 620 });
      }
    }
    renderPanel();
    updateVisibleEdges();
    dirty = true;
    schedule();
    const asset = assets[index];
    announce("Selected " + kindLabel(asset.kind).toLowerCase() + " " + asset.label + ". " +
      (state.activeSet.size - 1) + " references within two hops are highlighted.");
  }

  function selectEdge(edge) {
    state.selectedEdgeId = edge.id;
    state.selectedNodeId = null;
    state.activeSet = null;
    renderPanel();
    updateVisibleEdges();
    dirty = true;
    schedule();
    announce("Selected edge between " + assets[edge.source].label + " and " + assets[edge.target].label +
      ". Likeness " + edge.likeness.toFixed(2) + ", shared traits " + edge.traits.toFixed(2) + ".");
  }

  function clearInspector() {
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    state.activeSet = null;
    renderPanel();
    updateVisibleEdges();
    dirty = true;
    schedule();
    if (state.result) {
      announce("Returned to the result card for " + state.result.query + ".");
    } else if (state.selectedRegionId) {
      const region = state.regions.find((item) => item.id === state.selectedRegionId);
      announce("Returned to region " + (region ? region.name : "") + ".");
    } else {
      announce("Library view.");
    }
  }

  function fitRegionCamera(regionId, animate) {
    const region = state.regions.find((item) => item.id === regionId);
    if (!region) return;
    const target = cameraForBounds(region.bounds, 76, 1.05);
    animateCamera(target, animate ? 650 : 0);
  }

  function selectRegion(regionId) {
    if (state.result) {
      clearInspector();
      return;
    }
    const region = state.regions.find((item) => item.id === regionId);
    if (!region) return;
    state.selectedRegionId = regionId;
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    state.activeSet = null;
    state.originsOpen = false;
    state.regionTargets = regionSpreadLayout(state.home, regionId);
    tweenLayout(state.regionTargets, { duration: 680 });
    fitRegionCamera(regionId, true);
    renderPanel();
    updateVisibleEdges();
    dirty = true;
    schedule();
    announce("Region " + region.name + ", " + region.members.length +
      " references. Selected, so the nodes have stepped apart.");
  }

  function deselectRegion() {
    state.selectedRegionId = null;
    state.regionTargets = null;
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    state.activeSet = null;
    tweenLayout(state.home, { duration: 680 });
    fitHome(true);
    renderPanel();
    updateVisibleEdges();
    dirty = true;
    schedule();
    announce("Region closed. The field is back at its home arrangement.");
  }

  function handleRegionClick(regionId) {
    if (state.result) {
      clearInspector();
      return;
    }
    if (state.selectedRegionId === regionId) {
      if (state.selectedNodeId !== null || state.selectedEdgeId) {
        clearInspector();
      } else {
        deselectRegion();
      }
      return;
    }
    selectRegion(regionId);
  }

  function handleEmptyClick() {
    if (state.selectedNodeId !== null || state.selectedEdgeId) {
      clearInspector();
      return;
    }
    if (state.selectedRegionId) {
      deselectRegion();
      return;
    }
    if (state.result) {
      renderPanel();
      announce("Result card for " + state.result.query + ".");
      return;
    }
    renderLibrary();
    dirty = true;
    schedule();
  }

  function handleBack() {
    if (state.selectedNodeId !== null || state.selectedEdgeId) {
      clearInspector();
      return;
    }
    if (state.selectedRegionId) {
      deselectRegion();
      return;
    }
    if (state.result) {
      clearQuery();
    }
  }

  function navigateNode(direction) {
    const origin = state.selectedNodeId !== null
      ? screenPosition(state.selectedNodeId)
      : { x: viewWidth / 2, y: viewHeight / 2 };
    let best = null;
    let bestScore = Infinity;
    assets.forEach((asset, index) => {
      if (index === state.selectedNodeId) return;
      const point = screenPosition(index);
      const dx = point.x - origin.x;
      const dy = point.y - origin.y;
      const along = dx * direction.x + dy * direction.y;
      if (along <= 4) return;
      const across = Math.abs(dx * direction.y - dy * direction.x);
      if (across > along * 1.4) return;
      const score = across * 1.2 + along * 0.22;
      if (score < bestScore) {
        bestScore = score;
        best = index;
      }
    });
    if (best !== null) selectNode(best);
  }

  /* ==========================================================================
     12. Interaction
     ========================================================================== */

  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function handleCanvasClick(screenX, screenY) {
    const hit = hitTest(screenX, screenY);
    if (!hit) {
      handleEmptyClick();
      return;
    }
    if (hit.type === "node") selectNode(hit.index);
    else if (hit.type === "edge") selectEdge(hit.edge);
    else if (hit.type === "region-label" || hit.type === "region") handleRegionClick(hit.region.id);
  }

  function bindUI() {
    panelContent.addEventListener("click", (event) => {
      const nodeButton = event.target.closest("[data-node]");
      if (nodeButton) {
        selectNode(parseInt(nodeButton.dataset.node, 10));
        return;
      }
      const regionButton = event.target.closest("[data-focus-region]");
      if (regionButton) {
        selectRegion(regionButton.dataset.focusRegion);
        return;
      }
      const showRegion = event.target.closest("[data-show-region]");
      if (showRegion) {
        fitRegionCamera(showRegion.dataset.showRegion, true);
        const region = state.regions.find((item) => item.id === showRegion.dataset.showRegion);
        announce("Moved the map to the runner-up region" + (region ? ", " + region.name : "") + ".");
        return;
      }
      const queryButton = event.target.closest("[data-query]");
      if (queryButton) {
        runQuery(queryButton.dataset.query);
        return;
      }
      const actionButton = event.target.closest("[data-action]");
      if (!actionButton) return;
      const action = actionButton.dataset.action;
      if (action === "back") handleBack();
      if (action === "toggle-origins") {
        state.originsOpen = !state.originsOpen;
        renderPanel(true);
      }
      if (action === "capture") {
        state.captureNote = !state.captureNote;
        renderPanel(true);
        announce(state.captureNote
          ? "Capture is out of scope for this prototype. It would open the ingest sheet in the real app."
          : "");
      }
    });

    queryForm.addEventListener("submit", (event) => {
      event.preventDefault();
      window.clearTimeout(queryTimer);
      runQuery(queryInput.value);
    });

    queryInput.addEventListener("input", () => {
      window.clearTimeout(queryTimer);
      const value = queryInput.value;
      if (!value.trim()) {
        if (state.result) clearQuery();
        return;
      }
      queryTimer = window.setTimeout(() => {
        if (normaliseText(value) !== (state.result ? state.result.normalised : "")) runQuery(value);
      }, 240);
    });

    queryButtons.forEach((button) => {
      button.addEventListener("click", () => {
        queryInput.focus();
        runQuery(button.dataset.query);
      });
    });

    document.getElementById("reset-view").addEventListener("click", () => {
      fitHome(true);
      announce("View reset to the full field.");
    });

    canvas.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture(event.pointerId);
      state.dragStart = {
        x: event.clientX,
        y: event.clientY,
        camera: { ...state.camera }
      };
      state.dragMoved = false;
      state.dragging = false;
      state.cameraTween = null;
    });

    canvas.addEventListener("pointermove", (event) => {
      const point = canvasPoint(event);
      state.pointer = { x: point.x, y: point.y, inside: true };
      if (state.dragStart) {
        const dx = event.clientX - state.dragStart.x;
        const dy = event.clientY - state.dragStart.y;
        if (!state.dragMoved && Math.hypot(dx, dy) > 4) {
          state.dragging = true;
          state.dragMoved = true;
          canvas.classList.add("is-dragging");
          hideTooltip();
        }
        if (state.dragging) {
          const scale = state.dragStart.camera.scale;
          applyCamera({
            x: state.dragStart.camera.x - dx / scale,
            y: state.dragStart.camera.y - dy / scale,
            scale
          });
          schedule();
        }
        return;
      }
      updateHover(point.x, point.y, event.clientX, event.clientY);
      schedule();
    });

    function endDrag(event) {
      if (!state.dragStart) return;
      const point = canvasPoint(event);
      const wasDragging = state.dragging;
      state.dragStart = null;
      state.dragging = false;
      canvas.classList.remove("is-dragging");
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      if (!wasDragging) handleCanvasClick(point.x, point.y);
      else updateHover(point.x, point.y, event.clientX, event.clientY);
      schedule();
    }

    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", (event) => {
      state.dragStart = null;
      state.dragging = false;
      canvas.classList.remove("is-dragging");
      if (event.pointerId && canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    });

    canvas.addEventListener("pointerleave", () => {
      if (!state.dragging) {
        state.hover = null;
        hideTooltip();
        canvas.classList.remove("is-over-node", "is-over-edge", "is-over-region");
        dirty = true;
        schedule();
      }
    });

    canvas.addEventListener("wheel", (event) => {
      event.preventDefault();
      const point = canvasPoint(event);
      const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.045 : 0.0014));
      zoomAround(point.x, point.y, factor);
      hideTooltip();
      schedule();
    }, { passive: false });

    document.addEventListener("keydown", (event) => {
      const target = event.target;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        queryInput.focus();
        queryInput.select();
        return;
      }
      const arrow = {
        ArrowLeft: { x: -1, y: 0 },
        ArrowRight: { x: 1, y: 0 },
        ArrowUp: { x: 0, y: -1 },
        ArrowDown: { x: 0, y: 1 }
      }[event.key];
      if (arrow && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const active = document.activeElement;
        if (active === canvas || active === document.body || active === null) {
          event.preventDefault();
          navigateNode(arrow);
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        hideTooltip();
        clearQuery();
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      resize();
      if (!state.layoutTween) {
        updateVisibleEdges();
        dirty = true;
        schedule();
      }
    });
    resizeObserver.observe(stage);
  }

  /* ==========================================================================
     13. Init
     ========================================================================== */

  function init() {
    generateThumbnails();
    state.home = coldLayout();
    state.current = state.home.map((point) => ({ x: point.x, y: point.y }));
    state.bounds = worldBounds(state.home);
    state.regions = computeRegions(state.current);

    bindUI();
    resize();
    fitHome(false);
    updateVisibleEdges();
    renderPanel();
    dirty = true;
    schedule();

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        dirty = true;
        schedule();
      });
    }

    // A quiet console receipt for verification, not UI chrome.
    console.info(
      "[Fovica prototype] " + assets.length + " synthetic references · " +
      edges.length + " synthetic edges above a ≥ " + CFG.edgeThreshold +
      " · seed 0x" + DATA.SEED.toString(16)
    );
  }

  init();
})();

