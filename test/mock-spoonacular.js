// A fake Spoonacular API for local testing without using real API points.
// Run: node test/mock-spoonacular.js   then start the app with
//   SPOONACULAR_API_KEY=test SPOONACULAR_BASE=http://localhost:4010 npm start
"use strict";
const http = require("http");

const R = [
  { id: 101, title: "Vegan Lentil Bolognese", vegan: true, readyInMinutes: 40, servings: 4, dishTypes: ["main course"], image: "https://img.spoonacular.com/recipes/101-556x370.jpg" },
  { id: 102, title: "Cheesy Chicken Bake", vegan: false, readyInMinutes: 50, servings: 4, dishTypes: ["main course"], image: "https://img.spoonacular.com/recipes/102-556x370.jpg" },
  { id: 103, title: 'Spinach Chickpea Stew <img src=x onerror="alert(1)">', vegan: true, readyInMinutes: 30, servings: 2, dishTypes: ["soup"], image: "javascript:alert(2)" },
  { id: 105, title: "Apple Cider Martini", vegan: true, readyInMinutes: 5, servings: 1, dishTypes: ["beverage", "drink"], image: "https://img.spoonacular.com/recipes/105-312x231.jpg", extra: "tennessee honey" },
  { id: 104, title: "Coconut Chickpea Curry", vegan: true, readyInMinutes: 25, servings: 4, dishTypes: ["main course"], image: "https://evil.example.com/x.jpg" },
];
const ing = (n) => ({ name: n, original: "1 1/2 cups " + n, nameClean: n, amount: 1, unit: "cup", measures: { us: { amount: 1.5, unitShort: "cups" } } });
const full = (r) => ({
  ...r,
  sourceName: "Test Kitchen",
  sourceUrl: r.id === 104 ? "javascript:alert(3)" : "https://example.com/recipe/" + r.id,
  spoonacularSourceUrl: "https://spoonacular.com/recipe-" + r.id,
  extendedIngredients: [ing("chickpeas"), ing("spinach"), ing("coconut milk"), ...(r.extra ? [ing(r.extra)] : [])],
  analyzedInstructions: [{ steps: [{ step: "Heat the pan." }, { step: "Add <b>everything</b> and simmer." }] }],
});

http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.headers["x-api-key"] !== "test") return send(401, { message: "bad key" });
  if (u.searchParams.get("query") === "quota") return send(402, { message: "quota" });
  if (u.pathname === "/recipes/complexSearch") {
    const q = (u.searchParams.get("query") || "").toLowerCase();
    const inc = (u.searchParams.get("includeIngredients") || "").split(",").filter(Boolean);
    const list = R.filter((r) => !q || r.title.toLowerCase().includes(q)).map((r) => ({ ...r, usedIngredientCount: inc.length, usedIngredients: inc.map((n) => ({ name: n })), missedIngredients: [{ name: "onion" }, ...(r.extra ? [{ name: r.extra }] : [])] }));
    return send(200, { results: list, totalResults: list.length });
  }
  if (u.pathname === "/recipes/findByIngredients") return send(200, R.map((r) => ({ id: r.id, title: r.title, usedIngredients: [{ name: "chickpeas" }], missedIngredients: [{ name: "garlic" }, { name: "onion" }] })));
  if (u.pathname === "/recipes/informationBulk") return send(200, R.map(full));
  const m = u.pathname.match(/^\/recipes\/(\d+)\/information$/);
  if (m) { const r = R.find((x) => x.id === Number(m[1])); return r ? send(200, full(r)) : send(404, {}); }
  send(404, {});
}).listen(4010, () => console.log("mock spoonacular on :4010"));
