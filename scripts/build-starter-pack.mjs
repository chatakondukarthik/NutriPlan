import { readFileSync, writeFileSync } from "node:fs";

/**
 * Build the bundled starter pack from the pinned USDA snapshot.
 *
 * The shipped app used to bundle all 8,209 rows. That is the wrong shape for a
 * file-first app: the whole database must stay small in memory. This script
 * picks a curated set of common foods and writes a small JSON asset. It is
 * run once when the pack changes; the app never reads the full snapshot.
 */

const snapshot = JSON.parse(
  readFileSync("assets/reference/usda-foundation-sr-legacy.json", "utf8"),
);

const PICKS = [
  // Fruits
  "Apples, raw, with skin",
  "Bananas, raw",
  "Oranges, raw, all commercial varieties",
  "Grapes, red or green (European type, such as Thompson seedless), raw",
  "Strawberries, raw",
  "Blueberries, raw",
  "Raspberries, raw",
  "Mangos, raw",
  "Pineapple, raw, all varieties",
  "Watermelon, raw",
  "Papayas, raw",
  "Peaches, yellow, raw",
  "Pears, raw",
  "Plums, raw",
  "Kiwifruit, green, raw",
  "Lemons, raw, without peel",
  "Limes, raw",
  "Avocados, raw, all commercial varieties",
  "Pomegranates, raw",
  "Guavas, common, raw",
  "Nuts, coconut meat, raw",
  "Dates, medjool",
  "Raisins, dark, seedless",
  "Apricots, raw",
  "Cherries, sweet, raw",
  "Cranberries, raw",
  "Figs, raw",
  "Grapefruit, raw, pink and red, all areas",
  "Melons, cantaloupe, raw",
  "Melons, honeydew, raw",
  // Vegetables
  "Tomatoes, red, ripe, raw, year round average",
  "Onions, raw",
  "Potatoes, flesh and skin, raw",
  "Sweet potato, raw, unprepared",
  "Carrots, raw",
  "Broccoli, raw",
  "Cauliflower, raw",
  "Spinach, raw",
  "Kale, raw",
  "Lettuce, iceberg (includes crisphead types), raw",
  "Cucumber, with peel, raw",
  "Peppers, sweet, green, raw",
  "Peppers, sweet, red, raw",
  "Eggplant, raw",
  "Squash, summer, zucchini, includes skin, raw",
  "Beans, snap, green, raw",
  "Peas, green, raw",
  "Corn, sweet, yellow, raw",
  "Mushrooms, white, raw",
  "Cabbage, raw",
  "Beets, raw",
  "Radishes, raw",
  "Pumpkin, raw",
  "Squash, winter, butternut, raw",
  "Asparagus, raw",
  "Celery, raw",
  "Okra, raw",
  "Turnips, raw",
  "Collards, raw",
  "Mustard greens, raw",
  "Garlic, raw",
  "Ginger root, raw",
  // Grains and pasta
  "Rice, white, long-grain, regular, raw, unenriched",
  "Rice, brown, long-grain, raw",
  "Wheat flour, whole-grain",
  "Wheat flour, white, all-purpose, enriched, bleached",
  "Oats",
  "Quinoa, uncooked",
  "Pasta, dry, unenriched",
  "Bread, whole-wheat, commercially prepared",
  "Bread, white, commercially prepared (includes soft bread crumbs)",
  "Barley, pearled, raw",
  "Millet, raw",
  "Buckwheat",
  "Cornmeal, degermed, enriched, yellow",
  "Couscous, dry",
  "Noodles, egg, dry, unenriched",
  "Tortillas, ready-to-bake or -fry, flour",
  // Legumes
  "Lentils, raw",
  "Chickpeas (garbanzo beans, bengal gram), mature seeds, raw",
  "Beans, kidney, all types, mature seeds, raw",
  "Beans, black, mature seeds, raw",
  "Beans, pinto, mature seeds, raw",
  "Soybeans, mature seeds, raw",
  "Peanuts, all types, raw",
  "Peas, split, mature seeds, cooked, boiled, without salt",
  "Mung beans, mature seeds, raw",
  "Beans, adzuki, mature seeds, raw",
  "Lima beans, large, mature seeds, raw",
  "Beans, navy, mature seeds, raw",
  // Nuts and seeds
  "Nuts, almonds",
  "Nuts, walnuts, english",
  "Nuts, cashew nuts, raw",
  "Nuts, pistachio nuts, raw",
  "Nuts, pecans",
  "Nuts, hazelnuts or filberts",
  "Seeds, sunflower seed kernels, dried",
  "Seeds, pumpkin and squash seed kernels, dried",
  "Seeds, sesame seeds, whole, dried",
  "Seeds, chia seeds, dried",
  "Seeds, flaxseed",
  // Dairy and eggs
  "Milk, whole, 3.25% milkfat, with added vitamin D",
  "Milk, nonfat, fluid, with added vitamin A and vitamin D (fat free or skim)",
  "Yogurt, plain, whole milk",
  "Yogurt, plain, skim milk",
  "Cheese, cheddar",
  "Cheese, mozzarella, whole milk",
  "Cheese, parmesan, hard",
  "Butter, salted",
  "Cream, heavy",
  "Egg, whole, raw, fresh",
  "Egg, white, raw, fresh",
  "Egg, yolk, raw, fresh",
  // Meat and poultry
  "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw",
  "Chicken, broilers or fryers, thigh, meat and skin, raw",
  "Chicken, broilers or fryers, meat and skin, raw",
  "Beef, ground, 85% lean meat / 15% fat, raw",
  "Beef, top sirloin steak, raw",
  "Beef, chuck, arm pot roast, separable lean and fat, trimmed to 1/8\" fat, choice, raw",
  "Pork, fresh, loin, whole, separable lean and fat, raw",
  "Pork, fresh, loin, blade (chops or roasts), boneless, separable lean and fat only, raw",
  "Bacon, pre-sliced, reduced/low sodium, unprepared",
  "Ham, sliced, regular (approximately 11% fat)",
  "Turkey, whole, meat and skin, raw",
  "Lamb, ground, raw",
  "Duck, domesticated, meat and skin, raw",
  // Fish and shellfish
  "Fish, salmon, Atlantic, farmed, raw",
  "Fish, tuna, yellowfin, fresh, cooked, dry heat",
  "Crustaceans, shrimp, raw",
  "Fish, cod, Atlantic, raw",
  "Fish, tilapia, raw",
  "Fish, sardine, Atlantic, canned in oil, drained solids with bone",
  "Fish, mackerel, Atlantic, raw",
  "Fish, trout, rainbow, farmed, raw",
  "Crustaceans, crab, blue, raw",
  "Mollusks, oyster, eastern, wild, raw",
  // Oils
  "Oil, olive, salad or cooking",
  "Oil, canola",
  "Oil, coconut",
  "Oil, sunflower, high oleic (70% and over)",
  "Oil, vegetable, soybean, refined",
  // Spices and herbs
  "Spices, pepper, black",
  "Spices, cinnamon, ground",
  "Spices, turmeric, ground",
  "Spices, cumin seed",
  "Spices, coriander seed",
  "Spices, chili powder",
  "Salt, table",
  "Basil, fresh",
  "Parsley, fresh",
  "Peppermint, fresh",
  // Beverages
  "Beverages, coffee, brewed, prepared with tap water",
  "Beverages, tea, green, brewed, regular",
  "Orange juice, raw",
  "Apple juice, canned or bottled, unsweetened, without added ascorbic acid",
  "Beverages, carbonated, cola, fast-food cola",
  "Alcoholic beverage, beer, regular, all",
  "Alcoholic beverage, wine, table, red",
  // Sweets
  "Sugars, granulated",
  "Honey",
  "Chocolate, dark, 70-85% cacao solids",
  "Syrups, maple",
  // Soy and fermented
  "Tofu, firm, prepared with calcium sulfate and magnesium chloride (nigari)",
  "Tempeh",
  "Soy milk, unsweetened, plain, shelf stable",
  "Miso",
];

const byName = new Map();
for (const food of snapshot.foods) {
  byName.set(food.name.trim().toLowerCase(), food);
}

const picked = [];
const seen = new Set();
const misses = [];

for (const wanted of PICKS) {
  const key = wanted.trim().toLowerCase();
  let food = byName.get(key);
  if (!food) {
    food = snapshot.foods.find((row) => row.name.toLowerCase().startsWith(key));
  }
  if (!food) {
    misses.push(wanted);
    continue;
  }
  if (seen.has(food.fdcId)) continue;
  seen.add(food.fdcId);
  picked.push(food);
}

if (picked.length < 100 || picked.length > 200) {
  throw new Error(`Starter pack must contain 100–200 foods, got ${picked.length}.`);
}

const pack = {
  id: "usda-starter-pack",
  version: "1",
  attribution:
    `USDA FoodData Central starter pack (${picked.length} foods). ` +
    "Source: USDA Foundation and SR Legacy public-domain data.",
  sources: [
    {
      name: "USDA FoodData Central",
      release: "Foundation + SR Legacy",
      url: "https://fdc.nal.usda.gov/download-datasets.html",
    },
    ...snapshot.sources.filter((source) => source.name !== "Curated household staples"),
  ],
  foods: picked.map((food) => ({
    fdcId: food.fdcId,
    name: food.name,
    category: food.category,
    dataType: food.dataType,
    published: food.published,
    nutrients: food.nutrients,
    portions: food.portions,
  })),
};

writeFileSync("src/lib/data/starter-foods.json", JSON.stringify(pack, null, 2) + "\n");
console.log(`Wrote ${picked.length} foods to src/lib/data/starter-foods.json`);
if (misses.length) console.log(`Misses (${misses.length}): ${misses.join(" | ")}`);
