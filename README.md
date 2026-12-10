# Green Plate — vegan recipe finder

A web app that only shows vegan recipes. Search by recipe name, or by the ingredients you already have. It works in any browser and can be installed on a phone's home screen like an app.

- **Four recipe sources**, all filtered to vegan:
  - the **Wikibooks Cookbook**'s vegan recipes (about 200, free, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), downloaded when the site deploys;
  - **TheMealDB**'s vegan category (free, with photos), loaded by the server;
  - **24 built-in recipes**;
  - **[Spoonacular](https://spoonacular.com/food-api)** (thousands, with photos, small free daily quota).
  Free sources are searched first, so Spoonacular is only used once they run out.
- **Green Plate's own vegan check** on every recipe from every source: anything listing honey, dairy, eggs, meat, fish, gelatin, fish sauce and similar is hidden unless it's clearly a plant version.
- **Two ways to search:** by name, or by ingredients ("use all of these" or "use any").
- **Filters:** breakfast, mains, salads, soups, snacks, desserts.
- **Saved recipes, shopping-list copy, offline support.**
- **Works without a key:** if no Spoonacular key is set, or its daily limit is used up, the free sources still work.

## 1. Get a free Spoonacular API key

1. Sign up at https://spoonacular.com/food-api/console.
2. Open **Profile & API Key** and copy your key.

The free plan has a small daily quota. The server remembers results for 1 hour (the longest Spoonacular's terms allow), so repeat searches within the hour are free. If you outgrow it, a paid plan raises the limit. The free plan also asks you to link back to Spoonacular; the app already does this in the footer and on every recipe.

### Optional: TheMealDB supporter key

TheMealDB's public test key (`1`) is meant for development. If the site gets real traffic, support TheMealDB on Patreon for a personal key and set it as `THEMEALDB_API_KEY`.

## 2. Run it on your computer

You need [Node.js](https://nodejs.org) version 22.9 or newer.

```bash
npm install
npm run build:data          # downloads the Wikibooks vegan recipes
cp .env.example .env        # then paste your key into .env
npm start
```

Open http://localhost:3000.

## 3. Put it online (free) with Render

1. Put this folder in a GitHub repository (the `.gitignore` keeps your `.env` key out of it).
2. At https://render.com choose **New → Blueprint**, pick the repository. Render reads `render.yaml`.
3. When asked, paste your key into `SPOONACULAR_API_KEY`.
4. Render gives you a web address like `https://green-plate.onrender.com`. You can add your own domain in Render's settings.

Render's free plan sleeps after 15 minutes without visitors, so the first visit after a break takes about 30 seconds. Any Node host works the same way (Railway, Fly.io, a VPS): run `npm start` with `SPOONACULAR_API_KEY` and `NODE_ENV=production` set.

## 4. Install it on a phone

- **iPhone (Safari):** open the site, tap Share, then **Add to Home Screen**.
- **Android (Chrome):** tap **Install app** on the page, or the menu, then **Install app**.

It then opens full screen with its own icon. Putting it in the App Store or Google Play would need a wrapper such as Capacitor and developer accounts.

## Security

- **The API key stays on the server.** The browser only talks to this app's own `/api` routes, so the key can't be seen in page source.
- **Vegan-only is enforced on the server.** Every search asks Spoonacular for vegan recipes, then drops anything not flagged `vegan: true`. Opening a non-vegan recipe by ID is refused.
- **Input validation.** Search text is capped at 60 characters, ingredients at 40 characters and 12 items, symbols are stripped, filters must be from a fixed list, and recipe IDs must be numbers.
- **Output cleaning.** HTML is stripped from recipe text, images are only allowed from Spoonacular's image servers, and links must be http/https. The page escapes everything it displays.
- **Strict security headers** (via Helmet): a Content Security Policy that blocks inline and third-party scripts, no framing (clickjacking), no referrer leaks, HSTS, `nosniff`, and camera/mic/location turned off.
- **Rate limiting:** 60 API requests per minute per visitor, so nobody can burn through your quota.
- **Only GET requests** are accepted; the app stores nothing on the server.
- **Privacy:** no accounts, cookies, analytics or third-party fonts. Saved recipes live in the visitor's own browser, with a "Clear my saved data" button.

## Testing without using API points

```bash
node test/mock-spoonacular.js
SPOONACULAR_API_KEY=test SPOONACULAR_BASE=http://localhost:4010 npm start
```

The mock includes a non-vegan recipe and booby-trapped titles and links, to check the filters and cleaning.

For the free sources:

```bash
node test/mock-free-sources.js
WIKIBOOKS_API=http://localhost:4011/w/api.php npm run build:data
THEMEALDB_BASE=http://localhost:4011 npm start
```

## Files

| Path | What it is |
| --- | --- |
| `server.js` | Server: API proxy, validation, caching, security headers |
| `data/recipes.json` | The 24 built-in recipes |
| `data/wikibooks.json` | Wikibooks vegan recipes (created by `npm run build:data`) |
| `lib/vegan.js` | The shared vegan check |
| `lib/wikitext.js`, `scripts/build-wikibooks.js` | Wikibooks importer |
| `lib/mealdb.js` | TheMealDB source |
| `public/` | The app: `index.html`, `styles.css`, `app.js`, service worker, manifest, icons, fonts |
| `render.yaml` | Deploy settings for Render |
| `test/mock-spoonacular.js`, `test/mock-free-sources.js` | Fake recipe APIs for testing |
