// TheMealDB (https://www.themealdb.com): small free recipe database with photos.
// Loads its "Vegan" category, runs Green Plate's vegan check, and keeps the
// result in memory for 12 hours. If TheMealDB can't be reached, the last good
// copy (or nothing) is used — the app never waits on it for long.
"use strict";
const { looksAnimal } = require("./vegan");
const { categoriesFrom } = require("./wikitext");

const BASE = process.env.THEMEALDB_BASE || "https://www.themealdb.com";
// "1" is TheMealDB's public test key. Supporters get a personal key via Patreon.
const KEY = (process.env.THEMEALDB_API_KEY || "1").trim();
const TTL = 12 * 60 * 60 * 1000;

let cache = { at: 0, recipes: [] };
let loading = null;

const clean = (s, max = 400) => (typeof s === "string" ? s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const safeHttps = (u, hosts) => {
  try { const x = new URL(u); return x.protocol === "https:" && (!hosts || hosts.includes(x.hostname)) ? x.href : null; } catch { return null; }
};

async function get(pathname) {
  const res = await fetch(`${BASE}/api/json/v1/${encodeURIComponent(KEY)}/${pathname}`, { signal: AbortSignal.timeout(8000), headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("TheMealDB returned " + res.status);
  return res.json();
}

function normalize(m) {
  const ingredients = [];
  for (let i = 1; i <= 20; i++) {
    const name = clean(m["strIngredient" + i], 80), amount = clean(m["strMeasure" + i], 40);
    if (name) ingredients.push({ amount: "", name: amount ? `${amount} ${name}` : name, key: name.toLowerCase() });
  }
  const steps = String(m.strInstructions || "")
    .split(/\r?\n/)
    .map((l) => clean(l, 1500).replace(/^(step\s*\d+[:.)]?|\d+[.)])\s*/i, ""))
    .filter((l) => l && !/^step\s*\d+$/i.test(l));
  const title = clean(m.strMeal, 140);
  return {
    id: "mdb-" + String(m.idMeal).replace(/\D/g, ""),
    title,
    intro: "",
    image: safeHttps(m.strMealThumb, ["www.themealdb.com"]),
    minutes: null,
    servings: null,
    types: categoriesFrom([title]),
    tags: [clean(m.strArea, 40)].filter((t) => t && t !== "Unknown"),
    ingredients,
    steps,
    source: { name: "TheMealDB", url: `https://www.themealdb.com/meal/${String(m.idMeal).replace(/\D/g, "")}`, original: safeHttps(m.strSource) },
  };
}

async function load() {
  const list = await get("filter.php?c=Vegan");
  const ids = (Array.isArray(list.meals) ? list.meals : []).map((m) => String(m.idMeal)).filter((id) => /^\d{1,9}$/.test(id)).slice(0, 50);
  const recipes = [];
  for (const id of ids) {
    try {
      const d = await get("lookup.php?i=" + id);
      const m = Array.isArray(d.meals) ? d.meals[0] : null;
      if (!m) continue;
      const r = normalize(m);
      if (r.ingredients.length < 2 || !r.steps.length) continue;
      if (looksAnimal(r.title) || r.ingredients.some((g) => looksAnimal(g.name))) continue;
      recipes.push(r);
    } catch { /* skip this one */ }
  }
  return recipes;
}

/** Current TheMealDB vegan recipes (never throws). Refreshes in the background when stale. */
function recipes() {
  if (Date.now() - cache.at > TTL && !loading) {
    loading = load()
      .then((r) => { if (r.length) cache = { at: Date.now(), recipes: r }; else cache.at = Date.now() - TTL + 30 * 60 * 1000; })
      .catch((e) => { console.warn("TheMealDB unavailable:", e.message); cache.at = Date.now() - TTL + 30 * 60 * 1000; })
      .finally(() => { loading = null; });
  }
  return cache.recipes;
}
/** Wait (up to ms) for the first load, so the very first search can include these recipes. */
async function ready(ms = 4000) {
  recipes();
  if (loading) await Promise.race([loading, new Promise((r) => setTimeout(r, ms))]);
  return cache.recipes;
}

module.exports = { recipes, ready, normalize };
