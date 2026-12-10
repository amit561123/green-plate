// Shared vegan check used for every recipe source.
// A text "looks animal" when it names an animal product (honey, dairy, eggs, meat,
// fish, gelatin...) and doesn't also say it's a plant version (oat milk, vegan butter,
// cream of tartar, butter beans...). Any recipe with such a title or ingredient is hidden.
"use strict";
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
const PLANT = /\b(vegan|plant[- ]based|dairy[- ]?free|non[- ]?dairy|egg[- ]?free|eggless|egg replacer|flax egg|chia egg|almond|soy|soya|oat|coconut|cashew|rice milk|hemp|pea milk|peanut|nut butter|seed butter|sunflower|apple butter|pumpkin butter|cocoa butter|cacao butter|shea|butter beans?|butternut|butter lettuce|cream of tartar|creamed corn|cream style corn|mushrooms?|veggie butter|vegetable butter|margarine|vegetarian worcestershire|seaweed|kombu|jackfruit)\b/i;
// Check each part of a line on its own: "butter, sour cream, mushrooms" must not pass
// just because "mushrooms" is plant-based. Parts are split at commas, brackets,
// semicolons, slashes and the words "or" / "and" / "e.g.".
const PARTS = /[,;()\[\]\/]|\bor\b|\band\b|\be\.?g\.?|\bsuch as\b/i;
const looksAnimal = (text) => {
  if (typeof text !== "string" || !ANIMAL.test(text)) return false;
  return text.split(PARTS).some((part) => ANIMAL.test(part) && !PLANT.test(part));
};

module.exports = { ANIMAL, PLANT, looksAnimal };
