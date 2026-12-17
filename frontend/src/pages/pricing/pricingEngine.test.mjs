import assert from 'node:assert/strict';
import { DEFAULT_PRICING_CONFIG, DEFAULT_CATEGORIES } from './pricingDefaults.js';
import {
  roundDisplayPrice,
  calculateTargetPrice,
  checkSellingPrice,
  calculateDeliveryMenu,
  calculateRetailEntry,
  runBuiltInSanityTests,
} from './pricingEngine.js';

const near = (actual, expected, label, tol = 0.01) => {
  const diff = Math.abs(actual - expected);
  assert.ok(
    diff <= tol,
    `${label}: expected ${expected}, got ${actual} (diff=${diff.toFixed(4)} > ${tol})`,
  );
};

const plById = Object.fromEntries(DEFAULT_PRICING_CONFIG.platforms.map((p) => [p.id, p]));
const rules = DEFAULT_PRICING_CONFIG.formula_rules;

// Case 1: TikTok C=135, ad=10%, margin=15%
{
  const r = calculateTargetPrice(plById.tiktok_shop, { cost: 135, adPct: 10, marginPct: 15, roundingMode: 'nine' }, rules);
  assert.equal(r.ok, true);
  near(r.rawPrice, 256.45, 'Case 1 rawPrice');
  assert.equal(r.displayPrice, 259, 'Case 1 rounded 259');
  near(r.breakdown.totalFeeBaht, 57.89, 'Case 1 fee at 259');
  near(r.breakdown.netProfit, 40.21, 'Case 1 profit at 259');
}

// Case 2: Shopee C=135, ad=10%, margin=15%
{
  const r = calculateTargetPrice(plById.shopee, { cost: 135, adPct: 10, marginPct: 15, roundingMode: 'nine' }, rules);
  assert.equal(r.ok, true);
  near(r.rawPrice, 244.12, 'Case 2 rawPrice');
  assert.equal(r.displayPrice, 249, 'Case 2 rounded 249');
  near(r.breakdown.totalFeeBaht, 49.03, 'Case 2 fee at 249');
  near(r.breakdown.netProfit, 40.07, 'Case 2 profit at 249');
}

// Case 3: Lazada C=135, ad=10%, margin=15%
{
  const r = calculateTargetPrice(plById.lazada, { cost: 135, adPct: 10, marginPct: 15, roundingMode: 'nine' }, rules);
  assert.equal(r.ok, true);
  near(r.rawPrice, 242.20, 'Case 3 rawPrice');
  assert.equal(r.displayPrice, 249, 'Case 3 rounded 249');
  near(r.breakdown.totalFeeBaht, 47.96, 'Case 3 fee at 249');
  near(r.breakdown.netProfit, 41.14, 'Case 3 profit at 249');
}

// Case 4: Own Page C=135, ad=10%, margin=15%
{
  const r = calculateTargetPrice(plById.own_page, { cost: 135, adPct: 10, marginPct: 15, roundingMode: 'none' }, rules);
  assert.equal(r.ok, true);
  near(r.rawPrice, 180.00, 'Case 4 own_page');
}

// Case 5: 7-Eleven GP=35%, margin=15%, no ad, entry=750,000, C=135
{
  const r = calculateRetailEntry(plById.seven_eleven, { cost: 135, gpPct: 35, marginPct: 15, adPct: 0, entryFeeBaht: 750000, roundingMode: 'none' }, rules);
  assert.equal(r.ok, true);
  near(r.displayPrice, 270.00, 'Case 5 price');
  near(r.profitPerUnit, 40.50, 'Case 5 profit/unit');
  assert.equal(r.paybackUnits, 18519, 'Case 5 payback units');
}

// Case 6: TikTok check price 125, cost 100, no ad -> fee 28.49, loss -3.49
{
  const r = checkSellingPrice(plById.tiktok_shop, { sellingPrice: 125, cost: 100, adPct: 0 }, rules);
  near(r.totalFeeBaht, 28.49, 'Case 6 fee');
  near(r.netProfit, -3.49, 'Case 6 loss');
  assert.equal(r.isLoss, true);
}

// Case 7: TikTok P=259, cost 135 -> maxAd 66.11, ROAS 3.92
{
  const r = checkSellingPrice(plById.tiktok_shop, { sellingPrice: 259, cost: 135, adPct: 0 }, rules);
  near(r.maxAdBaht, 66.11, 'Case 7 maxAdBaht');
  near(r.breakEvenRoas, 3.92, 'Case 7 breakEvenRoas');
}

// Case 8: TikTok list=259, discount=10%, ad=10%, cost=135 -> pays 233.10, profit 22.58
{
  const r = checkSellingPrice(plById.tiktok_shop, { listPrice: 259, discountPct: 10, cost: 135, adPct: 10 }, rules);
  near(r.customerPays, 233.10, 'Case 8 customerPays');
  near(r.netProfit, 22.58, 'Case 8 netProfit');
}

// Case 9: TikTok P=39, cost=15, no ad -> fee 9.63, profit 14.37
{
  const r = checkSellingPrice(plById.tiktok_shop, { sellingPrice: 39, cost: 15, adPct: 0 }, rules);
  near(r.totalFeeBaht, 9.63, 'Case 9 fee');
  near(r.netProfit, 14.37, 'Case 9 netProfit');
}

// Case 10: TikTok cost=3000, ad=10%, margin=15% (hits 199 cap) -> 5238.29 NOT 5655.99
{
  const r = calculateTargetPrice(plById.tiktok_shop, { cost: 3000, adPct: 10, marginPct: 15, roundingMode: 'none' }, rules);
  assert.equal(r.ok, true);
  near(r.rawPrice, 5238.29, 'Case 10 capped rawPrice');
  assert.ok(r.cappedComponentIds.includes('growth_support'));
}

// Case 11: TikTok P=5000, cost=3000, no ad -> fee 895.57, profit 1104.43
{
  const r = checkSellingPrice(plById.tiktok_shop, { sellingPrice: 5000, cost: 3000, adPct: 0 }, rules);
  near(r.totalFeeBaht, 895.57, 'Case 11 fee');
  near(r.netProfit, 1104.43, 'Case 11 profit');
}

// Case 12: Case 1 + shipping S=40
{
  const rTT = calculateTargetPrice(plById.tiktok_shop, { cost: 135, adPct: 10, marginPct: 15, shippingPaidByCustomer: 40, roundingMode: 'none' }, rules);
  const rSP = calculateTargetPrice(plById.shopee, { cost: 135, adPct: 10, marginPct: 15, shippingPaidByCustomer: 40, roundingMode: 'none' }, rules);
  const rLZ = calculateTargetPrice(plById.lazada, { cost: 135, adPct: 10, marginPct: 15, shippingPaidByCustomer: 40, roundingMode: 'none' }, rules);
  near(rTT.rawPrice, 258.87, 'Case 12 TikTok');
  near(rSP.rawPrice, 246.42, 'Case 12 Shopee');
  near(rLZ.rawPrice, 244.50, 'Case 12 Lazada');
}

// Case 13: Shopee + ร้านโค้ดคุ้ม 8.56%
{
  const r = calculateTargetPrice(plById.shopee, { cost: 135, adPct: 10, marginPct: 15, addons: { code_xtra: 8.56 }, roundingMode: 'none' }, rules);
  near(r.rawPrice, 288.41, 'Case 13 Shopee Code Xtra');
}

// Case 14: Lazada + แพ็กเกจพรีเมียม 8.56%
{
  const r = calculateTargetPrice(plById.lazada, { cost: 135, adPct: 10, marginPct: 15, addons: { premium_pkg: 8.56 }, roundingMode: 'none' }, rules);
  near(r.rawPrice, 286.14, 'Case 14 Lazada Premium');
}

// Case 15: TikTok markup 25% of cost (C=135 -> profit=33.75), ad=10%
{
  const r = calculateTargetPrice(plById.tiktok_shop, { cost: 135, adPct: 10, profitMode: 'markup_cost', markupPct: 25, roundingMode: 'none' }, rules);
  near(r.rawPrice, 249.52, 'Case 15 markup 25% of cost');
}

// Case 16: Delivery GP=30%, store=60, cost=25, box=5 -> profit 10.74, match price 95.73
{
  const r = calculateDeliveryMenu(plById.grabfood, { gpPct: 30, storePrice: 60, foodCost: 25, boxCost: 5 }, rules);
  near(r.appProfitAtStorePrice, 10.74, 'Case 16 app profit at store price');
  near(r.appPriceRaw, 95.73, 'Case 16 match store profit price');
}

// Case 17: TikTok VAT registered, C=135 NO tax invoice, ad=10%, margin=15% of ex-VAT revenue
{
  const r = calculateTargetPrice(plById.tiktok_shop, {
    cost: 135,
    adPct: 10,
    marginPct: 15,
    vatRegistered: true,
    costHasTaxInvoice: false,
    roundingMode: 'none',
  }, rules);
  near(r.rawPrice, 274.26, 'Case 17 VAT mode');
}

// Case 18: TikTok ad=40%, margin=40% -> denom <= 0 -> error message
{
  const r = calculateTargetPrice(plById.tiktok_shop, { cost: 135, adPct: 40, marginPct: 40 }, rules);
  assert.equal(r.ok, false);
  assert.equal(r.error, rules.denominator_error_msg);
}

// Round-trip tests across all channels, all 15 categories, above-cap, S=40, VAT mode
for (const pl of DEFAULT_PRICING_CONFIG.platforms) {
  if (pl.formula_type !== 'marketplace') continue;
  for (const cat of DEFAULT_CATEGORIES) {
    for (const cfg of [
      { cost: 135, adPct: 10, marginPct: 15, shippingPaidByCustomer: 0, vatRegistered: false },
      { cost: 3000, adPct: 8, marginPct: 18, shippingPaidByCustomer: 40, vatRegistered: false },
      { cost: 500, adPct: 12, marginPct: 15, shippingPaidByCustomer: 0, vatRegistered: true, costHasTaxInvoice: false },
    ]) {
      const fwd = calculateTargetPrice(pl, { ...cfg, categoryId: cat.id, roundingMode: 'none' }, rules);
      assert.equal(fwd.ok, true, `Round-trip forward failed ${pl.id}/${cat.id}`);
      const back = checkSellingPrice(pl, { ...cfg, categoryId: cat.id, sellingPrice: fwd.rawPrice }, rules);
      near(back.marginPct, cfg.marginPct, `Round-trip ${pl.id}/${cat.id}/C=${cfg.cost}/VAT=${cfg.vatRegistered}`, 0.01);
    }
  }
}

// Rounding edge cases + MoC expiry auto-hide check
assert.equal(roundDisplayPrice(256.45, 'nine', 9), 259);
assert.equal(roundDisplayPrice(249.00, 'nine', 9), 249);
assert.equal(roundDisplayPrice(249.01, 'nine', 9), 259);
assert.equal(roundDisplayPrice(240.01, 'ceil_baht'), 241);

const expiredMoc = calculateTargetPrice(
  plById.tiktok_shop,
  { cost: 135, adPct: 10, marginPct: 15, mocPromo: true, roundingMode: 'none' },
  rules,
  '2027-06-01',
);
assert.equal(expiredMoc.isPromoEstimate, false, 'MoC promo must expire after 2027-05-31');

const activeMoc = calculateTargetPrice(
  plById.tiktok_shop,
  { cost: 135, adPct: 10, marginPct: 15, mocPromo: true, roundingMode: 'none' },
  rules,
  '2026-12-17',
);
assert.equal(activeMoc.isPromoEstimate, true, 'MoC promo active on 2026-12-17');

// Retail Discount Store & Wholesale spot checks (Makro GP 18%, Lotus's GP 28%)
{
  const rMakro = calculateRetailEntry(plById.makro, { cost: 135, gpPct: 18, marginPct: 15, entryFeeBaht: 150000, roundingMode: 'none' }, rules);
  assert.equal(rMakro.ok, true);
  near(rMakro.displayPrice, 201.49, 'Makro GP 18% price');
  const rLotuss = calculateRetailEntry(plById.lotuss, { cost: 135, gpPct: 28, marginPct: 15, entryFeeBaht: 250000, roundingMode: 'none' }, rules);
  assert.equal(rLotuss.ok, true);
  near(rLotuss.displayPrice, 236.84, 'Lotus GP 28% price');
}

const sanity = runBuiltInSanityTests(DEFAULT_PRICING_CONFIG);
assert.equal(sanity.allPassed, true);
assert.equal(sanity.total, 18);

console.log('ALL_18_PRICING_TESTS_AND_ROUNDTRIP_PASSED', { platformsChecked: sanity.total });
