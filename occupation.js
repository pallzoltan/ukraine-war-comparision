// Shared logic: classify DeepStateMap features and diff two snapshots.
// Works in the browser (uses global `turf`) and in Node (for testing).
(function (root) {
  const T = root.turf || (typeof require !== "undefined" ? require("@turf/turf") : null);

  const OCCUPIED_FILL = "#a52714";
  // Pre-2022 occupied areas, drawn with a different colour.
  const LEGACY_OCCUPIED = /ОРДЛО|CADR|Крим|Crimea|Тузла|Tuzla/i;
  // DeepStateMap also draws other "occupied" regions outside Ukraine; exclude them.
  const NOT_UKRAINE = /Придністров|Transnistria|Абхаз|Abkhaz|Цхінвал|Tskhinval|Ossetia|Пруссі|Prussia|Карелі|Karelia|Kuril|Курил|Japan|Японі|Чечн|Chechn|Ічкері|Ichkeria/i;
  const UNKNOWN_FILLS = new Set(["#bcaaa4", "#bdbdbd"]);

  function strip(coords) {
    // drop z values, round to ~1 m to reduce precision noise in boolean ops
    if (typeof coords[0] === "number") return [Math.round(coords[0] * 1e5) / 1e5, Math.round(coords[1] * 1e5) / 1e5];
    return coords.map(strip);
  }

  function polygonsOf(geom, out) {
    if (!geom) return out;
    if (geom.type === "Polygon") out.push(T.polygon(strip(geom.coordinates)));
    else if (geom.type === "MultiPolygon") geom.coordinates.forEach((c) => out.push(T.polygon(strip(c))));
    else if (geom.type === "GeometryCollection") geom.geometries.forEach((g) => polygonsOf(g, out));
    return out;
  }

  function classify(feature) {
    const p = feature.properties || {};
    const name = p.name || "";
    const fill = (p.fill || "").toLowerCase();
    if (NOT_UKRAINE.test(name)) return null;
    if (fill === OCCUPIED_FILL || LEGACY_OCCUPIED.test(name)) return "occupied";
    if (UNKNOWN_FILLS.has(fill)) return "unknown";
    return null;
  }

  function safeUnion(polys) {
    polys = polys.filter((p) => {
      try { return T.area(p) > 0; } catch { return false; }
    });
    if (!polys.length) return null;
    try {
      return T.union(T.featureCollection(polys));
    } catch (e) {
      // fall back to incremental union, skipping any polygon that breaks it
      let acc = null;
      for (const p of polys) {
        try { acc = acc ? T.union(T.featureCollection([acc, p])) || acc : p; } catch { /* skip */ }
      }
      return acc;
    }
  }

  function extract(geojson) {
    const occ = [], unk = [];
    for (const f of geojson.features || []) {
      const c = classify(f);
      if (c === "occupied") polygonsOf(f.geometry, occ);
      else if (c === "unknown") polygonsOf(f.geometry, unk);
    }
    return { occupied: safeUnion(occ), unknown: safeUnion(unk) };
  }

  function diff(a, b) {
    if (!a) return b;
    if (!b) return null;
    try { return T.difference(T.featureCollection([a, b])); } catch { return null; }
  }

  // Remove slivers below minKm2 caused by redrawn-but-unchanged borders.
  function dropSlivers(f, minKm2) {
    if (!f) return null;
    const g = f.geometry;
    const parts = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    const kept = parts.filter((c) => T.area(T.polygon(c)) / 1e6 >= minKm2);
    if (!kept.length) return null;
    return T.multiPolygon(kept);
  }

  function km2(f) { return f ? T.area(f) / 1e6 : 0; }

  function compare(snapA, snapB, minKm2 = 1) {
    const gained = dropSlivers(diff(snapB.occupied, snapA.occupied), minKm2);
    const lost = dropSlivers(diff(snapA.occupied, snapB.occupied), minKm2);
    return {
      gained, lost,
      areaA: km2(snapA.occupied), areaB: km2(snapB.occupied),
      gainedKm2: km2(gained), lostKm2: km2(lost),
    };
  }

  const api = { classify, extract, compare, km2 };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Occupation = api;
})(typeof window !== "undefined" ? window : globalThis);
