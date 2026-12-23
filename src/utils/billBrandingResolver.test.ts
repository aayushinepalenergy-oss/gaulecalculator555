import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DAIRY_NAME,
  DEFAULT_DAIRY_PROPRIETOR,
  DEFAULT_DAIRY_SLOGAN,
  resolveBillModuleFromToolId,
  resolveModuleBillBranding,
} from './billBrandingResolver';
import type { DairyBrandingProfile } from './dairyBranding';

const defaultDairyProfile: DairyBrandingProfile = {
  dairyName: DEFAULT_DAIRY_NAME,
  proprietorName: DEFAULT_DAIRY_PROPRIETOR,
  mobile: '९८००००००००',
  address: 'स्थानीय बजार, नेपाल',
  slogan: DEFAULT_DAIRY_SLOGAN,
  shopType: 'dairy',
};

const customDairyProfile: DairyBrandingProfile = {
  dairyName: 'Shiva Milk Dairy',
  proprietorName: 'Ram Yadav',
  mobile: '9801234567',
  address: 'Janakpur',
  slogan: 'Fresh Dairy Everyday',
  shopType: 'dairy',
};

const customJewelerProfile: DairyBrandingProfile = {
  dairyName: 'Shree Ganesh Jewellers',
  proprietorName: 'Hari Sunar',
  mobile: '9841000000',
  address: 'Kathmandu',
  slogan: '24K Hallmarked Gold',
  shopType: 'jeweler',
};

test('Gold and Silver bills never show Milk Dairy name/slogan when profile is default or dairy', () => {
  for (const profile of [defaultDairyProfile, customDairyProfile]) {
    const goldBrand = resolveModuleBillBranding({
      moduleType: 'gold_silver',
      branding: profile,
      language: 'hi',
      title: 'सोना हिसाब बिल (24K)',
    });
    assert.ok(goldBrand.centerTitle.includes('सोना'), `Expected gold centerTitle, got: ${goldBrand.centerTitle}`);
    assert.ok(!/दुध|दूध|डेयरी|Dairy/i.test(goldBrand.centerTitle), `Dairy leaked into gold centerTitle: ${goldBrand.centerTitle}`);
    assert.ok(!/दुध|दूध|डेयरी|Dairy/i.test(goldBrand.tagline), `Dairy leaked into gold tagline: ${goldBrand.tagline}`);
    assert.ok(!/डेयरी/.test(goldBrand.signLabel), `Dairy leaked into gold signLabel: ${goldBrand.signLabel}`);
    assert.equal(goldBrand.jobTitlePrefix, 'Gold Bill Receipt');

    const silverBrand = resolveModuleBillBranding({
      moduleType: 'gold_silver',
      branding: profile,
      language: 'hi',
      title: 'चाँदी हिसाब बिल (999)',
    });
    assert.ok(silverBrand.centerTitle.includes('चाँदी'), `Expected silver centerTitle, got: ${silverBrand.centerTitle}`);
    assert.equal(silverBrand.jobTitlePrefix, 'Silver Bill Receipt');
  }
});

test('Gold and Silver bills honor custom jeweler branding when shopType is jeweler', () => {
  const jewelerGold = resolveModuleBillBranding({
    moduleType: 'gold_silver',
    branding: customJewelerProfile,
    language: 'en',
    title: 'Gold Bill (24K)',
  });
  assert.equal(jewelerGold.centerTitle, 'Shree Ganesh Jewellers');
  assert.equal(jewelerGold.tagline, '24K Hallmarked Gold');
  assert.equal(jewelerGold.signLabel, 'Hari Sunar');
  assert.equal(jewelerGold.shouldShowCustomShopMeta, true);
});

test('Milk bills display Milk Dairy branding (custom or localized default)', () => {
  const milkDefault = resolveModuleBillBranding({
    moduleType: 'milk',
    branding: defaultDairyProfile,
    language: 'en',
  });
  assert.equal(milkDefault.centerTitle, 'Milk Dairy & Collection Center');
  assert.equal(milkDefault.isMilkModule, true);

  const milkCustom = resolveModuleBillBranding({
    moduleType: 'milk',
    branding: customDairyProfile,
    language: 'hi',
  });
  assert.equal(milkCustom.centerTitle, 'Shiva Milk Dairy');
  assert.equal(milkCustom.signLabel, 'Ram Yadav');
});

test('Byaj, Udhar, Shop, Advance Payment, and Finance bills each use their own module branding', () => {
  const cases = [
    { moduleType: 'byaj' as const, expectedPrefix: 'Village Interest Receipt', expectedSubstr: 'Interest' },
    { moduleType: 'udhar' as const, expectedPrefix: 'Udhar Khata Receipt', expectedSubstr: 'Credit Khata' },
    { moduleType: 'shop' as const, expectedPrefix: 'Shop Bill Receipt', expectedSubstr: 'Shop & Retail' },
    { moduleType: 'advance_payment' as const, expectedPrefix: 'Payment Receipt', expectedSubstr: 'Payment' },
    { moduleType: 'finance_general' as const, expectedPrefix: 'Finance Bill Receipt', expectedSubstr: 'Finance' },
  ];

  for (const c of cases) {
    const res = resolveModuleBillBranding({
      moduleType: c.moduleType,
      branding: customDairyProfile,
      language: 'en',
    });
    assert.equal(res.jobTitlePrefix, c.expectedPrefix);
    assert.ok(res.centerTitle.includes(c.expectedSubstr), `Unexpected centerTitle for ${c.moduleType}: ${res.centerTitle}`);
    assert.ok(!/Dairy|Milk/i.test(res.centerTitle), `Milk Dairy leaked into ${c.moduleType}: ${res.centerTitle}`);
  }
});

test('resolveBillModuleFromToolId maps saved calculation toolIds accurately', () => {
  assert.equal(resolveBillModuleFromToolId('gold-silver'), 'gold_silver');
  assert.equal(resolveBillModuleFromToolId('doodh'), 'milk');
  assert.equal(resolveBillModuleFromToolId('byaj'), 'byaj');
  assert.equal(resolveBillModuleFromToolId('price-weight'), 'shop');
  assert.equal(resolveBillModuleFromToolId('emi-loan'), 'finance_general');
});
