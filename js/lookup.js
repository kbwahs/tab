// Barcode -> product, from free databases. Missing numbers stay null.
'use strict';

const Lookup = (() => {
  const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };
  const tidy = (n) => (n === null ? null : Math.round(n * 10) / 10);
  const scale = (set, factor) => Object.fromEntries(
    NUTRIENTS.map((k) => [k, set[k] === null ? null : tidy(set[k] * factor)]),
  );
  const hasAny = (set) => !!set && NUTRIENTS.some((k) => set[k] !== null);
  const usable = (set) => !!set && ['kcal', 'protein', 'carbs', 'fat'].some((k) => set[k] !== null);

  // A short UPC-E code is a compressed 12-digit UPC-A code.
  function expandUpcE(code) {
    if (code.length !== 8) return code;
    const [system, a, b, c, d, e, last, check] = code;
    let body;
    if (last <= '2') body = a + b + last + '0000' + c + d + e;
    else if (last === '3') body = a + b + c + '00000' + d + e;
    else if (last === '4') body = a + b + c + d + '00000' + e;
    else body = a + b + c + d + e + '0000' + last;
    return system + body + check;
  }

  async function getJson(url) {
    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(12000) });
    } catch {
      throw new Error('Could not reach the food database. Check your internet and try again.');
    }
    if (response.status === 404) return null;
    if (response.status === 429) throw new Error('The food database is busy. Wait a minute and try again.');
    if (response.status === 403) throw new Error('The USDA key was not accepted. Check it in Setup.');
    if (!response.ok) throw new Error(`The food database had a problem (${response.status}). Try again.`);
    return response.json();
  }

  async function openFoodFacts(code) {
    const fields = 'product_name,brands,serving_size,serving_quantity,nutriments';
    const json = await getJson(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`);
    if (!json || json.status !== 1 || !json.product) return null;
    const p = json.product;
    const n = p.nutriments || {};

    const read = (suffix) => {
      const get = (key) => num(n[`${key}_${suffix}`]);
      const kj = get('energy-kj');
      const sodium = get('sodium'); // grams
      return {
        kcal: tidy(get('energy-kcal') ?? (kj === null ? null : kj / 4.184)),
        protein: tidy(get('proteins')),
        carbs: tidy(get('carbohydrates')),
        fat: tidy(get('fat')),
        fiber: tidy(get('fiber')),
        sugar: tidy(get('sugars')),
        sodium: sodium === null ? null : Math.round(sodium * 1000),
      };
    };

    const per100 = read('100g');
    const grams = num(p.serving_quantity) || null;
    let perServing = read('serving');
    if (!hasAny(perServing) && grams && hasAny(per100)) perServing = scale(per100, grams / 100);

    return {
      code,
      name: String(p.product_name || 'Unnamed product'),
      brand: String(p.brands || '').split(',')[0].trim(),
      source: 'Open Food Facts',
      servingLabel: String(p.serving_size || (grams ? `${grams} g` : '1 serving')),
      servingGrams: grams,
      per100: hasAny(per100) ? per100 : null,
      perServing: hasAny(perServing) ? perServing : null,
    };
  }

  async function usda(code, key) {
    const gtin = code.padStart(14, '0');
    const json = await getJson('https://api.nal.usda.gov/fdc/v1/foods/search?dataType=Branded&pageSize=10'
      + `&query=${gtin}&api_key=${encodeURIComponent(key)}`);
    const trim = (c) => String(c || '').replace(/^0+/, '');
    const food = json?.foods?.find((f) => trim(f.gtinUpc) === trim(code));
    if (!food) return null;

    return branded(food, code);
  }

  function branded(food, code) {
    // Search results list branded foods per 100 g or 100 ml.
    const get = (id) => num(food.foodNutrients?.find((x) => x.nutrientId === id)?.value);
    const per100 = {
      kcal: get(1008), protein: get(1003), carbs: get(1005), fat: get(1004),
      fiber: get(1079), sugar: get(2000), sodium: get(1093),
    };
    const unit = String(food.servingSizeUnit || '').toLowerCase();
    const metric = ['g', 'grm', 'ml', 'mlt'].includes(unit);
    const grams = metric ? num(food.servingSize) || null : null;
    const size = grams ? `${grams} ${unit.startsWith('m') ? 'ml' : 'g'}` : '';
    const household = String(food.householdServingFullText || '');

    return {
      code,
      name: String(food.description || 'Unnamed product'),
      brand: String(food.brandName || food.brandOwner || ''),
      source: 'USDA FoodData Central',
      servingLabel: household && size ? `${household} (${size})` : household || size || '1 serving',
      servingGrams: grams,
      solid: !!grams && unit.startsWith('g'),
      per100: hasAny(per100) ? per100 : null,
      perServing: grams && hasAny(per100) ? scale(per100, grams / 100) : null,
    };
  }

  // Database names are often ALL CAPS.
  const calm = (s) => (s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(/-])[a-z]/g, (c) => c.toUpperCase()) : s);

  // Packaged products by product or brand name. One row per barcode.
  async function searchBrands(name, key) {
    const json = await getJson('https://api.nal.usda.gov/fdc/v1/foods/search?dataType=Branded'
      + `&pageSize=40&requireAllWords=true&query=${encodeURIComponent(name)}&api_key=${encodeURIComponent(key)}`);
    const seen = new Set();
    return (json?.foods || []).map((food) => {
      const digits = String(food.gtinUpc || '').replace(/\D/g, '').replace(/^0+/, '');
      const code = digits.length >= 6 && digits.length <= 14 ? digits.padStart(12, '0') : `usda-${food.fdcId}`;
      const product = branded(food, code);
      return { ...product, name: calm(product.name), brand: calm(product.brand) };
    }).filter((p) => complete(p) && !seen.has(p.code) && seen.add(p.code));
  }

  // Basic foods and brand-name products together; one list failing still shows the other.
  async function search(name, key) {
    const [basic, brands] = await Promise.allSettled([searchBasic(name, key), searchBrands(name, key)]);
    if (basic.status === 'rejected' && brands.status === 'rejected') throw basic.reason;
    return { basic: basic.value || [], brands: brands.value || [], partial: basic.status !== brands.status };
  }

  // Generic foods (fruit, meat, vegetables), listed per 100 g.
  async function searchBasic(name, key) {
    const json = await getJson('https://api.nal.usda.gov/fdc/v1/foods/search?dataType=Foundation,SR%20Legacy'
      + `&pageSize=25&requireAllWords=true&query=${encodeURIComponent(name)}&api_key=${encodeURIComponent(key)}`);
    return (json?.foods || []).map((food) => {
      const get = (...ids) => {
        for (const id of ids) {
          const value = num(food.foodNutrients?.find((x) => x.nutrientId === id)?.value);
          if (value !== null) return value;
        }
        return null;
      };
      const per100 = {
        kcal: get(1008, 2048, 2047), protein: get(1003), carbs: get(1005), fat: get(1004),
        fiber: get(1079), sugar: get(2000, 1063), sodium: get(1093),
      };
      return {
        code: `usda-${food.fdcId}`, name: String(food.description || 'Unnamed food'), brand: '',
        source: 'USDA FoodData Central', servingLabel: '100 g', servingGrams: null,
        per100, perServing: null, solid: true,
      };
    }).filter((food) => usable(food.per100))
      // Plain raw foods first, baby food last.
      .sort((a, b) => rank(a) - rank(b));
  }

  function rank(food) {
    if (/^babyfood/i.test(food.name)) return 2;
    return /\braw\b/i.test(food.name) ? 0 : 1;
  }

  const complete = (p) => !!p && (usable(p.perServing) || usable(p.per100));

  // Resolves to a product (which may lack nutrition numbers), or null if unknown.
  async function find(code) {
    let first = null;
    let failure = null;
    try { first = await openFoodFacts(code); } catch (error) { failure = error; }
    if (complete(first)) return first;

    const key = Store.usdaKey();
    if (key) {
      try {
        const second = await usda(code, key);
        if (complete(second)) return second;
      } catch (error) {
        failure ||= error;
      }
    }
    if (failure) throw failure;
    return first;
  }

  return { find, search, expandUpcE, complete, scale };
})();
