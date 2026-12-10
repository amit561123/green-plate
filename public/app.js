"use strict";
{
/* ---------- helpers ---------- */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MAX_ING = 12, MAX_LEN = 40;
const clean = (v, max = MAX_LEN) => typeof v === "string" ? v.normalize("NFKC").replace(/[^\p{L}\p{N} '\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, max) : "";
const stem = (s) => s.toLowerCase().trim().replace(/(oes|es|s)$/, (m) => (m === "oes" ? "o" : ""));
const ID_RE = /^(local-\d{1,3}|wb-\d{1,10}|mdb-\d{1,9}|\d{1,9})$/;
const IMG_HOSTS = /^((img\.)?spoonacular\.com|upload\.wikimedia\.org|thumb\.wikimedia\.org|www\.themealdb\.com)$/;
const safeImg = (u) => { try { const x = new URL(u); return x.protocol === "https:" && IMG_HOSTS.test(x.hostname) ? x.href : null; } catch { return null; } };
const SOURCES = new Set(["Spoonacular", "Wikibooks", "TheMealDB", "Green Plate"]);
const safeLink = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  wipe() { try { localStorage.removeItem("gp-ings"); localStorage.removeItem("gp-fav"); } catch {} },
};
const toFav = (r) => r && typeof r === "object" && ID_RE.test(String(r.id)) && typeof r.title === "string"
  ? { id: String(r.id), title: r.title.slice(0, 140), image: safeImg(r.image), minutes: Number.isFinite(r.minutes) ? r.minutes : null, servings: Number.isFinite(r.servings) ? r.servings : null }
  : null;
const loadIngs = () => { const v = store.get("gp-ings", []); return Array.isArray(v) ? [...new Set(v.map((s) => clean(s).toLowerCase()).filter(Boolean))].slice(0, MAX_ING) : []; };
const loadFav = () => { const v = store.get("gp-fav", []); return new Map((Array.isArray(v) ? v : []).map(toFav).filter(Boolean).slice(0, 300).map((f) => [f.id, f])); };

/* ---------- state ---------- */
const TYPES = [["", "All"], ["breakfast", "Breakfast"], ["main course", "Mains"], ["salad", "Salads"], ["soup", "Soups"], ["snack", "Snacks"], ["dessert", "Desserts"], ["saved", "Saved"]];
const PANTRY = ["chickpeas", "tofu", "rice", "potatoes", "spinach", "coconut milk", "black beans", "lentils", "avocado", "mushrooms"];
const ST = { mode: "name", q: "", ings: loadIngs(), match: "all", type: "", offset: 0, results: [], total: 0, more: false, loading: false, fav: loadFav(), notice: "" };
let ctrl = null, timer = null;

/* ---------- drawing ---------- */
const heart = (on) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.5-9.2C1 8.3 3.3 4.5 7 4.5c2 0 3.6 1.1 5 3 1.4-1.9 3-3 5-3 3.7 0 6 3.8 4.5 7.3C19.5 16.4 12 21 12 21z" fill="${on ? "#d64545" : "none"}" stroke="${on ? "#d64545" : "#15241a"}" stroke-width="1.8"/></svg>`;
const pic = (r, cls) => { const src = safeImg(r.image); return src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : `<div class="ph" aria-hidden="true">${esc((r.title || "?").trim().charAt(0))}</div>`; };
const mins = (m) => (Number.isFinite(m) ? `<span>${m} min</span>` : "");
const serves = (s) => (Number.isFinite(s) ? `<span>Serves ${s}</span>` : "");

function renderTop() {
  $("#mName").setAttribute("aria-pressed", ST.mode === "name");
  $("#mIng").setAttribute("aria-pressed", ST.mode === "ing");
  const q = $("#q");
  if (ST.mode === "name") {
    $("#chips").innerHTML = "";
    q.placeholder = "Search recipes, e.g. curry, tacos, pancakes"; q.value = ST.q; $("#goBtn").textContent = "Search";
    $("#under").innerHTML = "Try: " + ["Curry", "Tacos", "Pasta", "Soup", "Burger", "Brownies"].map((x) => `<button type="button" data-try="${x}">${x}</button>`).join("");
  } else {
    $("#chips").innerHTML = ST.ings.map((x, k) => `<span class="chip">${esc(x)}<button type="button" data-rm="${k}" aria-label="Remove ${esc(x)}">×</button></span>`).join("");
    q.value = ""; $("#goBtn").textContent = "Add";
    q.placeholder = ST.ings.length >= MAX_ING ? `Limit of ${MAX_ING} ingredients reached` : ST.ings.length ? "Add another ingredient" : "Type an ingredient and press Enter";
    const quick = PANTRY.filter((p) => !ST.ings.includes(p)).slice(0, 6);
    $("#under").innerHTML = `<span class="match" role="group" aria-label="Match"><button type="button" data-match="all" aria-pressed="${ST.match === "all"}">Use all of these</button><button type="button" data-match="any" aria-pressed="${ST.match === "any"}">Use any</button></span>`
      + quick.map((x) => `<button type="button" data-add="${x}">+ ${x}</button>`).join("")
      + (ST.ings.length ? `<button type="button" data-clear>Clear</button>` : "");
  }
}

function renderFilters() {
  $("#filters").innerHTML = TYPES.map(([v, label]) => `<button type="button" class="f" data-type="${v}" aria-pressed="${ST.type === v}">${v === "saved" ? `Saved (${ST.fav.size})` : label}</button>`).join("")
    + `<span class="count">${ST.loading && !ST.results.length ? "Searching…" : ST.total == null ? `${ST.results.length}+ vegan recipes` : `${ST.total.toLocaleString()} vegan recipe${ST.total === 1 ? "" : "s"}`}</span>`;
}

function card(r) {
  const on = ST.fav.has(r.id);
  const used = Array.isArray(r.used) ? r.used : [], missed = Array.isArray(r.missed) ? r.missed : [];
  const have = ST.mode === "ing" && ST.ings.length && used.length
    ? `<div class="have"><b>You have: ${esc(used.slice(0, 4).join(", "))}${used.length > 4 ? "…" : ""}</b>${missed.length ? ` <span>· need ${missed.length} more</span>` : ""}</div>` : "";
  return `<article class="card" tabindex="0" data-open="${esc(r.id)}" aria-label="${esc(r.title)}">${pic(r, "pic")}
    <button type="button" class="heart" data-fav="${esc(r.id)}" aria-pressed="${on}" aria-label="${on ? "Remove from" : "Add to"} saved">${heart(on)}</button>
    <div class="body"><h3>${esc(r.title)}</h3><div class="meta">${mins(r.minutes)}${serves(r.servings)}${SOURCES.has(r.source) ? `<span class="src">${esc(r.source)}</span>` : ""}</div>${have}</div></article>`;
}

function renderGrid() {
  renderFilters();
  const n = $("#notice"); n.hidden = !ST.notice; n.textContent = ST.notice;
  if (ST.loading && !ST.results.length) { $("#grid").innerHTML = Array.from({ length: 6 }, () => `<div class="skel"></div>`).join(""); $("#more").hidden = true; return; }
  if (!ST.results.length) {
    const saved = ST.type === "saved";
    const msg = saved ? ["No saved recipes yet", "Tap the heart on any recipe to keep it here."]
      : ST.mode === "ing" && !ST.ings.length ? ["What's in your kitchen?", "Add a few ingredients above and we'll find vegan recipes that use them."]
      : ["No recipes match", ST.mode === "ing" && ST.match === "all" ? "Try “Use any” or remove an ingredient." : "Try a different word, or search by ingredients instead."];
    $("#grid").innerHTML = `<div class="empty"><h2>${msg[0]}</h2><p>${msg[1]}</p></div>`;
    $("#more").hidden = true; return;
  }
  $("#grid").innerHTML = ST.results.map(card).join("");
  $("#more").hidden = ST.type === "saved" || !ST.more;
  $("#more").disabled = ST.loading; $("#more").textContent = ST.loading ? "Loading…" : "Show more recipes";
}

/* ---------- data ---------- */
async function search(reset = true) {
  if (reset) { ST.offset = 0; ST.results = []; ST.total = 0; ST.more = false; }
  if (ST.type === "saved") {
    let list = [...ST.fav.values()];
    if (ST.mode === "name" && ST.q) list = list.filter((r) => r.title.toLowerCase().includes(ST.q.toLowerCase()));
    ST.results = list; ST.total = list.length; ST.notice = ""; ST.loading = false; return renderGrid();
  }
  if (ST.mode === "ing" && !ST.ings.length) { ST.loading = false; ST.notice = ""; return renderGrid(); }
  if (ctrl) ctrl.abort();
  ctrl = new AbortController();
  const p = new URLSearchParams({ offset: String(ST.offset) });
  if (ST.type) p.set("type", ST.type);
  if (ST.mode === "name" && ST.q) p.set("q", ST.q);
  if (ST.mode === "ing") { p.set("ings", ST.ings.join(",")); p.set("match", ST.match); }
  ST.loading = true; renderGrid();
  try {
    const res = await fetch("/api/search?" + p, { signal: ctrl.signal, headers: { accept: "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Search failed. Please try again.");
    const got = Array.isArray(data.results) ? data.results.filter((r) => r && ID_RE.test(String(r.id))) : [];
    const seen = new Set(ST.results.map((r) => r.id));
    ST.results = ST.results.concat(got.map((r) => ({ ...r, id: String(r.id) })).filter((r) => !seen.has(r.id)));
    ST.more = data.more === true && got.length > 0;
    ST.total = Number.isFinite(data.total) ? Math.max(data.total, ST.results.length) : ST.more ? null : ST.results.length;
    ST.offset += got.length;
    ST.notice = typeof data.notice === "string" ? data.notice : "";
  } catch (e) {
    if (e.name === "AbortError") return;
    ST.notice = navigator.onLine === false ? "You're offline. Saved recipes are still available under Saved." : e.message;
  }
  ST.loading = false; renderGrid();
}

async function open(id, push = true) {
  if (!ID_RE.test(id)) return;
  const veil = $("#veil"), sheet = $("#sheet");
  sheet.innerHTML = `<button type="button" class="x" data-close aria-label="Close">×</button><div class="loading">Loading recipe…</div>`;
  veil.hidden = false; document.body.style.overflow = "hidden";
  if (push) history.pushState({ sheet: id }, "");
  sheet.querySelector(".x").focus();
  let r;
  try {
    const res = await fetch("/api/recipe/" + encodeURIComponent(id), { headers: { accept: "application/json" } });
    r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || "Couldn't load this recipe.");
  } catch (e) {
    sheet.innerHTML = `<button type="button" class="x" data-close aria-label="Close">×</button><div class="loading">${esc(e.message)}</div>`;
    return;
  }
  const on = ST.fav.has(id);
  const hit = (name) => ST.mode === "ing" && ST.ings.some((x) => stem(String(name)).includes(stem(x)));
  const ings = Array.isArray(r.ingredients) ? r.ingredients : [], steps = Array.isArray(r.steps) ? r.steps : [];
  const src = r.source && safeLink(r.source.url);
  sheet.dataset.recipe = JSON.stringify(toFav({ ...r, id }));
  sheet.innerHTML = `<button type="button" class="x" data-close aria-label="Close">×</button>${pic(r, "hero")}
  <div class="sin">
    <div class="tags">${(Array.isArray(r.types) ? r.types : []).slice(0, 3).map((t) => `<span class="tag">${esc(t)}</span>`).join("")}<span class="tag">Vegan</span></div>
    <h2 id="dt">${esc(r.title)}</h2>
    <div class="meta">${mins(r.minutes)}${serves(r.servings)}${(Array.isArray(r.tags) ? r.tags : []).slice(0, 2).map((t) => `<span>${esc(t)}</span>`).join("")}</div>
    ${r.intro ? `<p class="intro">${esc(r.intro)}</p>` : ""}
    <div class="acts"><button type="button" data-fav="${esc(id)}" data-sheetfav>${on ? "Saved ♥" : "Save recipe"}</button><button type="button" data-copy>Copy shopping list</button></div>
    <div class="cols">
      <div><h3>Ingredients</h3><ul class="ing">${ings.map((g) => `<li class="${hit(g.key || g.name) ? "hit" : ""}">${g.amount ? `<span class="qty">${esc(g.amount)}</span>` : ""}<span>${esc(g.name)}</span></li>`).join("")}</ul></div>
      <div><h3>Method</h3>${steps.length ? `<ol class="steps">${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : `<p>Full method on the original recipe page${src ? " linked below" : ""}.</p>`}</div>
    </div>
    <p class="credit">${credit(r, src)}</p>
  </div>`;
  sheet.querySelector("[data-copy]").onclick = async (e) => {
    const txt = r.title + "\n" + ings.map((g) => `- ${g.amount || ""} ${g.name}`.replace(/\s+/g, " ")).join("\n");
    try { await navigator.clipboard.writeText(txt); e.target.textContent = "Copied"; } catch { e.target.textContent = "Couldn't copy"; }
  };
}
// Who wrote the recipe and where it came from (required by each source's terms).
function credit(r, src) {
  const a = (url, text) => (safeLink(url) ? `<a href="${esc(safeLink(url))}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));
  const name = (r.source && r.source.name) || "Green Plate";
  const parts = [];
  if (r.sourceShort === "Wikibooks") {
    parts.push(`Recipe from ${a(src, "Wikibooks Cookbook")}, shared under ${a("https://creativecommons.org/licenses/by-sa/4.0/", "CC BY-SA 4.0")}`);
    if (r.image && r.imageCredit) parts.push(`Photo: ${a(r.imageCredit.url, "Wikimedia Commons")}`);
  } else if (r.sourceShort === "TheMealDB") {
    parts.push(`Recipe from ${a(src, "TheMealDB")}`);
    if (r.source && safeLink(r.source.original)) parts.push(a(r.source.original, "Original recipe"));
  } else if (r.sourceShort === "Spoonacular") {
    parts.push(`Recipe by ${a(src, name)}`);
    if (safeLink(r.spoonacularUrl)) parts.push(`via ${a(r.spoonacularUrl, "spoonacular")}`);
  } else {
    parts.push("A Green Plate recipe");
  }
  return parts.join(" · ");
}

function close(fromPop = false) {
  if ($("#veil").hidden) return;
  $("#veil").hidden = true; document.body.style.overflow = "";
  if (!fromPop && history.state && history.state.sheet) history.back();
}

function toggleFav(id, fromSheet) {
  if (ST.fav.has(id)) ST.fav.delete(id);
  else {
    let r = ST.results.find((x) => x.id === id);
    if (!r && fromSheet) { try { r = JSON.parse($("#sheet").dataset.recipe || "null"); } catch {} }
    const f = toFav(r); if (f) ST.fav.set(id, f);
  }
  store.set("gp-fav", [...ST.fav.values()]);
  if (ST.type === "saved") search(); else renderGrid();
}
function addIng(v) {
  v = clean(v).toLowerCase();
  if (v && !ST.ings.includes(v) && ST.ings.length < MAX_ING) { ST.ings.push(v); store.set("gp-ings", ST.ings); }
  renderTop(); search(); $("#q").focus();
}

/* ---------- events ---------- */
$("#mName").addEventListener("click", () => { ST.mode = "name"; renderTop(); search(); $("#q").focus(); });
$("#mIng").addEventListener("click", () => { ST.mode = "ing"; renderTop(); search(); $("#q").focus(); });
$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (ST.mode === "ing") addIng($("#q").value);
  else { clearTimeout(timer); ST.q = clean($("#q").value, 60); search(); $("#q").blur(); }
});
$("#q").addEventListener("input", (e) => {
  if (ST.mode !== "name") return;
  const v = clean(e.target.value, 60);
  clearTimeout(timer);
  if (v === ST.q || (v.length > 0 && v.length < 3)) return;
  timer = setTimeout(() => { ST.q = v; search(); }, 500);
});
$("#q").addEventListener("keydown", (e) => {
  if (ST.mode !== "ing") return;
  if (e.key === ",") { e.preventDefault(); addIng(e.target.value); }
  if (e.key === "Backspace" && !e.target.value && ST.ings.length) { ST.ings.pop(); store.set("gp-ings", ST.ings); renderTop(); search(); $("#q").focus(); }
});
$("#more").addEventListener("click", () => search(false));
$("#wipe").addEventListener("click", (e) => { store.wipe(); ST.ings = []; ST.fav = new Map(); renderTop(); search(); e.target.textContent = "Saved data cleared"; });
document.addEventListener("click", (e) => {
  const t = e.target.closest("button,[data-open]"); if (!t) return;
  const d = t.dataset;
  if (d.try) { ST.q = d.try; renderTop(); search(); }
  else if (d.add) addIng(d.add);
  else if (d.rm !== undefined) { ST.ings.splice(Number(d.rm), 1); store.set("gp-ings", ST.ings); renderTop(); search(); }
  else if (d.clear !== undefined) { ST.ings = []; store.set("gp-ings", []); renderTop(); search(); }
  else if (d.match) { ST.match = d.match === "any" ? "any" : "all"; renderTop(); search(); }
  else if (d.type !== undefined && t.classList.contains("f")) { ST.type = TYPES.some(([v]) => v === d.type) ? d.type : ""; search(); }
  else if (d.fav) { e.stopPropagation(); toggleFav(d.fav, d.sheetfav !== undefined); if (d.sheetfav !== undefined) t.textContent = ST.fav.has(d.fav) ? "Saved ♥" : "Save recipe"; }
  else if (d.close !== undefined) close();
  else if (d.open) open(d.open);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") close();
  if (e.key === "Enter" && e.target.dataset && e.target.dataset.open) open(e.target.dataset.open);
});
$("#veil").addEventListener("click", (e) => { if (e.target.id === "veil") close(); });
// If a photo fails to load, show the lettered placeholder instead of a broken image
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.matches(".pic,.hero")) return;
  const ph = document.createElement("div");
  ph.className = "ph"; ph.setAttribute("aria-hidden", "true");
  ph.textContent = (img.closest("[aria-label]")?.getAttribute("aria-label") || $("#dt")?.textContent || "?").trim().charAt(0);
  img.replaceWith(ph);
}, true);
window.addEventListener("popstate", () => close(true));

/* ---------- install as an app ---------- */
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("#install").hidden = false; });
$("#install").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $("#install").hidden = true; });
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));

renderTop();
search();
}
