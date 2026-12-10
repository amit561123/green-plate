// Fake Wikibooks + TheMealDB APIs for local testing.
// node test/mock-free-sources.js   (port 4011), then run the app with
//   WIKIBOOKS_API=http://localhost:4011/w/api.php THEMEALDB_BASE=http://localhost:4011
"use strict";
const http = require("http");
const veg = (n) => `{{Recipe summary
| Category = ${n % 3 ? "Soup recipes" : "Dessert recipes"}
| Servings = 4
| Time = 1 hour
}}
A tasty test recipe number ${n} that is long enough to be shown as an intro.

== Ingredients ==
* 2 cups [[Cookbook:Chickpea|chickpeas]]
* 1 [[Cookbook:Onion|onion]]
* 1 cup [[Cookbook:Coconut Milk|coconut milk]]

== Procedure ==
# Cook the onion.
# Add the rest and simmer for {{convert|20|min}}.

[[Category:Vegan recipes]]
[[Category:Recipes using lemon juice]]`;
const pages = Array.from({ length: 24 }, (_, i) => ({ pageid: 1000 + i, title: `Cookbook:Test Stew ${i + 1}`, text: veg(i + 1), img: i < 3 }));
pages.push({ pageid: 2000, title: "Cookbook:Fried Rice", text: "== Ingredients ==\n* Rice\n* 1 egg\n== Procedure ==\n# Fry.", img: false });
pages.push({ pageid: 2001, title: "Cookbook:Bad <script>alert(1)</script> Soup", text: veg(99).replace("A tasty", "<script>alert(2)</script> A tasty"), img: false });

const meal = (id, name, ing) => ({ idMeal: String(id), strMeal: name, strArea: "Spanish", strMealThumb: `https://www.themealdb.com/images/media/meals/${id}.jpg`,
  strInstructions: "step 1\r\nChop everything.\r\n\r\nstep 2\r\nCook it.", strSource: "https://example.com/" + id,
  ...Object.fromEntries(ing.flatMap((x, i) => [["strIngredient" + (i + 1), x], ["strMeasure" + (i + 1), "1 cup"]])) });
const meals = [meal(52775, "Vegan Lasagna", ["Lasagne Sheets", "Tomato", "Spinach"]), meal(99, "Honey Cake", ["Flour", "Honey"])];

http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), q = u.searchParams;
  const send = (b) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
  if (u.pathname === "/w/api.php") {
    if (q.get("list") === "categorymembers") return send({ query: { categorymembers: pages.map((p) => ({ pageid: p.pageid, title: p.title })) } });
    const ids = (q.get("pageids") || "").split("|").map(Number);
    return send({ query: { pages: pages.filter((p) => ids.includes(p.pageid)).map((p) => ({ pageid: p.pageid, title: p.title,
      revisions: [{ slots: { main: { content: p.text } } }],
      ...(p.img ? { thumbnail: { source: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Stew_${p.pageid}.jpg/640px-Stew.jpg?utm_source=x` }, pageimage: `Stew ${p.pageid}.jpg` } : {}) })) } });
  }
  if (u.pathname.endsWith("/filter.php")) return send({ meals: meals.map((m) => ({ idMeal: m.idMeal, strMeal: m.strMeal })) });
  if (u.pathname.endsWith("/lookup.php")) return send({ meals: meals.filter((m) => m.idMeal === q.get("i")) });
  res.writeHead(404); res.end("{}");
}).listen(4011, () => console.log("mock free sources on :4011"));
