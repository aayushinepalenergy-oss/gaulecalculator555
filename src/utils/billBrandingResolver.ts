/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Module-aware receipt & print bill branding resolver.
 * Ensures Gold, Silver, Milk, Byaj, Udhar, Shop, Loan Payment, and Finance bills
 * always display branding, headings, taglines, and signature titles appropriate
 * to the originating calculator/module rather than leaking Milk Dairy defaults.
 */

import { Language } from '../types';
import { pick5 } from './i18nHelper';
import type { DairyBrandingProfile } from './dairyBranding';
import type { BillModuleType } from './universalReceiptEngine';

export const DEFAULT_DAIRY_NAME = 'हाम्रो दुध डेरी तथा संकलन केन्द्र';
export const DEFAULT_DAIRY_PROPRIETOR = 'डेयरी सञ्चालक';
export const DEFAULT_DAIRY_MOBILE = '';
export const DEFAULT_DAIRY_ADDRESS = 'स्थानीय बजार, नेपाल';
export const DEFAULT_DAIRY_SLOGAN = 'शुद्ध दुध, स्वस्थ जीवन';

export interface ResolvedModuleBillBranding {
  centerTitle: string;
  centerTitleAscii: string;
  billHeading: string;
  billHeadingAscii: string;
  tagline: string;
  taglineAscii: string;
  signLabel: string;
  signLabelAscii: string;
  jobTitlePrefix: string;
  isMilkModule: boolean;
  shouldShowCustomShopMeta: boolean;
}

export function resolveBillModuleFromToolId(toolId?: string): BillModuleType {
  const id = (toolId || '').toLowerCase().trim();
  if (!id) return 'shop';
  if (id === 'gold-silver' || id.includes('gold') || id.includes('silver')) {
    return 'gold_silver';
  }
  if (id === 'doodh' || id === 'milk' || id.includes('dairy')) {
    return 'milk';
  }
  if (id === 'byaj' || id.includes('interest')) {
    return 'byaj';
  }
  if (id.includes('udhar') || id.includes('khata')) {
    return 'udhar';
  }
  if (id.includes('advance')) {
    return 'advance_payment';
  }
  if (id.includes('collection')) {
    return 'payment_collection';
  }
  if (
    id === 'price-weight' ||
    id.includes('shop') ||
    id.includes('pasal') ||
    id.includes('discount') ||
    id.includes('profit') ||
    id.includes('unit-price')
  ) {
    return 'shop';
  }
  return 'finance_general';
}

function detectGoldOrSilverSubType(title?: string): 'gold' | 'silver' | 'both' {
  const raw = (title || '').trim();
  if (!raw) return 'both';
  const hasSilver = /चाँदी|चांदी|silver/i.test(raw);
  const hasGold = /सुन|सोना|gold/i.test(raw);
  if (hasGold && !hasSilver) return 'gold';
  if (hasSilver && !hasGold) return 'silver';
  return 'both';
}

function isBrandingApplicableToModule(
  moduleType: BillModuleType,
  branding?: Partial<DairyBrandingProfile> | null
): boolean {
  if (!branding) return false;
  const shopType = branding.shopType || 'dairy';
  if (moduleType === 'milk') {
    return shopType === 'dairy' || shopType === 'general';
  }
  if (moduleType === 'gold_silver') {
    return shopType === 'jeweler';
  }
  if (moduleType === 'byaj' || moduleType === 'advance_payment' || moduleType === 'payment_collection' || moduleType === 'finance_general') {
    return shopType === 'finance';
  }
  if (moduleType === 'shop' || moduleType === 'udhar') {
    return shopType === 'kirana' || shopType === 'general' || shopType === 'hardware' || shopType === 'restaurant';
  }
  return false;
}

export function resolveModuleBillBranding(options: {
  moduleType: BillModuleType;
  branding?: Partial<DairyBrandingProfile> | null;
  language: Language;
  title?: string;
}): ResolvedModuleBillBranding {
  const { moduleType, branding, language, title } = options;
  const p = (en: string, hi: string, bho: string, mai: string, ne: string) =>
    pick5(language, { en, hi, bho, mai, ne }, 'billBrandingResolver');

  const rawName = (branding?.dairyName || '').trim();
  const rawSlogan = (branding?.slogan || '').trim();
  const rawProp = (branding?.proprietorName || '').trim();

  const hasCustomName = Boolean(rawName) && rawName !== DEFAULT_DAIRY_NAME;
  const hasCustomSlogan = Boolean(rawSlogan) && rawSlogan !== DEFAULT_DAIRY_SLOGAN;
  const hasCustomProp = Boolean(rawProp) && rawProp !== DEFAULT_DAIRY_PROPRIETOR;

  const moduleMatchesShop = isBrandingApplicableToModule(moduleType, branding);
  const useCustomBrand = hasCustomName && moduleMatchesShop;

  if (moduleType === 'milk') {
    const defaultMilkCenter = p(
      'Milk Dairy & Collection Center',
      'हमारी दूध डेयरी एवं संग्रह केंद्र',
      'हमार दूध डेयरी आ संग्रह केंद्र',
      'हमर दूध डेयरी आ संग्रह केंद्र',
      'हाम्रो दुध डेरी तथा संकलन केन्द्र'
    );
    const defaultMilkSlogan = p(
      'Pure Milk, Healthy Life',
      'शुद्ध दूध, स्वस्थ जीवन',
      'शुद्ध दूध, स्वस्थ जीवन',
      'शुद्ध दूध, स्वस्थ जीवन',
      'शुद्ध दुध, स्वस्थ जीवन'
    );
    const defaultMilkSign = p(
      'Dairy Proprietor',
      'डेयरी संचालक',
      'डेयरी संचालक',
      'डेयरी संचालक',
      'डेयरी सञ्चालक'
    );

    return {
      centerTitle: hasCustomName ? rawName : defaultMilkCenter,
      centerTitleAscii: 'MILK DAIRY & COLLECTION CENTER',
      billHeading: p(
        'MILK BILL / DAIRY RECEIPT',
        'दूध हिसाब बिल (MILK BILL)',
        'दूध हिसाब बिल (MILK BILL)',
        'दूध हिसाब बिल (MILK BILL)',
        'दुध हिसाब बिल (MILK BILL)'
      ),
      billHeadingAscii: 'MILK BILL / DAIRY RECEIPT',
      tagline: hasCustomSlogan ? rawSlogan : defaultMilkSlogan,
      taglineAscii: 'Pure Milk, Healthy Life',
      signLabel: hasCustomProp ? rawProp : defaultMilkSign,
      signLabelAscii: 'Dairy Proprietor',
      jobTitlePrefix: 'Milk Dairy Receipt',
      isMilkModule: true,
      shouldShowCustomShopMeta: true,
    };
  }

  if (moduleType === 'gold_silver') {
    const metalSub = detectGoldOrSilverSubType(title);
    const defaultCenter =
      metalSub === 'gold'
        ? p(
            'Gold & Jewellery Billing Center',
            'सोना एवं आभूषण हिसाब केंद्र',
            'सोना आ गहना हिसाब केंद्र',
            'सोना आ आभूषण हिसाब केंद्र',
            'सुन तथा गहना हिसाब केन्द्र'
          )
        : metalSub === 'silver'
        ? p(
            'Silver & Jewellery Billing Center',
            'चाँदी एवं आभूषण हिसाब केंद्र',
            'चाँदी आ गहना हिसाब केंद्र',
            'चाँदी आ आभूषण हिसाब केंद्र',
            'चाँदी तथा गहना हिसाब केन्द्र'
          )
        : p(
            'Gold & Silver Jewellery Center',
            'सोना–चाँदी एवं आभूषण केंद्र',
            'सोना–चाँदी आ गहना केंद्र',
            'सोना–चाँदी आ आभूषण केंद्र',
            'सुन–चाँदी तथा गहना केन्द्र'
          );

    const centerAscii =
      metalSub === 'gold'
        ? 'GOLD & JEWELLERY BILLING CENTER'
        : metalSub === 'silver'
        ? 'SILVER & JEWELLERY BILLING CENTER'
        : 'GOLD & SILVER JEWELLERY CENTER';

    const heading =
      metalSub === 'gold'
        ? p('GOLD BILL / सोना हिसाब बिल', 'सोना हिसाब बिल (GOLD BILL)', 'सोना हिसाब बिल (GOLD BILL)', 'सोना हिसाब बिल (GOLD BILL)', 'सुन हिसाब बिल (GOLD BILL)')
        : metalSub === 'silver'
        ? p('SILVER BILL / चाँदी हिसाब बिल', 'चाँदी हिसाब बिल (SILVER BILL)', 'चाँदी हिसाब बिल (SILVER BILL)', 'चाँदी हिसाब बिल (SILVER BILL)', 'चाँदी हिसाब बिल (SILVER BILL)')
        : p('GOLD & SILVER BILL', 'सोना–चाँदी हिसाब बिल', 'सोना–चाँदी हिसाब बिल', 'सोना–चाँदी हिसाब बिल', 'सुन–चाँदी हिसाब बिल');

    const defaultSign = p(
      'Jeweller / Authorized Sign',
      'ज्वैलर्स / अधिकृत हस्ताक्षर',
      'सुनार / अधिकृत हस्ताक्षर',
      'ज्वैलर्स / अधिकृत हस्ताक्षर',
      'सुन–चाँदी व्यवसायी / अधिकृत हस्ताक्षर'
    );

    return {
      centerTitle: useCustomBrand ? rawName : defaultCenter,
      centerTitleAscii: centerAscii,
      billHeading: title && !title.includes('सुन–चाँदी हिसाब (') ? title : heading,
      billHeadingAscii:
        metalSub === 'gold'
          ? 'GOLD BILL'
          : metalSub === 'silver'
          ? 'SILVER BILL'
          : 'GOLD & SILVER BILL',
      tagline:
        useCustomBrand && hasCustomSlogan
          ? rawSlogan
          : p(
              'Pure Weight & Transparent Jewellery Billing',
              'शुद्ध तौल, पारदर्शी सोना–चाँदी हिसाब',
              'शुद्ध तौल, साफ सोना–चाँदी हिसाब',
              'शुद्ध तौल, पारदर्शी सोना–चाँदी हिसाब',
              'शुद्ध तौल, पारदर्शी सुन–चाँदी हिसाब'
            ),
      taglineAscii: 'Pure Weight & Transparent Billing',
      signLabel: useCustomBrand && hasCustomProp ? rawProp : defaultSign,
      signLabelAscii: 'Authorized Sign',
      jobTitlePrefix:
        metalSub === 'gold'
          ? 'Gold Bill Receipt'
          : metalSub === 'silver'
          ? 'Silver Bill Receipt'
          : 'Gold & Silver Receipt',
      isMilkModule: false,
      shouldShowCustomShopMeta: useCustomBrand,
    };
  }

  if (moduleType === 'byaj') {
    return {
      centerTitle: useCustomBrand
        ? rawName
        : p(
            'Village Interest & Loan Center',
            'गाँव ब्याज एवं ऋण हिसाब केंद्र',
            'गाँव ब्याज आ कर्जा हिसाब केंद्र',
            'गाम ब्याज आ ऋण हिसाब केंद्र',
            'गाउँले ब्याज तथा ऋण हिसाब केन्द्र'
          ),
      centerTitleAscii: 'VILLAGE INTEREST & LOAN CENTER',
      billHeading:
        title ||
        p(
          'VILLAGE INTEREST BILL',
          'गाँव ब्याज हिसाब बिल',
          'गाँव ब्याज हिसाब बिल',
          'गाम ब्याज हिसाब बिल',
          'गाउँले ब्याज हिसाब बिल'
        ),
      billHeadingAscii: 'VILLAGE INTEREST BILL',
      tagline:
        useCustomBrand && hasCustomSlogan
          ? rawSlogan
          : p(
              'Clear 30-Day Monthly & Daily Interest Ledger',
              '३०-दिन नियम पर आधारित स्पष्ट ब्याज गणना',
              '३०-दिन नियम पर आधारित साफ ब्याज हिसाब',
              '३०-दिन नियम पर आधारित स्पष्ट ब्याज गणना',
              '३०-दिने नियममा आधारित स्पष्ट ब्याज हिसाब'
            ),
      taglineAscii: 'Clear Monthly & Daily Interest Ledger',
      signLabel:
        useCustomBrand && hasCustomProp
          ? rawProp
          : p('Lender / Authorized Sign', 'ऋणदाता / अधिकृत हस्ताक्षर', 'महाजन / अधिकृत हस्ताक्षर', 'ऋणदाता / अधिकृत हस्ताक्षर', 'ऋणदाता / अधिकृत हस्ताक्षर'),
      signLabelAscii: 'Authorized Sign',
      jobTitlePrefix: 'Village Interest Receipt',
      isMilkModule: false,
      shouldShowCustomShopMeta: useCustomBrand,
    };
  }

  if (moduleType === 'udhar') {
    return {
      centerTitle: useCustomBrand
        ? rawName
        : p(
            'Credit Khata & Customer Ledger',
            'उधार खाता एवं ग्राहक बही केंद्र',
            'उधार खाता आ ग्राहक बही',
            'उधार खाता आ ग्राहक बही',
            'उधार खाता तथा ग्राहक बही केन्द्र'
          ),
      centerTitleAscii: 'CREDIT KHATA & CUSTOMER LEDGER',
      billHeading:
        title ||
        p('CREDIT KHATA BILL', 'उधार खाता बिल', 'उधार खाता बिल', 'उधार खाता बिल', 'उधार खाता बिल'),
      billHeadingAscii: 'CREDIT KHATA BILL',
      tagline:
        useCustomBrand && hasCustomSlogan
          ? rawSlogan
          : p(
              'Trusted Daily Credit & Balance Record',
              'दैनिक लेनदेन एवं बाकी हिसाब का पक्का रिकॉर्ड',
              'रोज़ के लेनदेन आ बाकी हिसाब के पक्का रिकॉर्ड',
              'दैनिक लेनदेन आ बाकी हिसाबक पक्का रिकॉर्ड',
              'दैनिक कारोबार तथा बाँकी हिसाबको भरपर्दो अभिलेख'
            ),
      taglineAscii: 'Trusted Daily Credit & Balance Record',
      signLabel:
        useCustomBrand && hasCustomProp
          ? rawProp
          : p('Shopkeeper / Authorized Sign', 'दुकानदार / अधिकृत हस्ताक्षर', 'दोकानदार / अधिकृत हस्ताक्षर', 'दोकानदार / अधिकृत हस्ताक्षर', 'पसल सञ्चालक / अधिकृत हस्ताक्षर'),
      signLabelAscii: 'Authorized Sign',
      jobTitlePrefix: 'Udhar Khata Receipt',
      isMilkModule: false,
      shouldShowCustomShopMeta: useCustomBrand,
    };
  }

  if (moduleType === 'advance_payment' || moduleType === 'payment_collection') {
    return {
      centerTitle: useCustomBrand
        ? rawName
        : p(
            'Payment & Collection Center',
            'ऋण भुगतान एवं वसूली केंद्र',
            'भुगतान आ वसूली केंद्र',
            'भुगतान आ असुली केंद्र',
            'भुक्तानी तथा असुली केन्द्र'
          ),
      centerTitleAscii: 'PAYMENT & COLLECTION RECEIPT',
      billHeading:
        title ||
        p('PAYMENT RECEIPT', 'भुगतान व वसूली रसीद', 'भुगतान आ वसूली रसीद', 'भुगतान आ असुली रसीद', 'भुक्तानी तथा असुली रसिद'),
      billHeadingAscii: 'PAYMENT RECEIPT',
      tagline:
        useCustomBrand && hasCustomSlogan
          ? rawSlogan
          : p(
              'Verified Installment & Payment Settlement',
              'किस्त एवं भुगतान की प्रमाणित रसीद',
              'किस्त आ भुगतान के प्रमाणित रसीद',
              'किस्त आ भुगतानक प्रमाणित रसीद',
              'किस्ता तथा भुक्तानीको प्रमाणित भरपाई रसिद'
            ),
      taglineAscii: 'Verified Payment Settlement',
      signLabel:
        useCustomBrand && hasCustomProp
          ? rawProp
          : p('Authorized Sign', 'अधिकृत हस्ताक्षर', 'अधिकृत हस्ताक्षर', 'अधिकृत हस्ताक्षर', 'अधिकृत हस्ताक्षर'),
      signLabelAscii: 'Authorized Sign',
      jobTitlePrefix: 'Payment Receipt',
      isMilkModule: false,
      shouldShowCustomShopMeta: useCustomBrand,
    };
  }

  if (moduleType === 'finance_general') {
    return {
      centerTitle: useCustomBrand
        ? rawName
        : p(
            'Smart Finance & Calculation Hub',
            'वित्तीय एवं हिसाब–किताब केंद्र',
            'वित्तीय आ हिसाब–किताब केंद्र',
            'वित्तीय आ हिसाब–किताब केंद्र',
            'वित्तीय तथा हिसाब–किताब केन्द्र'
          ),
      centerTitleAscii: 'SMART FINANCE & CALCULATION HUB',
      billHeading:
        title ||
        p('FINANCE BILL', 'वित्तीय हिसाब बिल', 'वित्तीय हिसाब बिल', 'वित्तीय हिसाब बिल', 'वित्तीय हिसाब बिल'),
      billHeadingAscii: 'FINANCE BILL',
      tagline:
        useCustomBrand && hasCustomSlogan
          ? rawSlogan
          : p(
              'Accurate Calculation, Trusted Receipt',
              'सटीक गणना, विश्वसनीय रसीद',
              'सही हिसाब, भरोसेमंद रसीद',
              'सटीक गणना, विश्वसनीय रसीद',
              'सटीक हिसाब, भरपर्दो रसिद'
            ),
      taglineAscii: 'Accurate Calculation, Trusted Receipt',
      signLabel:
        useCustomBrand && hasCustomProp
          ? rawProp
          : p('Authorized Sign', 'अधिकृत हस्ताक्षर', 'अधिकृत हस्ताक्षर', 'अधिकृत हस्ताक्षर', 'अधिकृत हस्ताक्षर'),
      signLabelAscii: 'Authorized Sign',
      jobTitlePrefix: 'Finance Bill Receipt',
      isMilkModule: false,
      shouldShowCustomShopMeta: useCustomBrand,
    };
  }

  // Default: 'shop' (Retail, Kirana, Price-Weight, etc.)
  return {
    centerTitle: useCustomBrand
      ? rawName
      : p(
          'Shop & Retail Billing Center',
          'दुकान एवं किराना बिलिंग केंद्र',
          'दोकान आ किराना बिलिंग केंद्र',
          'दोकान आ किराना बिलिंग केंद्र',
          'पसल तथा खुद्रा बिलिङ केन्द्र'
        ),
    centerTitleAscii: 'SHOP & RETAIL BILLING CENTER',
    billHeading:
      title ||
      p('SHOP CASH MEMO', 'दुकान कैश मेमो', 'दोकान कैश मेमो', 'दोकान कैश मेमो', 'पसल क्यास मेमो'),
    billHeadingAscii: 'SHOP CASH MEMO',
    tagline:
      useCustomBrand && hasCustomSlogan
        ? rawSlogan
        : p(
            'Accurate Weight & Fair Pricing',
            'सही तौल, उचित मूल्य',
            'सही तौल, उचित दाम',
            'सही तौल, उचित मूल्य',
            'सही तौल, उचित मूल्य'
          ),
    taglineAscii: 'Accurate Weight & Fair Pricing',
    signLabel:
      useCustomBrand && hasCustomProp
        ? rawProp
        : p('Shopkeeper / Authorized Sign', 'दुकानदार / अधिकृत हस्ताक्षर', 'दोकानदार / अधिकृत हस्ताक्षर', 'दोकानदार / अधिकृत हस्ताक्षर', 'पसल सञ्चालक / अधिकृत हस्ताक्षर'),
    signLabelAscii: 'Authorized Sign',
    jobTitlePrefix: 'Shop Bill Receipt',
    isMilkModule: false,
    shouldShowCustomShopMeta: useCustomBrand,
  };
}
