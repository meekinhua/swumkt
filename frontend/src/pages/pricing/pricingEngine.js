// Pure client-side pricing & margin calculation engine ("ตั้งราคา น่าทำไหม").
// Zero React/DOM dependencies — safe to import in browser and run directly in Node tests.
import { DEFAULT_PRICING_CONFIG } from './pricingDefaults.js';

const toNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function todayIsoDate(now = new Date()) {
  if (typeof now === 'string') return now.slice(0, 10);
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isDateActive(effectiveFrom, effectiveTo, asOfDate = todayIsoDate()) {
  const day = todayIsoDate(asOfDate);
  if (effectiveFrom && day < String(effectiveFrom).slice(0, 10)) return false;
  if (effectiveTo && day > String(effectiveTo).slice(0, 10)) return false;
  return true;
}

/**
 * Display rounding:
 * - "none": exact 2-decimal precision
 * - "ceil_baht": next whole baht
 * - "nine": next integer ending in `digit` (default 9, e.g., 256.45 -> 259, 249.00 -> 249, 249.01 -> 259)
 */
export function roundDisplayPrice(price, mode = 'nine', digit = 9) {
  const p = toNum(price, 0);
  if (p <= 0) return 0;
  if (mode === 'none') return Math.round(p * 100) / 100;
  const ceiled = Math.ceil(p - 1e-9);
  if (mode === 'ceil_baht') return ceiled;
  const targetDigit = Math.max(0, Math.min(9, Math.floor(toNum(digit, 9))));
  const rem = ((ceiled % 10) + 10) % 10;
  const add = (targetDigit - rem + 10) % 10;
  return ceiled + add;
}

/**
 * Resolve the effective fee profile for a given platform + category + seller toggles on `asOfDate`.
 * Supports scheduled future overrides (`scheduled_rates`) and admin-edited `fee_components`.
 */
export function resolvePlatformFeeProfile(
  platform,
  categoryId = 'general',
  options = {},
  formulaRules = DEFAULT_PRICING_CONFIG.formula_rules,
  asOfDate = todayIsoDate(),
) {
  const rules = { ...DEFAULT_PRICING_CONFIG.formula_rules, ...(formulaRules || {}) };
  const day = todayIsoDate(asOfDate);
  const sellerType = platform.supports_mall && options.sellerType === 'mall' ? 'mall' : 'nonmall';

  // Pick commission map + latest active scheduled rate override if effective_from <= today
  let commMap = (platform.commission && platform.commission[sellerType])
    || (platform.commission && platform.commission.nonmall)
    || {};
  let activeComponents = Array.isArray(platform.fee_components) ? platform.fee_components : [];

  if (Array.isArray(platform.scheduled_rates) && platform.scheduled_rates.length > 0) {
    const activeFuture = platform.scheduled_rates
      .filter((sr) => isDateActive(sr.effective_from, sr.effective_to, day))
      .sort((a, b) => String(a.effective_from || '').localeCompare(String(b.effective_from || '')));
    if (activeFuture.length > 0) {
      const latest = activeFuture[activeFuture.length - 1];
      if (latest.commission && (latest.commission[sellerType] || latest.commission.nonmall)) {
        commMap = latest.commission[sellerType] || latest.commission.nonmall;
      }
      if (Array.isArray(latest.fee_components)) {
        activeComponents = latest.fee_components;
      }
    }
  }

  let commissionPct = toNum(commMap[categoryId] ?? commMap.general ?? 0, 0);
  const itemsPerOrder = Math.max(1, toNum(options.itemsPerOrder, 1));
  const selectedAddons = options.addons || {};
  const perOrderFixedLines = [];
  const percentItems = [];

  // Shopee micro-seller relief (< 10k THB / 30d -> 0.5-1.5% discount)
  let commissionDiscountPct = 0;
  if (platform.id === 'shopee' && options.shopeeUnder10k) {
    commissionDiscountPct = Math.min(
      commissionPct,
      toNum(options.shopeeUnder10kDiscountPct ?? rules.shopee_micro?.rev_under_10k_commission_discount_pct, 1.0),
    );
  }
  const effectiveCommissionPct = Math.max(0, commissionPct - commissionDiscountPct);
  if (effectiveCommissionPct > 0 || platform.group === 'marketplace') {
    percentItems.push({
      id: 'commission',
      label: sellerType === 'mall' ? 'ค่าคอมมิชชัน (Mall)' : 'ค่าคอมมิชชัน',
      ratePct: effectiveCommissionPct,
      rate: effectiveCommissionPct / 100,
      base: 'price_after_seller_discount',
      capBaht: null,
      optional: false,
      note: commissionDiscountPct > 0 ? `หักลดร้านยอดไม่เกิน 10,000 บ. (-${commissionDiscountPct.toFixed(2)}%)` : null,
    });
  }

  // Fee components configured on the platform (growth_support, transaction, order_processing, custom fees)
  for (const comp of activeComponents) {
    if (!isDateActive(comp.effective_from, comp.effective_to, day)) continue;
    const kind = comp.kind || 'percent';

    if (kind === 'per_order_baht') {
      let rawFixed = toNum(comp.value, 0);
      let waivedNote = null;
      if (
        platform.id === 'tiktok_shop'
        && comp.id === 'order_processing'
        && options.tiktokOrders1To100
        && rules.tiktok_micro?.orders_1_100_waive_fixed !== false
      ) {
        rawFixed = 0;
        waivedNote = 'ยกเว้นร้าน 1–100 ออร์เดอร์/30 วัน';
      }
      const perItem = rawFixed / itemsPerOrder;
      perOrderFixedLines.push({
        id: comp.id,
        label: comp.label || 'ค่าบริการต่อออร์เดอร์',
        rawOrderBaht: rawFixed,
        amountBaht: perItem,
        note: waivedNote || (itemsPerOrder > 1 ? `(${rawFixed.toFixed(2)} ÷ ${itemsPerOrder} ชิ้น)` : null),
      });
      continue;
    }

    if (kind === 'one_time_baht') {
      continue;
    }

    // Percent component
    let pct = toNum(comp.category_overrides?.[categoryId] ?? comp.value, 0);
    let note = null;
    if (platform.id === 'tiktok_shop' && comp.id === 'growth_support') {
      if (options.tiktokNewShop30d && rules.tiktok_micro?.new_shop_30d_waive_growth !== false) {
        pct = 0;
        note = 'ร้านใหม่ 30 วันแรก: ยกเว้นค่าเติบโต';
      } else if (options.tiktokUnder10k) {
        const disc = toNum(rules.tiktok_micro?.rev_under_10k_growth_discount_pct, 0.54);
        pct = Math.max(0, pct - disc);
        note = `ยอดต่ำกว่า 10,000 บ./30 วัน (-${disc.toFixed(2)}%)`;
      }
    }

    percentItems.push({
      id: comp.id,
      label: comp.label || comp.id,
      ratePct: pct,
      rate: pct / 100,
      base: comp.base || 'price_after_seller_discount',
      capBaht: comp.cap_baht != null && Number(comp.cap_baht) > 0 ? Number(comp.cap_baht) : null,
      optional: Boolean(comp.optional),
      note,
    });
  }

  // Optional add-ons (Shopee ร้านโค้ดคุ้ม / ผ่อนบัตร, Lazada แพ็กเกจพรีเมียม, Own Page COD / Gateway)
  for (const addon of platform.addons || []) {
    const val = toNum(selectedAddons[addon.id] ?? addon.default_value ?? 0, 0);
    if (val <= 0) continue;
    if (addon.type === 'custom_baht') {
      perOrderFixedLines.push({
        id: addon.id,
        label: addon.label,
        rawOrderBaht: val,
        amountBaht: val / itemsPerOrder,
        optional: true,
        note: itemsPerOrder > 1 ? `(${val.toFixed(2)} ÷ ${itemsPerOrder} ชิ้น)` : null,
      });
    } else {
      percentItems.push({
        id: addon.id,
        label: addon.label,
        ratePct: val,
        rate: val / 100,
        base: addon.base || 'price_after_seller_discount',
        capBaht: addon.cap_baht != null && Number(addon.cap_baht) > 0 ? Number(addon.cap_baht) : null,
        optional: true,
        note: 'โปรแกรมเสริมที่เลือก',
      });
    }
  }

  // MoC fee reduction promo (1 Dec 2026 - 31 May 2027), OFF by default and disappears after effective_to
  let isPromoEstimate = false;
  let promoCapAppliedPct = null;
  const moc = rules.moc_promo || {};
  const mocActiveWindow = isDateActive(moc.effective_from, moc.effective_to, day);
  const mocEligibleCategory = !(moc.excluded_categories || []).includes(categoryId);
  const mocCapPct = toNum(moc.caps_pct?.[platform.id], 0);

  if (options.mocPromo && mocActiveWindow && mocEligibleCategory && mocCapPct > 0) {
    const coreItems = percentItems.filter((it) => !it.optional);
    const coreSumPct = coreItems.reduce((acc, it) => acc + it.ratePct, 0);
    if (coreSumPct > mocCapPct) {
      const ratio = mocCapPct / coreSumPct;
      for (const it of coreItems) {
        it.ratePct = it.ratePct * ratio;
        it.rate = it.ratePct / 100;
        it.note = `ประมาณการลดเพดาน ก.พาณิชย์ (≤ ${mocCapPct.toFixed(2)}%)`;
      }
      isPromoEstimate = true;
      promoCapAppliedPct = mocCapPct;
    }
  }

  const fixedPerItemBaht = perOrderFixedLines.reduce((acc, x) => acc + x.amountBaht, 0);
  const shippingRate = percentItems
    .filter((it) => it.base === 'customer_payment_plus_platform_discount')
    .reduce((acc, it) => acc + it.rate, 0);

  return {
    sellerType,
    categoryId,
    percentItems,
    perOrderFixedLines,
    fixedPerItemBaht,
    shippingRate,
    isPromoEstimate,
    promoCapAppliedPct,
    mocActiveWindow,
    mocEligibleCategory,
  };
}

/**
 * Check profitability, itemized deductions, max ad budget & break-even ROAS for a given selling price.
 */
export function checkSellingPrice(
  platform,
  input = {},
  formulaRules = DEFAULT_PRICING_CONFIG.formula_rules,
  asOfDate = todayIsoDate(),
) {
  const rules = { ...DEFAULT_PRICING_CONFIG.formula_rules, ...(formulaRules || {}) };
  const vatRate = toNum(rules.vat_rate, 0.07);
  const categoryId = input.categoryId || 'general';
  const cost = Math.max(0, toNum(input.cost, 0));
  const adPct = Math.max(0, toNum(input.adPct, 0));
  const a = adPct / 100;
  const shippingS = Math.max(0, toNum(input.shippingPaidByCustomer, 0));
  const vatRegistered = Boolean(input.vatRegistered);
  const costHasTaxInvoice = Boolean(input.costHasTaxInvoice);
  const d = Math.max(0, Math.min(0.99, toNum(input.discountPct, 0) / 100));

  let P = Math.max(0, toNum(input.sellingPrice, 0));
  let listPrice = P;
  if (input.listPrice != null && Number(input.listPrice) > 0) {
    listPrice = Number(input.listPrice);
    P = listPrice * (1 - d);
  } else if (d > 0) {
    listPrice = P / (1 - d);
  }

  // Delivery shortcut when checked directly via checkSellingPrice
  if (platform.formula_type === 'delivery_gp_vat') {
    const gpPct = toNum(input.gpPct ?? platform.gp_pct_default, 30);
    const gpWithVat = (gpPct / 100) * (1 + vatRate);
    const feeBaht = P * gpWithVat;
    const adBaht = P * a;
    const netProfit = P - cost - feeBaht - adBaht;
    const maxAdBaht = P - cost - feeBaht;
    return {
      ok: true,
      customerPays: P,
      listPrice,
      lines: [
        {
          id: 'gp',
          label: `ค่า GP ${gpPct}% (+VAT 7% = ${(gpWithVat * 100).toFixed(2)}%)`,
          ratePct: gpWithVat * 100,
          amountBaht: feeBaht,
          capped: false,
        },
      ],
      totalFeeBaht: feeBaht,
      adBaht,
      costEffective: cost,
      revenueNet: P,
      netProfit,
      marginPct: P > 0 ? (netProfit / P) * 100 : 0,
      isLoss: netProfit < -1e-6,
      maxAdBaht,
      breakEvenRoas: maxAdBaht > 0 ? P / maxAdBaht : null,
      isPromoEstimate: false,
      confidence: platform.confidence || 'press',
    };
  }

  // Retail GP shortcut
  if (platform.formula_type === 'retail_gp_entry') {
    const gpPct = toNum(input.gpPct ?? platform.gp_pct_default, 35);
    const gp = gpPct / 100;
    const feeBaht = P * gp;
    const adBaht = P * a;
    const netProfit = P - cost - feeBaht - adBaht;
    const maxAdBaht = P - cost - feeBaht;
    return {
      ok: true,
      customerPays: P,
      listPrice,
      lines: [
        {
          id: 'retail_gp',
          label: `GP หน้าร้าน (${gpPct}%)`,
          ratePct: gpPct,
          amountBaht: feeBaht,
          capped: false,
        },
      ],
      totalFeeBaht: feeBaht,
      adBaht,
      costEffective: cost,
      revenueNet: P,
      netProfit,
      marginPct: P > 0 ? (netProfit / P) * 100 : 0,
      isLoss: netProfit < -1e-6,
      maxAdBaht,
      breakEvenRoas: maxAdBaht > 0 ? P / maxAdBaht : null,
      isPromoEstimate: false,
      confidence: 'estimate',
    };
  }

  const profile = resolvePlatformFeeProfile(platform, categoryId, input, rules, asOfDate);
  const lines = [];
  let totalFeeBaht = 0;

  for (const item of profile.percentItems) {
    const baseAmount = item.base === 'customer_payment_plus_platform_discount' ? P + shippingS : P;
    const rawBaht = item.rate * baseAmount;
    let amount = rawBaht;
    let capped = false;
    if (item.capBaht != null && rawBaht > item.capBaht) {
      amount = item.capBaht;
      capped = true;
    }
    totalFeeBaht += amount;
    lines.push({
      id: item.id,
      label: item.label,
      ratePct: item.ratePct,
      amountBaht: amount,
      capped,
      capBaht: item.capBaht,
      note: capped ? `ชนเพดาน ${item.capBaht.toLocaleString('en-US')} บ./ชิ้น` : item.note,
    });
  }

  for (const fx of profile.perOrderFixedLines) {
    totalFeeBaht += fx.amountBaht;
    lines.push({
      id: fx.id,
      label: fx.label,
      ratePct: null,
      amountBaht: fx.amountBaht,
      capped: false,
      note: fx.note,
    });
  }

  const adBahtInclVat = P * a;

  if (vatRegistered) {
    const revenueNet = P / (1 + vatRate);
    const costEff = costHasTaxInvoice ? cost / (1 + vatRate) : cost;
    const feeExVat = rules.vat_fee_deductible !== false ? totalFeeBaht / (1 + vatRate) : totalFeeBaht;
    const adExVat = rules.vat_ad_deductible !== false ? adBahtInclVat / (1 + vatRate) : adBahtInclVat;
    const netProfit = revenueNet - costEff - feeExVat - adExVat;
    const maxAdExVat = revenueNet - costEff - feeExVat;
    const maxAdBaht = rules.vat_ad_deductible !== false ? maxAdExVat * (1 + vatRate) : maxAdExVat;
    return {
      ok: true,
      customerPays: P,
      listPrice,
      lines,
      totalFeeBaht,
      totalFeeExVat: feeExVat,
      adBaht: adBahtInclVat,
      adExVat,
      costEffective: costEff,
      revenueNet,
      netProfit,
      marginPct: revenueNet > 0 ? (netProfit / revenueNet) * 100 : 0,
      isLoss: netProfit < -1e-6,
      maxAdBaht,
      breakEvenRoas: maxAdBaht > 0 ? P / maxAdBaht : null,
      isPromoEstimate: profile.isPromoEstimate,
      promoCapAppliedPct: profile.promoCapAppliedPct,
      confidence: platform.confidence || 'official',
    };
  }

  const netProfit = P - cost - totalFeeBaht - adBahtInclVat;
  const maxAdBaht = P - cost - totalFeeBaht;
  return {
    ok: true,
    customerPays: P,
    listPrice,
    lines,
    totalFeeBaht,
    adBaht: adBahtInclVat,
    costEffective: cost,
    revenueNet: P,
    netProfit,
    marginPct: P > 0 ? (netProfit / P) * 100 : 0,
    isLoss: netProfit < -1e-6,
    maxAdBaht,
    breakEvenRoas: maxAdBaht > 0 ? P / maxAdBaht : null,
    isPromoEstimate: profile.isPromoEstimate,
    promoCapAppliedPct: profile.promoCapAppliedPct,
    confidence: platform.confidence || 'official',
  };
}

/**
 * Solve recommended selling price P for marketplace / own channels, supporting:
 * - Capped components (iteratively converts exceeded cap_baht rates into fixed baht)
 * - Profit as % of selling price (`margin_price`) or markup on cost (`markup_cost`)
 * - Seller discount % (computes listPrice = P / (1 - d))
 * - VAT-registered flow (both with & without cost tax invoice)
 * - Display rounding ("none" | "ceil_baht" | "nine") + exact profit recalculation after rounding
 */
export function calculateTargetPrice(
  platform,
  input = {},
  formulaRules = DEFAULT_PRICING_CONFIG.formula_rules,
  asOfDate = todayIsoDate(),
) {
  const rules = { ...DEFAULT_PRICING_CONFIG.formula_rules, ...(formulaRules || {}) };
  const vatRate = toNum(rules.vat_rate, 0.07);
  const categoryId = input.categoryId || 'general';
  const cost = Math.max(0, toNum(input.cost, 0));
  const adPct = Math.max(0, toNum(input.adPct, rules.default_ad_pct ?? 10));
  const a = adPct / 100;
  const profitMode = input.profitMode === 'markup_cost' ? 'markup_cost' : 'margin_price';
  const marginPct = Math.max(0, toNum(input.marginPct, rules.default_margin_pct ?? 15));
  const m = profitMode === 'margin_price' ? marginPct / 100 : 0;
  const targetProfitBaht = profitMode === 'markup_cost'
    ? (input.profitBaht != null ? toNum(input.profitBaht, 0) : cost * (toNum(input.markupPct ?? marginPct, 25) / 100))
    : 0;
  const d = Math.max(0, Math.min(0.99, toNum(input.discountPct, 0) / 100));
  const shippingS = Math.max(0, toNum(input.shippingPaidByCustomer, 0));
  const vatRegistered = Boolean(input.vatRegistered);
  const costHasTaxInvoice = Boolean(input.costHasTaxInvoice);
  const roundingMode = input.roundingMode || rules.default_rounding || 'nine';
  const nineDigit = toNum(rules.rounding_nine_digit, 9);

  if (platform.formula_type === 'delivery_gp_vat') {
    const gpPct = toNum(input.gpPct ?? platform.gp_pct_default, 30);
    const gpWithVat = (gpPct / 100) * (1 + vatRate);
    const denom = 1 - gpWithVat - a - m;
    if (denom <= 0) {
      return { ok: false, error: rules.denominator_error_msg };
    }
    const rawP = (cost + targetProfitBaht) / denom;
    const displayPrice = roundDisplayPrice(rawP, roundingMode, nineDigit);
    const check = checkSellingPrice(platform, { ...input, sellingPrice: displayPrice, discountPct: 0 }, rules, asOfDate);
    return {
      ok: true,
      rawPrice: rawP,
      displayPrice,
      listPrice: d > 0 ? roundDisplayPrice(displayPrice / (1 - d), roundingMode, nineDigit) : displayPrice,
      rawListPrice: rawP / (1 - d),
      breakdown: check,
      denominator: denom,
      isPromoEstimate: false,
      confidence: platform.confidence || 'press',
    };
  }

  if (platform.formula_type === 'retail_gp_entry') {
    const gpPct = toNum(input.gpPct ?? platform.gp_pct_default, 35);
    const gp = gpPct / 100;
    const denom = 1 - gp - a - m;
    if (denom <= 0) {
      return { ok: false, error: rules.denominator_error_msg };
    }
    const rawP = (cost + targetProfitBaht) / denom;
    const displayPrice = roundDisplayPrice(rawP, roundingMode, nineDigit);
    const check = checkSellingPrice(platform, { ...input, sellingPrice: displayPrice, discountPct: 0 }, rules, asOfDate);
    return {
      ok: true,
      rawPrice: rawP,
      displayPrice,
      listPrice: d > 0 ? roundDisplayPrice(displayPrice / (1 - d), roundingMode, nineDigit) : displayPrice,
      rawListPrice: rawP / (1 - d),
      breakdown: check,
      denominator: denom,
      isPromoEstimate: false,
      confidence: 'estimate',
    };
  }

  const profile = resolvePlatformFeeProfile(platform, categoryId, input, rules, asOfDate);
  const items = profile.percentItems;

  // Iterative solve for capped percentage components (guaranteed to converge in <= items.length + 1 steps)
  const lockedCapIds = new Set();
  let rawP = 0;
  let denom = 0;

  for (let step = 0; step <= items.length; step++) {
    let pctRateSum = 0;
    let fixedCapsBaht = 0;

    for (const item of items) {
      if (lockedCapIds.has(item.id)) {
        fixedCapsBaht += item.capBaht;
      } else {
        pctRateSum += item.rate;
      }
    }

    const totalFixedInclVat = profile.fixedPerItemBaht + profile.shippingRate * shippingS + fixedCapsBaht;

    if (vatRegistered) {
      const feeFactor = rules.vat_fee_deductible !== false ? pctRateSum : pctRateSum * (1 + vatRate);
      const adFactor = rules.vat_ad_deductible !== false ? a : a * (1 + vatRate);
      denom = 1 - feeFactor - adFactor - m;
      if (denom <= 0) {
        return { ok: false, error: rules.denominator_error_msg };
      }
      const costEff = costHasTaxInvoice ? cost / (1 + vatRate) : cost;
      const fixedEff = rules.vat_fee_deductible !== false ? totalFixedInclVat / (1 + vatRate) : totalFixedInclVat;
      rawP = ((costEff + targetProfitBaht + fixedEff) * (1 + vatRate)) / denom;
    } else {
      denom = 1 - pctRateSum - a - m;
      if (denom <= 0) {
        return { ok: false, error: rules.denominator_error_msg };
      }
      rawP = (cost + totalFixedInclVat + targetProfitBaht) / denom;
    }

    // Check if any unlocked capped component exceeded its cap at rawP
    let newlyCapped = false;
    for (const item of items) {
      if (!lockedCapIds.has(item.id) && item.capBaht != null) {
        const baseAmt = item.base === 'customer_payment_plus_platform_discount' ? rawP + shippingS : rawP;
        if (item.rate * baseAmt > item.capBaht + 1e-9) {
          lockedCapIds.add(item.id);
          newlyCapped = true;
        }
      }
    }
    if (!newlyCapped) break;
  }

  const displayPrice = roundDisplayPrice(rawP, roundingMode, nineDigit);
  const rawListPrice = rawP / (1 - d);
  const displayListPrice = d > 0 ? roundDisplayPrice(displayPrice / (1 - d), roundingMode, nineDigit) : displayPrice;

  // Recalculate exact fee & net profit at displayPrice (the customer-paid price after discount)
  const breakdown = checkSellingPrice(
    platform,
    { ...input, sellingPrice: displayPrice, listPrice: null, discountPct: 0 },
    rules,
    asOfDate,
  );

  // Also compute exact breakdown at unrounded rawP when mode === 'none' or for diagnostic inspection
  return {
    ok: true,
    rawPrice: rawP,
    displayPrice,
    rawListPrice,
    listPrice: displayListPrice,
    breakdown,
    denominator: denom,
    cappedComponentIds: Array.from(lockedCapIds),
    isPromoEstimate: profile.isPromoEstimate,
    promoCapAppliedPct: profile.promoCapAppliedPct,
    confidence: platform.confidence || 'official',
  };
}

/**
 * Restaurant delivery calculator:
 * Compares storefront profit vs delivery app profit at storefront price,
 * and computes exact app menu price required to net the exact same profit baht as storefront.
 */
export function calculateDeliveryMenu(
  platform,
  input = {},
  formulaRules = DEFAULT_PRICING_CONFIG.formula_rules,
) {
  const rules = { ...DEFAULT_PRICING_CONFIG.formula_rules, ...(formulaRules || {}) };
  const vatRate = toNum(rules.vat_rate, 0.07);
  const gpPct = Math.max(0, toNum(input.gpPct ?? platform.gp_pct_default, 30));
  const gpWithVat = (gpPct / 100) * (1 + vatRate);
  const storePrice = Math.max(0, toNum(input.storePrice, 60));
  const foodCost = Math.max(0, toNum(input.foodCost, 25));
  const boxCost = Math.max(0, toNum(input.boxCost, 5));
  const roundingMode = input.roundingMode || 'none';
  const nineDigit = toNum(rules.rounding_nine_digit, 9);

  if (1 - gpWithVat <= 0) {
    return { ok: false, error: rules.denominator_error_msg };
  }

  const storeProfit = storePrice - foodCost;
  const appFeeAtStorePrice = storePrice * gpWithVat;
  const appProfitAtStorePrice = storePrice - foodCost - boxCost - appFeeAtStorePrice;
  const appPriceRaw = (foodCost + boxCost + storeProfit) / (1 - gpWithVat);
  const appPriceDisplay = roundDisplayPrice(appPriceRaw, roundingMode, nineDigit);
  const appFeeAtMatchPrice = appPriceDisplay * gpWithVat;
  const appProfitAtMatchPrice = appPriceDisplay - foodCost - boxCost - appFeeAtMatchPrice;

  return {
    ok: true,
    gpPct,
    gpWithVatPct: gpWithVat * 100,
    storePrice,
    foodCost,
    boxCost,
    storeProfit,
    appFeeAtStorePrice,
    appProfitAtStorePrice,
    isLossAtStorePrice: appProfitAtStorePrice < -1e-6,
    appPriceRaw,
    appPriceDisplay,
    appFeeAtMatchPrice,
    appProfitAtMatchPrice,
    confidence: platform.confidence || 'press',
  };
}

/**
 * Modern trade / 7-Eleven entry fee payback calculator ("ประมาณการ").
 */
export function calculateRetailEntry(
  platform,
  input = {},
  formulaRules = DEFAULT_PRICING_CONFIG.formula_rules,
) {
  const rules = { ...DEFAULT_PRICING_CONFIG.formula_rules, ...(formulaRules || {}) };
  const cost = Math.max(0, toNum(input.cost, 0));
  const gpPct = Math.max(0, toNum(input.gpPct ?? platform.gp_pct_default, 35));
  const gp = gpPct / 100;
  const marginPct = Math.max(0, toNum(input.marginPct ?? rules.default_margin_pct, 15));
  const m = marginPct / 100;
  const adPct = Math.max(0, toNum(input.adPct, 0));
  const a = adPct / 100;
  const entryFeeBaht = Math.max(0, toNum(input.entryFeeBaht ?? platform.entry_fee_baht_default, 750000));
  const roundingMode = input.roundingMode || 'none';
  const nineDigit = toNum(rules.rounding_nine_digit, 9);

  const denom = 1 - gp - a - m;
  if (denom <= 0) {
    return { ok: false, error: rules.denominator_error_msg };
  }

  const rawPrice = cost / denom;
  const displayPrice = roundDisplayPrice(rawPrice, roundingMode, nineDigit);
  const gpBaht = displayPrice * gp;
  const adBaht = displayPrice * a;
  const profitPerUnit = displayPrice - cost - gpBaht - adBaht;
  const paybackUnits = profitPerUnit > 0 ? Math.ceil(entryFeeBaht / profitPerUnit) : null;

  return {
    ok: true,
    gpPct,
    marginPct,
    adPct,
    entryFeeBaht,
    rawPrice,
    displayPrice,
    gpBaht,
    adBaht,
    profitPerUnit,
    paybackUnits,
    confidence: 'estimate',
  };
}

/**
 * Built-in sanity checker so owners who adjust formula_rules live in Admin UI
 * can verify core equations still produce valid, non-NaN results across channels.
 */
export function runBuiltInSanityTests(config = DEFAULT_PRICING_CONFIG) {
  const platforms = (config.platforms || []).filter((p) => p.enabled !== false);
  const rules = config.formula_rules || DEFAULT_PRICING_CONFIG.formula_rules;
  const checks = [];

  for (const pl of platforms) {
    if (pl.formula_type === 'delivery_gp_vat') {
      const r = calculateDeliveryMenu(pl, { storePrice: 60, foodCost: 25, boxCost: 5 }, rules);
      checks.push({
        id: pl.id,
        name: pl.short_name || pl.name,
        ok: r.ok && Number.isFinite(r.appPriceRaw) && Math.abs(r.appProfitAtMatchPrice - r.storeProfit) < 0.05,
        summary: r.ok ? `เมนู 60 -> แอป ${r.appPriceRaw.toFixed(2)} บ.` : r.error,
      });
    } else if (pl.formula_type === 'retail_gp_entry') {
      const r = calculateRetailEntry(pl, { cost: 135, gpPct: pl.gp_pct_default ?? 35, marginPct: 15 }, rules);
      checks.push({
        id: pl.id,
        name: pl.short_name || pl.name,
        ok: r.ok && Number.isFinite(r.displayPrice) && r.profitPerUnit > 0,
        summary: r.ok ? `ทุน 135 -> ตั้ง ${r.displayPrice.toFixed(2)} บ. (${r.paybackUnits?.toLocaleString('en-US')} ชิ้นคืนแรกเข้า)` : r.error,
      });
    } else {
      const adPct = rules.default_ad_pct ?? 10;
      const marginTarget = rules.default_margin_pct ?? 15;
      const fwd = calculateTargetPrice(pl, { cost: 135, categoryId: 'general', adPct, marginPct: marginTarget, roundingMode: 'none' }, rules);
      const back = fwd.ok ? checkSellingPrice(pl, { cost: 135, categoryId: 'general', adPct, sellingPrice: fwd.rawPrice }, rules) : { ok: false };
      const rtOk = fwd.ok && back.ok && Math.abs(back.marginPct - marginTarget) < 0.02;
      checks.push({
        id: pl.id,
        name: pl.short_name || pl.name,
        ok: rtOk,
        summary: fwd.ok ? `ทุน 135 -> ${fwd.rawPrice.toFixed(2)} บ. (ไป-กลับ ${back.marginPct?.toFixed(2)}%)` : fwd.error,
      });
    }
  }

  return {
    allPassed: checks.every((c) => c.ok),
    total: checks.length,
    passed: checks.filter((c) => c.ok).length,
    checks,
  };
}
