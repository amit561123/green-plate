// Green Plate — vegan recipe finder
// Small Express server that:
//   • serves the app (public/)
//   • calls the Spoonacular recipe API with a secret key the browser never sees
//   • only ever returns recipes Spoonacular marks as vegan
//   • validates every input, rate-limits callers, and caches answers to save API quota
//   • also searches free sources first — 24 built-in recipes, the Wikibooks Cookbook
//     (CC BY-SA) and TheMealDB — so fewer searches use up Spoonacular's daily quota

"use strict";
const path = require("path");
const fs = require("fs");
const express = require("express");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const mealdb = require("./lib/mealdb");

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = (process.env.SPOONACULAR_API_KEY || "").trim();
const API_BASE = process.env.SPOONACULAR_BASE || "https://api.spoonacular.com";
const PAGE = 18;
const MAX_OFFSET = 900;
const IMAGE_HOSTS = new Set(["img.spoonacular.com", "spoonacular.com", "upload.wikimedia.org", "thumb.wikimedia.org", "www.themealdb.com"]);
const TYPES = new Set(["", "breakfast", "main course", "salad", "soup", "snack", "dessert"]);

const LOCAL = Object.freeze(JSON.parse(fs.readFileSync(path.join(__dirname, "data", "recipes.json"), "utf8")));

/* ---------- input cleaning ---------- */
const cleanText = (v, max) =>
  typeof v === "string"
    ? v.normalize("NFKC").replace(/[^\p{L}\p{N} '\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, max)
    : "";

function readSearch(q) {
  const ings = typeof q.ings === "string" ? q.ings.split(",") : [];
  const type = typeof q.type === "string" ? q.type.toLowerCase() : "";
  const offset = Number.parseInt(q.offset, 10);
  return {
    q: cleanText(q.q, 60),
    ings: [...new Set(ings.map((s) => cleanText(s, 40).toLowerCase()).filter(Boolean))].slice(0, 12),
    match: q.match === "any" ? "any" : "all",
    type: TYPES.has(type) ? type : "",
    offset: Number.isInteger(offset) && offset >= 0 && offset <= MAX_OFFSET ? offset : 0,
  };
}

/* ---------- output cleaning ---------- */
const safeImage = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && IMAGE_HOSTS.has(url.hostname) ? url.href : null;
  } catch { return null; }
};
const safeLink = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch { return null; }
};
const plain = (s, max = 600) => (typeof s === "string" ? s.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const num = (n) => (Number.isFinite(n) ? n : null);
const fmtAmount = (a) => {
  if (!Number.isFinite(a) || a <= 0) return "";
  const r = Math.round(a * 100) / 100;
  const fr = { 0.25: "1/4", 0.33: "1/3", 0.5: "1/2", 0.67: "2/3", 0.75: "3/4" };
  const whole = Math.floor(r), frac = Math.round((r - whole) * 100) / 100;
  if (fr[frac]) return (whole ? whole + " " : "") + fr[frac];
  return String(r);
};

/* ---------- second vegan check ----------
   Spoonacular's vegan flag is sometimes wrong (e.g. a cocktail made with honey whiskey).
   Any recipe whose title or ingredients name an animal product is hidden, unless the
   wording shows it's a plant version (oat milk, vegan butter, cream of tartar...). */
const { looksAnimal } = require("./lib/vegan");
const ingNames = (r) => [
  ...(Array.isArray(r.extendedIngredients) ? r.extendedIngredients : []),
  ...(Array.isArray(r.usedIngredients) ? r.usedIngredients : []),
  ...(Array.isArray(r.missedIngredients) ? r.missedIngredients : []),
  ...(Array.isArray(r.unusedIngredients) ? r.unusedIngredients : []),
].flatMap((g) => [g && g.name, g && g.original]).filter(Boolean);
const reallyVegan = (r, extra = []) => r && r.vegan === true && !looksAnimal(r.title) && ![...ingNames(r), ...extra].some(looksAnimal);

/* ---------- sharper photos: ask Spoonacular for its largest size ---------- */
const bigImage = (u) => { const safe = safeImage(u); return safe && safe.replace(/-\d+x\d+\.(jpe?g|png)$/i, "-636x393.$1"); };

/* ---------- tidy dish categories ---------- */
const CATEGORY = {
  breakfast: "Breakfast", brunch: "Breakfast", "morning meal": "Breakfast",
  "main course": "Main", "main dish": "Main", dinner: "Main", lunch: "Main",
  salad: "Salad", soup: "Soup", dessert: "Dessert",
  snack: "Snack", appetizer: "Snack", antipasti: "Snack", antipasto: "Snack", starter: "Snack", fingerfood: "Snack", "hor d'oeuvre": "Snack",
  "side dish": "Side", bread: "Bread", beverage: "Drink", drink: "Drink",
  sauce: "Sauce", condiment: "Sauce", dip: "Sauce", spread: "Sauce", marinade: "Sauce",
};
const TYPE_CATEGORY = { breakfast: "Breakfast", "main course": "Main", salad: "Salad", soup: "Soup", snack: "Snack", dessert: "Dessert" };
const categories = (dishTypes) => [...new Set((Array.isArray(dishTypes) ? dishTypes : []).map((t) => CATEGORY[String(t).toLowerCase()]).filter(Boolean))].slice(0, 3);

const summary = (r, used = [], missed = []) => ({
  id: String(r.id),
  title: plain(r.title, 140),
  image: bigImage(r.image),
  minutes: num(r.readyInMinutes),
  servings: num(r.servings),
  types: categories(r.dishTypes),
  used: used.map((x) => plain(x, 60)),
  missed: missed.map((x) => plain(x, 60)),
});

function detail(r) {
  const steps = [];
  for (const block of Array.isArray(r.analyzedInstructions) ? r.analyzedInstructions : [])
    for (const s of Array.isArray(block.steps) ? block.steps : []) if (s && s.step) steps.push(plain(s.step, 800));
  if (!steps.length && r.instructions) plain(r.instructions, 6000).split(/(?<=\.)\s+/).forEach((s) => s && steps.push(s));
  return {
    ...summary(r),
    vegan: true,
    // Show each line as the recipe author wrote it ("1 can (14 oz) coconut milk");
    // fall back to amount + name only if that's missing.
    ingredients: (Array.isArray(r.extendedIngredients) ? r.extendedIngredients : []).map((g) => {
      const line = plain(g.original, 160);
      if (line) return { amount: "", name: line, key: plain(g.nameClean || g.name, 60) };
      const us = g.measures && g.measures.us;
      return {
        amount: plain(us ? `${fmtAmount(us.amount)} ${us.unitShort || ""}` : fmtAmount(g.amount) + " " + (g.unit || ""), 30),
        name: plain(g.nameClean || g.name, 80),
        key: plain(g.nameClean || g.name, 60),
      };
    }),
    steps,
    source: { name: plain(r.sourceName || r.creditsText || "Spoonacular", 80), url: safeLink(r.sourceUrl) },
    spoonacularUrl: safeLink(r.spoonacularSourceUrl),
  };
}

/* ---------- small cache to save API points ---------- */
// Spoonacular's terms allow caching their data for at most 1 hour.
const CACHE_TTL = 60 * 60 * 1000;
const cache = new Map();
const cacheGet = (k) => {
  const hit = cache.get(k);
  if (!hit) return null;
  if (Date.now() > hit.exp) { cache.delete(k); return null; }
  return hit.val;
};
const cacheSet = (k, val) => {
  if (cache.size >= 500) cache.delete(cache.keys().next().value);
  cache.set(k, { val, exp: Date.now() + CACHE_TTL });
};

/* ---------- Spoonacular calls ---------- */
class UpstreamError extends Error { constructor(status) { super("upstream " + status); this.status = status; } }

async function spoon(pathname, params) {
  const url = new URL(pathname, API_BASE);
  for (const [k, v] of Object.entries(params)) if (v !== "" && v != null) url.searchParams.set(k, String(v));
  const key = url.href;
  const hit = cacheGet(key);
  if (hit) return hit;
  const res = await fetch(url, { headers: { "x-api-key": API_KEY, accept: "application/json" }, signal: AbortSignal.timeout(9000) });
  if (!res.ok) throw new UpstreamError(res.status);
  const data = await res.json();
  cacheSet(key, data);
  return data;
}

// Spoonacular search. liveOffset/count say which slice of Spoonacular's own results to return.
async function liveSearch(s, liveOffset, count) {
  if (s.ings.length && s.match === "any") {
    const found = await spoon("/recipes/findByIngredients", { ingredients: s.ings.join(","), number: 36, ranking: 1, ignorePantry: true });
    if (!Array.isArray(found) || !found.length) return { results: [], total: 0 };
    const info = await spoon("/recipes/informationBulk", { ids: found.map((f) => f.id).join(","), includeNutrition: false });
    const byId = new Map((Array.isArray(info) ? info : []).map((r) => [r.id, r]));
    const list = found
      .map((f) => ({ f, r: byId.get(f.id) }))
      .filter(({ r }) => reallyVegan(r) && (!s.type || categories(r.dishTypes).includes(TYPE_CATEGORY[s.type])))
      .map(({ f, r }) => summary(r, (f.usedIngredients || []).map((x) => x.name), (f.missedIngredients || []).map((x) => x.name)));
    return { results: list.slice(liveOffset, liveOffset + count), total: list.length };
  }
  if (s.ings.length) {
    // "Use all of these": Spoonacular also returns recipes that use only some of the
    // ingredients, so fetch one batch of 50 (sorted best match first, cached), keep
    // the recipes that use every ingredient, and page through that list here.
    const data = await spoon("/recipes/complexSearch", {
      diet: "vegan",
      includeIngredients: s.ings.join(","),
      type: s.type,
      sort: "max-used-ingredients",
      addRecipeInformation: true,
      fillIngredients: true,
      instructionsRequired: true,
      number: 50,
    });
    const list = (Array.isArray(data.results) ? data.results : [])
      .filter((r) => reallyVegan(r) && (Number(r.usedIngredientCount) || 0) >= s.ings.length)
      .map((r) => summary(r, (r.usedIngredients || []).map((x) => x.name), (r.missedIngredients || []).map((x) => x.name)));
    return { results: list.slice(liveOffset, liveOffset + count), total: list.length };
  }
  const data = await spoon("/recipes/complexSearch", {
    diet: "vegan",
    query: s.q,
    type: s.type,
    sort: s.q ? "" : "popularity",
    addRecipeInformation: true,
    fillIngredients: true, // lists every ingredient, so the second vegan check can read them
    instructionsRequired: true,
    number: count,
    offset: liveOffset,
  });
  const results = (Array.isArray(data.results) ? data.results : [])
    .filter((r) => reallyVegan(r))
    .map((r) => summary(r));
  const raw = Array.isArray(data.results) ? data.results.length : 0;
  const total = raw < count ? liveOffset + results.length : Number(data.totalResults) || results.length;
  return { results, total: Math.min(total, MAX_OFFSET + PAGE) };
}

/* ---------- free library: built-in + Wikibooks + TheMealDB ----------
   Searched first on every request. Costs no API points, so Spoonacular is only
   asked for more once the free matches run out. */
const WIKIBOOKS_FILE = path.join(__dirname, "data", "wikibooks.json");
let WIKIBOOKS = [];
function loadWikibooks() {
  try {
    const d = JSON.parse(fs.readFileSync(WIKIBOOKS_FILE, "utf8"));
    WIKIBOOKS = (Array.isArray(d.recipes) ? d.recipes : [])
      .filter((r) => r && /^wb-\d+$/.test(r.id) && !looksAnimal(r.title) && !(r.ingredients || []).some((g) => looksAnimal(g.name)))
      .map((r) => Object.freeze({ ...r, image: safeImage(r.image), sourceShort: "Wikibooks" }));
    console.log(`Loaded ${WIKIBOOKS.length} Wikibooks recipes`);
  } catch {
    WIKIBOOKS = [];
  }
}
loadWikibooks();
if (!WIKIBOOKS.length && process.env.NODE_ENV !== "test") {
  // No data file yet (e.g. first run): import it in the background.
  require("./scripts/build-wikibooks").build({ quiet: true }).then(loadWikibooks).catch((e) => console.warn("Wikibooks import skipped:", e.message));
}

const BUILT_IN = LOCAL.map((r) => Object.freeze({
  ...r, image: null, types: categories(r.types), sourceShort: "Green Plate",
  ingredients: r.ingredients.map((g) => ({ ...g, key: g.name })),
}));
const library = () => [...mealdb.recipes().map((r) => ({ ...r, sourceShort: "TheMealDB" })), ...BUILT_IN, ...WIKIBOOKS];

const stem = (s) => s.toLowerCase().trim().replace(/(oes|es|s)$/, (m) => (m === "oes" ? "o" : ""));
const lineHas = (line, term) => stem(line).includes(stem(term)) || line.toLowerCase().includes(term);

function librarySearch(s) {
  const want = TYPE_CATEGORY[s.type];
  let list = library().filter((r) => !want || r.types.includes(want));
  let scored;
  if (s.ings.length) {
    scored = list
      .map((r) => {
        const names = r.ingredients.map((g) => g.key || g.name);
        const hits = s.ings.filter((x) => names.some((n) => lineHas(n, x)));
        const have = (n) => s.ings.some((x) => lineHas(n, x));
        return { r, score: hits.length * 10 - names.filter((n) => !have(n)).length * 0.1, hits, used: r.ingredients.filter((g) => have(g.key || g.name)).map((g) => g.name), missed: r.ingredients.filter((g) => !have(g.key || g.name)).map((g) => g.name) };
      })
      .filter((o) => (s.match === "all" ? o.hits.length === s.ings.length : o.hits.length > 0));
  } else if (s.q) {
    const q = s.q.toLowerCase(), words = q.split(" ");
    scored = list
      .map((r) => {
        const title = r.title.toLowerCase(), extra = (r.tags || []).join(" ").toLowerCase() + " " + r.types.join(" ").toLowerCase();
        if (!words.every((w) => title.includes(w) || extra.includes(w) || stem(title).includes(stem(w)))) return null;
        return { r, score: (title.includes(q) ? 10 : 0) + (title.startsWith(q) ? 5 : 0), used: [], missed: [] };
      })
      .filter(Boolean);
  } else {
    scored = list.map((r) => ({ r, score: 0, used: [], missed: [] }));
  }
  // Recipes with photos first, then best match, then A–Z.
  scored.sort((a, b) => b.score - a.score || Number(Boolean(b.r.image)) - Number(Boolean(a.r.image)) || a.r.title.localeCompare(b.r.title));
  if (!s.q && !s.ings.length) scored.sort((a, b) => Number(Boolean(b.r.image)) - Number(Boolean(a.r.image)));
  return scored.map(({ r, used, missed }) => ({
    id: r.id, title: r.title, image: r.image || null, minutes: r.minutes ?? null, servings: r.servings ?? null,
    types: r.types, source: r.sourceShort, used, missed,
  }));
}

function libraryDetail(id) {
  const r = library().find((x) => x.id === id);
  if (!r) return null;
  return {
    id: r.id, title: r.title, intro: r.intro || "", image: r.image || null, imageCredit: r.imageCredit || null,
    minutes: r.minutes ?? null, servings: r.servings ?? null, types: r.types, tags: r.tags || [],
    ingredients: r.ingredients, steps: r.steps, vegan: true, used: [], missed: [],
    source: r.source && r.source.url ? r.source : { name: "Green Plate", url: null }, sourceShort: r.sourceShort, spoonacularUrl: null,
  };
}

const LIMIT_NOTICE = "Today's Spoonacular search limit has been reached, so only free-source recipes are showing. It resets at midnight UTC.";
const OUTAGE_NOTICE = "Spoonacular is unavailable right now, so only free-source recipes are showing.";

/* ---------- app ---------- */
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        "default-src": ["'self'"],
        "script-src": ["'self'"],
        "style-src": ["'self'"],
        "font-src": ["'self'"],
        "img-src": ["'self'", "data:", "https://img.spoonacular.com", "https://spoonacular.com", "https://upload.wikimedia.org", "https://thumb.wikimedia.org", "https://www.themealdb.com"],
        "connect-src": ["'self'"],
        "manifest-src": ["'self'"],
        "worker-src": ["'self'"],
        "object-src": ["'none'"],
        "base-uri": ["'none'"],
        "form-action": ["'none'"],
        "frame-ancestors": ["'none'"],
        ...(process.env.NODE_ENV === "production" ? { "upgrade-insecure-requests": [] } : {}),
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: "no-referrer" },
  })
);
app.use((req, res, next) => {
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (req.method !== "GET" && req.method !== "HEAD") return res.status(405).json({ error: "Method not allowed" });
  next();
});

const api = express.Router();
api.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many requests. Please wait a minute." } }));
api.use((req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });

api.get("/status", (req, res) => res.json({ live: Boolean(API_KEY), sources: { builtIn: BUILT_IN.length, wikibooks: WIKIBOOKS.length, themealdb: mealdb.recipes().length } }));

api.get("/search", async (req, res) => {
  const s = readSearch(req.query);
  await mealdb.ready(3000);
  const lib = librarySearch(s);
  const fromLib = lib.slice(s.offset, s.offset + PAGE);
  const need = PAGE - fromLib.length;
  const base = { results: fromLib, total: lib.length, more: false, notice: null };
  if (!API_KEY) return res.json({ ...base, more: s.offset + PAGE < lib.length });
  if (need === 0) return res.json({ ...base, total: null, more: true }); // Spoonacular not needed for this page
  try {
    const live = await liveSearch(s, Math.max(0, s.offset - lib.length), need);
    const results = fromLib.concat(live.results.map((r) => ({ ...r, source: "Spoonacular" })));
    const total = lib.length + live.total;
    res.json({ results, total, more: s.offset + results.length < total && live.results.length > 0, notice: null });
  } catch (e) {
    console.error("search failed:", e.status || e.name);
    res.json({ ...base, more: s.offset + PAGE < lib.length, notice: e.status === 402 ? LIMIT_NOTICE : OUTAGE_NOTICE });
  }
});

api.get("/recipe/:id", async (req, res) => {
  const id = String(req.params.id);
  if (/^(local-\d{1,3}|wb-\d{1,10}|mdb-\d{1,9})$/.test(id)) {
    if (id.startsWith("mdb-")) await mealdb.ready(3000);
    const r = libraryDetail(id);
    return r ? res.json(r) : res.status(404).json({ error: "Recipe not found" });
  }
  if (!/^\d{1,9}$/.test(id) || !API_KEY) return res.status(404).json({ error: "Recipe not found" });
  try {
    const r = await spoon(`/recipes/${id}/information`, { includeNutrition: false });
    if (!reallyVegan(r)) return res.status(404).json({ error: "That recipe isn't vegan, so it isn't shown here." });
    res.json({ ...detail(r), sourceShort: "Spoonacular" });
  } catch (e) {
    console.error("recipe failed:", e.status || e.name);
    res.status(e.status === 404 ? 404 : 503).json({ error: e.status === 402 ? "Today's Spoonacular limit has been reached, so this recipe can't load until midnight UTC." : "Couldn't load this recipe. Please try again." });
  }
});

api.use((req, res) => res.status(404).json({ error: "Not found" }));
app.use("/api", api);

app.get("/healthz", (req, res) => res.type("text").send("ok"));
app.use(
  express.static(path.join(__dirname, "public"), {
    index: "index.html",
    setHeaders(res, file) {
      if (/\.(woff2|png)$/.test(file)) res.setHeader("Cache-Control", "public, max-age=2592000, immutable");
      else res.setHeader("Cache-Control", "no-cache");
    },
  })
);
app.use((req, res) => res.status(404).type("text").send("Not found"));
app.use((err, req, res, next) => { console.error(err.name); res.status(500).json({ error: "Something went wrong" }); });

app.listen(PORT, () => console.log(`Green Plate running on http://localhost:${PORT} — ${API_KEY ? "Spoonacular + free sources" : "free sources only (no Spoonacular key)"}`));
mealdb.recipes(); // start loading TheMealDB in the background
