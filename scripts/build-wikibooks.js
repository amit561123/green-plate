#!/usr/bin/env node
// Downloads the vegan recipes from the Wikibooks Cookbook (CC BY-SA 4.0),
// runs Green Plate's vegan check on every ingredient, and saves them to
// data/wikibooks.json. Render runs this when the site is deployed; the server
// also runs it in the background if the file is missing.
//
//   npm run build:data
//
// It never fails the deploy: if Wikibooks can't be reached, it keeps the
// previous file (if any) and exits normally.
"use strict";
const fs = require("fs");
const path = require("path");
const { parseRecipe } = require("../lib/wikitext");
const { looksAnimal } = require("../lib/vegan");

const API = process.env.WIKIBOOKS_API || "https://en.wikibooks.org/w/api.php";
const OUT = path.join(__dirname, "..", "data", "wikibooks.json");
// Wikimedia asks API users to identify themselves.
const HEADERS = { "user-agent": "GreenPlate/1.0 (vegan recipe finder; https://github.com/amit561123/green-plate)" };

async function api(params) {
  const url = new URL(API);
  for (const [k, v] of Object.entries({ format: "json", formatversion: "2", maxlag: "5", ...params })) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("Wikibooks returned " + res.status);
  return res.json();
}

async function build({ quiet = false } = {}) {
  const log = quiet ? () => {} : console.log;
  const members = [];
  let cont = {};
  for (let i = 0; i < 20; i++) {
    const d = await api({ action: "query", list: "categorymembers", cmtitle: "Category:Vegan recipes", cmlimit: "500", cmtype: "page", cmnamespace: "102", ...cont });
    members.push(...(d.query?.categorymembers || []));
    if (!d.continue) break;
    cont = d.continue;
  }
  log(`Found ${members.length} pages in Category:Vegan recipes`);

  const recipes = [], skipped = {};
  for (let i = 0; i < members.length; i += 50) {
    const d = await api({
      action: "query", prop: "revisions|pageimages", rvprop: "content", rvslots: "main",
      piprop: "thumbnail|name", pithumbsize: "640", pageids: members.slice(i, i + 50).map((m) => m.pageid).join("|"),
    });
    for (const p of d.query?.pages || []) {
      const out = parseRecipe({
        pageid: p.pageid, title: p.title,
        wikitext: p.revisions?.[0]?.slots?.main?.content || "",
        image: p.thumbnail?.source || null, imageFile: p.pageimage || null,
      }, looksAnimal);
      if (out.recipe) recipes.push(out.recipe);
      else { const k = out.skip.split(":")[0]; skipped[k] = (skipped[k] || 0) + 1; }
    }
  }
  if (recipes.length < 20) throw new Error(`Only ${recipes.length} recipes parsed; keeping the previous file`);
  recipes.sort((a, b) => a.title.localeCompare(b.title));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const tmp = OUT + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({
    source: "Wikibooks Cookbook — Category:Vegan recipes",
    license: "CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/)",
    fetchedAt: new Date().toISOString(),
    recipes,
  }));
  fs.renameSync(tmp, OUT);
  log(`Saved ${recipes.length} vegan recipes (${recipes.filter((r) => r.image).length} with photos). Skipped:`, skipped);
  return recipes.length;
}

module.exports = { build, OUT };

if (require.main === module) {
  build().catch((e) => {
    console.warn("Wikibooks import skipped:", e.message);
    process.exitCode = 0;
  });
}
