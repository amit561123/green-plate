// Turns a Wikibooks Cookbook page (wikitext) into a Green Plate recipe.
// Pure functions, no network: used by scripts/build-wikibooks.js.
"use strict";

/** Remove {{templates}}, handling nesting. {{convert|200|C|F}} keeps "200 C". */
function stripTemplates(t) {
  let out = "", depth = 0, buf = "";
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "{" && t[i + 1] === "{") { if (depth === 0) buf = ""; depth++; i++; continue; }
    if (t[i] === "}" && t[i + 1] === "}" && depth > 0) {
      depth--; i++;
      if (depth === 0) {
        const parts = buf.split("|");
        const name = parts[0].trim().toLowerCase();
        if (name === "convert" || name === "cvt") out += parts.slice(1, 3).join(" ");
        else if (name === "frac" || name === "fraction") out += parts.length === 3 ? `${parts[1]}/${parts[2]}` : parts.slice(1).join(" ");
        else if (name === "!") out += "|";
      }
      continue;
    }
    if (depth > 0) buf += t[i]; else out += t[i];
  }
  return out;
}

/** Wiki markup → plain text. */
function plainText(s) {
  let t = String(s);
  t = t.replace(/<!--[\s\S]*?-->/g, "");
  t = t.replace(/<ref[^>]*\/>/gi, "").replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "");
  t = stripTemplates(t);
  t = t.replace(/\[\[(?:File|Image|Category):[^\]]*(?:\[\[[^\]]*\]\][^\]]*)*\]\]/gi, "");
  t = t.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2");
  t = t.replace(/\[\[([^\]]+)\]\]/g, (m, a) => a.replace(/^(Cookbook|w|wikipedia|wikt):/i, ""));
  t = t.replace(/\[(?:https?:)?\/\/[^\s\]]+\s+([^\]]+)\]/g, "$1").replace(/\[(?:https?:)?\/\/[^\]]+\]/g, "");
  t = t.replace(/'{2,}/g, "");
  t = t.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "");
  t = t.replace(/&nbsp;/g, " ").replace(/&ndash;/g, "–").replace(/&mdash;/g, "—").replace(/&amp;/g, "&").replace(/&deg;/g, "°");
  return t.replace(/\s+/g, " ").trim();
}

/** Wikimedia thumbnail URL without tracking parameters, or null. */
function cleanImage(u) {
  try {
    const url = new URL(u);
    if (url.protocol !== "https:" || !/^(upload|thumb)\.wikimedia\.org$/.test(url.hostname)) return null;
    url.search = "";
    return url.href;
  } catch { return null; }
}

/** Split wikitext into level-2 sections: { heading: lines[] }. Subheadings stay inside. */
function sections(wikitext) {
  const out = { _intro: [] };
  let cur = "_intro";
  for (const line of wikitext.split("\n")) {
    const h = line.match(/^==\s*([^=].*?)\s*==\s*$/);
    if (h) { cur = h[1].toLowerCase(); out[cur] = out[cur] || []; continue; }
    out[cur].push(line);
  }
  return out;
}

const pick = (secs, names) => {
  for (const k of Object.keys(secs)) if (names.some((n) => k.startsWith(n))) return secs[k];
  return null;
};

/** Read "| Key = value" pairs from {{Recipe summary ...}}. */
function summaryBox(wikitext) {
  const m = wikitext.match(/\{\{\s*recipe summary([\s\S]*?)\}\}/i);
  const box = {};
  if (!m) return box;
  const body = m[1].replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1");
  for (const part of body.split("|")) {
    const kv = part.match(/^\s*([A-Za-z ]+?)\s*=\s*([\s\S]*?)\s*$/);
    if (kv) box[kv[1].trim().toLowerCase()] = plainText(kv[2]);
  }
  return box;
}

/** "Prep: 20 minutes Baking: 1 hour" → 80. Returns null if no time found. */
function minutesFrom(text) {
  if (!text) return null;
  let total = 0, found = false;
  const re = /(\d+(?:\.\d+)?)\s*(?:[–-]\s*(\d+(?:\.\d+)?)\s*)?(hours?|hrs?|h\b|minutes?|mins?|m\b)/gi;
  let m;
  while ((m = re.exec(text))) {
    const n = Number(m[2] || m[1]);
    total += /^h/i.test(m[3]) ? n * 60 : n;
    found = true;
  }
  return found && total > 0 && total < 60 * 48 ? Math.round(total) : null;
}

const CATEGORY_WORDS = [
  [/\b(?:breakfast|brunch|pancake|porridge|oatmeal|granola)/i, "Breakfast"],
  [/\b(?:soup|stew|chowder|broth)/i, "Soup"],
  [/\b(?:salad)/i, "Salad"],
  [/\b(?:dessert|cake|cookie|biscuit|pie|pudding|sweet|candy|confection|ice cream|sorbet|tart)/i, "Dessert"],
  [/\b(?:bread|flatbread|roll|bun|muffin)/i, "Bread"],
  [/\b(?:snack|appetizer|starter|dip|spread)/i, "Snack"],
  [/\b(?:sauce|condiment|chutney|pickle|relish|dressing|syrup)/i, "Sauce"],
  [/\b(?:beverage|drink|smoothie|juice|tea|coffee|lemonade)/i, "Drink"],
  [/\b(?:side dish)/i, "Side"],
  [/\b(?:main|curry|dinner|lunch|pasta|rice|noodle|stir[- ]?fr|burger|casserole|bean|lentil|tofu|chili)/i, "Main"],
];
function categoriesFrom(texts) {
  const out = [];
  for (const [re, label] of CATEGORY_WORDS) if (texts.some((t) => re.test(t)) && !out.includes(label)) out.push(label);
  return out.slice(0, 3);
}

/**
 * page: { pageid, title, wikitext, image (url|null), imageFile (name|null) }
 * returns { recipe } or { skip: "reason" }
 */
function parseRecipe(page, looksAnimal) {
  const title = plainText(page.title.replace(/^Cookbook:/, ""));
  const wt = page.wikitext || "";
  if (/#redirect/i.test(wt.slice(0, 50))) return { skip: "redirect" };
  const secs = sections(wt);
  const ingLines = pick(secs, ["ingredient"]);
  const stepLines = pick(secs, ["procedure", "direction", "method", "instruction", "preparation", "steps"]);
  if (!ingLines || !stepLines) return { skip: "missing sections" };

  const ingredients = ingLines
    .filter((l) => /^\s*\*/.test(l))
    .map((l) => plainText(l.replace(/^\s*\*+\s*/, "")))
    .filter((x) => x && x.length <= 200);
  let steps = stepLines.filter((l) => /^\s*#/.test(l)).map((l) => plainText(l.replace(/^\s*#+[:*]?\s*/, "")));
  if (!steps.length) steps = stepLines.filter((l) => /^\s*\*/.test(l)).map((l) => plainText(l.replace(/^\s*\*+\s*/, "")));
  steps = steps.filter((x) => x && x.length <= 1500);
  if (ingredients.length < 2 || !steps.length) return { skip: "too short" };

  if (looksAnimal(title)) return { skip: "animal product in title" };
  const bad = ingredients.find(looksAnimal);
  if (bad) return { skip: "animal product: " + bad };

  const box = summaryBox(wt);
  // "Recipes using lemon juice" style categories describe ingredients, not the dish.
  const cats = [...wt.matchAll(/\[\[Category:([^\]|]+)/gi)].map((m) => m[1]).filter((c) => !/^recipes using/i.test(c));
  const intro = plainText(secs._intro.join("\n")).replace(/^__NOTOC__\s*/, "").slice(0, 400);
  const servings = Number.parseInt((box.servings || box.yield || "").match(/\d+/)?.[0], 10);

  return {
    recipe: {
      id: "wb-" + page.pageid,
      title,
      intro: intro.length > 30 ? intro : "",
      image: cleanImage(page.image),
      imageCredit: page.image && page.imageFile ? { name: "Wikimedia Commons", url: "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(page.imageFile.replace(/ /g, "_")) } : null,
      minutes: minutesFrom(box.time),
      servings: Number.isFinite(servings) && servings > 0 && servings < 200 ? servings : null,
      types: categoriesFrom([box.category || "", ...cats, title]),
      tags: [],
      ingredients: ingredients.map((x) => ({ amount: "", name: x })),
      steps,
      source: { name: "Wikibooks Cookbook", url: "https://en.wikibooks.org/wiki/" + encodeURIComponent(page.title.replace(/ /g, "_")).replace(/%3A/g, ":").replace(/%2F/g, "/"), license: "CC BY-SA 4.0" },
    },
  };
}

module.exports = { parseRecipe, plainText, minutesFrom, categoriesFrom, stripTemplates };
