// Green Plate — vegan recipe finder
// Small Express server that:
//   • serves the app (public/)
//   • calls the Spoonacular recipe API with a secret key the browser never sees
//   • only ever returns recipes Spoonacular marks as vegan
//   • validates every input, rate-limits callers, and caches answers to save API quota
//   • falls back to 24 built-in recipes when no key is set or the daily quota is used up

"use strict";
const path = require("path");
const fs = require("fs");
const express = require("express");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");

const PORT = Number(process.env.PORT) || 3000;
const API_KEY = (process.env.SPOONACULAR_API_KEY || "").trim();
const API_BASE = process.env.SPOONACULAR_BASE || "https://api.spoonacular.com";
const PAGE = 18;
const MAX_OFFSET = 900;
const IMAGE_HOSTS = new Set(["img.spoonacular.com", "spoonacular.com"]);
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
const ANIMAL = new RegExp(
  "\\b(" + [
    "honey", "beeswax", "royal jelly",
    "butter", "buttermilk", "ghee", "milk", "cream", "creme fraiche", "cheese", "cheddar", "mozzarella", "parmesan", "parmigiano",
    "ricotta", "feta", "brie", "mascarpone", "paneer", "yogh?urt", "kefir", "whey", "casein", "lactose", "custard",
    "eggs?", "egg whites?", "egg yolks?", "mayo", "mayonnaise", "meringue", "aioli",
    "gelatine?", "lard", "suet", "tallow", "bone broth", "chicken", "beef", "veal", "pork", "bacon", "ham", "prosciutto", "pancetta",
    "sausages?", "salami", "pepperoni", "chorizo", "lamb", "mutton", "turkey breast", "ground turkey", "duck", "venison",
    "fish", "salmon", "tuna", "cod", "anchov(y|ies)", "sardines?", "shrimp", "prawns?", "crab", "lobster", "clams?",
    "mussels?", "oysters?", "scallops?", "squid", "calamari", "fish sauce", "oyster sauce", "worcestershire", "bonito", "dashi",
    "isinglass", "carmine", "cochineal",
  ].join("|") + ")\\b", "i");
const PLANT = /\b(vegan|plant[- ]based|dairy[- ]?free|non[- ]?dairy|egg[- ]?free|eggless|egg replacer|flax egg|chia egg|almond|soy|soya|oat|coconut|cashew|rice milk|hemp|pea milk|peanut|nut butter|seed butter|sunflower|apple butter|pumpkin butter|cocoa butter|cacao butter|shea|butter beans?|butternut|butter lettuce|cream of tartar|creamed corn|cream style corn|mushroom|vegetarian worcestershire|seaweed|kombu|jackfruit)\b/i;
const looksAnimal = (text) => {
  if (typeof text !== "string" || !ANIMAL.test(text)) return false;
  return !PLANT.test(text);
};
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

async function liveSearch(s) {
  if (s.ings.length && s.match === "any") {
    const take = Math.min(s.offset + PAGE * 2, 36);
    const found = await spoon("/recipes/findByIngredients", { ingredients: s.ings.join(","), number: take, ranking: 1, ignorePantry: true });
    if (!Array.isArray(found) || !found.length) return { results: [], total: 0 };
    const info = await spoon("/recipes/informationBulk", { ids: found.map((f) => f.id).join(","), includeNutrition: false });
    const byId = new Map((Array.isArray(info) ? info : []).map((r) => [r.id, r]));
    const list = found
      .map((f) => ({ f, r: byId.get(f.id) }))
      .filter(({ r }) => reallyVegan(r) && (!s.type || categories(r.dishTypes).includes(TYPE_CATEGORY[s.type])))
      .map(({ f, r }) => summary(r, (f.usedIngredients || []).map((x) => x.name), (f.missedIngredients || []).map((x) => x.name)));
    return { results: list.slice(s.offset, s.offset + PAGE), total: list.length };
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
    return { results: list.slice(s.offset, s.offset + PAGE), total: list.length };
  }
  const data = await spoon("/recipes/complexSearch", {
    diet: "vegan",
    query: s.q,
    type: s.type,
    sort: s.q ? "" : "popularity",
    addRecipeInformation: true,
    fillIngredients: true, // lists every ingredient, so the second vegan check can read them
    instructionsRequired: true,
    number: PAGE,
    offset: s.offset,
  });
  const results = (Array.isArray(data.results) ? data.results : [])
    .filter((r) => reallyVegan(r))
    .map((r) => summary(r));
  const raw = Array.isArray(data.results) ? data.results.length : 0;
  const total = raw < PAGE ? s.offset + results.length : Number(data.totalResults) || results.length;
  return { results, total: Math.min(total, MAX_OFFSET + PAGE) };
}

/* ---------- built-in fallback ---------- */
const stem = (s) => s.toLowerCase().trim().replace(/(oes|es|s)$/, (m) => (m === "oes" ? "o" : ""));
const usesIng = (r, term) => r.ingredients.some((g) => stem(g.name).includes(stem(term)));

function localSearch(s) {
  let list = LOCAL.filter((r) => !s.type || r.types.includes(s.type));
  if (s.q) {
    const words = s.q.toLowerCase().split(" ");
    list = list.filter((r) => words.every((w) => (r.title + " " + r.tags.join(" ")).toLowerCase().includes(w)));
  }
  let out = list.map((r) => ({ r, used: [], missed: [] }));
  if (s.ings.length) {
    out = out
      .map(({ r }) => {
        const hits = s.ings.filter((x) => usesIng(r, x));
        const have = (g) => s.ings.some((x) => stem(g.name).includes(stem(x)));
        return {
          r, hits,
          used: r.ingredients.filter(have).map((g) => g.name),
          missed: r.ingredients.filter((g) => !have(g)).map((g) => g.name),
        };
      })
      .filter((o) => (s.match === "all" ? o.hits.length === s.ings.length : o.hits.length > 0))
      .sort((a, b) => b.hits.length - a.hits.length || a.missed.length - b.missed.length);
  }
  const results = out.map(({ r, used, missed }) => ({
    id: r.id, title: r.title, image: null, minutes: r.minutes, servings: r.servings, types: categories(r.types), used, missed,
  }));
  return { results: results.slice(s.offset, s.offset + PAGE), total: results.length };
}
const localDetail = (id) => {
  const r = LOCAL.find((x) => x.id === id);
  return r && { ...r, types: categories(r.types), ingredients: r.ingredients.map((g) => ({ ...g, key: g.name })), used: [], missed: [], vegan: true, spoonacularUrl: null };
};

const fallbackNotice = (status) =>
  !API_KEY
    ? "Showing the 24 built-in recipes. Add a Spoonacular API key to search thousands more."
    : status === 402
      ? "Today's recipe search limit has been reached, so the built-in recipes are showing. It resets at midnight UTC."
      : "Live recipe search is unavailable right now, so the built-in recipes are showing.";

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
        "img-src": ["'self'", "data:", "https://img.spoonacular.com", "https://spoonacular.com"],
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

api.get("/status", (req, res) => res.json({ live: Boolean(API_KEY), notice: API_KEY ? null : fallbackNotice() }));

api.get("/search", async (req, res) => {
  const s = readSearch(req.query);
  if (!API_KEY) return res.json({ ...localSearch(s), source: "built-in", notice: fallbackNotice() });
  try {
    res.json({ ...(await liveSearch(s)), source: "spoonacular" });
  } catch (e) {
    console.error("search failed:", e.status || e.name);
    res.json({ ...localSearch(s), source: "built-in", notice: fallbackNotice(e.status) });
  }
});

api.get("/recipe/:id", async (req, res) => {
  const id = String(req.params.id);
  if (/^local-\d{1,3}$/.test(id)) {
    const r = localDetail(id);
    return r ? res.json(r) : res.status(404).json({ error: "Recipe not found" });
  }
  if (!/^\d{1,9}$/.test(id) || !API_KEY) return res.status(404).json({ error: "Recipe not found" });
  try {
    const r = await spoon(`/recipes/${id}/information`, { includeNutrition: false });
    if (!reallyVegan(r)) return res.status(404).json({ error: "That recipe isn't vegan, so it isn't shown here." });
    res.json(detail(r));
  } catch (e) {
    console.error("recipe failed:", e.status || e.name);
    res.status(e.status === 404 ? 404 : 503).json({ error: e.status === 402 ? fallbackNotice(402) : "Couldn't load this recipe. Please try again." });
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

app.listen(PORT, () => console.log(`Green Plate running on http://localhost:${PORT} — ${API_KEY ? "live Spoonacular search" : "built-in recipes only (no API key)"}`));
