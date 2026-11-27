export type Lang = 'en' | 'ta'

const LANG_KEY = 'factoryiq_lang_v1'

export function getSavedLang(): Lang {
  try {
    return localStorage.getItem(LANG_KEY) === 'ta' ? 'ta' : 'en'
  } catch {
    return 'en'
  }
}

export function saveLang(lang: Lang) {
  try {
    localStorage.setItem(LANG_KEY, lang)
  } catch {
    // ignore
  }
}

const DICT = {
  en: {
    // Salesman
    fieldOrders: 'Sri Sarvam Snacks · Field Orders',
    online: 'Online',
    offlineMode: 'Offline mode',
    newOrder: 'New Order',
    myOrders: 'My Orders',
    customerSales: 'Customer Sales',
    customer: 'Customer',
    inStock: 'In stock',
    packets: 'packets',
    packet: 'packet',
    submitOrder: 'Submit order',
    saveOffline: 'Save offline',
    sending: 'Sending...',
    quickOrderTitle: 'Quick Voice / Text Order',
    quickOrderPlaceholder: 'e.g. 150 murukku for Retailer A',
    applyToCart: 'Fill order',
    speak: 'Speak',
    listening: 'Listening...',
    offlineBanner: 'You are offline. Orders will be queued locally and synced automatically.',
    syncNow: 'Sync now',
    noOrders: 'No orders yet. Place your first order.',
    noConfirmedOrders: 'No confirmed orders yet.',
    totalLabel: 'total',

    // Production
    prodFloor: 'Sri Sarvam Snacks · Production Kitchen',
    prodSub: 'Materials, runs and variance',
    stockTab: 'Stock',
    newRunTab: 'New Run',
    runHistoryTab: 'Run History',
    purchaseTab: 'Purchase',
    stockSummary: 'Stock summary',
    stockSummarySub: 'Balances are the sum of every ledger movement (opening + purchases - production issues + production receipts - dispatches)',
    item: 'Item',
    type: 'Type',
    balance: 'Balance',
    avgCost: 'Avg cost',
    status: 'Status',
    lowReorder: 'Low - reorder',
    ok: 'OK',
    flagged: 'Flagged',
    productLabel: 'Product',
    batchCountLabel: 'Batch count (multiplier)',
    expiryLabel: 'Batch expiry date (optional)',
    material: 'Material',
    planned: 'Planned',
    actualIssued: 'Actual issued',
    variance: 'Variance',
    flag: 'Flag',
    outputAndCosts: 'Output and costs',
    goodPackets: 'Good packets produced',
    damagedPackets: 'Damaged packets / pouches',
    cartonsUsed: 'Cartons used',
    labourCost: 'Labour cost (Rs)',
    powerGasCost: 'Power + gas cost (Rs)',
    otherOverhead: 'Other overhead (Rs)',
    saveRun: 'Save run (updates stock automatically)',
    recordPurchase: 'Record purchase',
    recordPurchaseSub: 'Adds stock at the new rate; average cost is recalculated (supports kg/g and l/ml)',
    supplier: 'Supplier',
    quantity: 'Quantity',
    unit: 'Unit',
    rate: 'Rate',
    savePurchase: 'Save purchase',
  },
  ta: {
    // Salesman
    fieldOrders: 'ஸ்ரீ சர்வம் ஸ்நாக்ஸ் · கள ஆர்டர்கள்',
    online: 'இணையம் இணைப்பு',
    offlineMode: 'ஆஃப்லைன் நிலை',
    newOrder: 'புதிய ஆர்டர்',
    myOrders: 'என் ஆர்டர்கள்',
    customerSales: 'வாடிக்கையாளர் விற்பனை',
    customer: 'வாடிக்கையாளர்',
    inStock: 'கையிருப்பு',
    packets: 'பாக்கெட்டுகள்',
    packet: 'பாக்கெட்',
    submitOrder: 'ஆர்டர் அனுப்பு',
    saveOffline: 'ஆஃப்லைனில் சேமி',
    sending: 'அனுப்புகிறது...',
    quickOrderTitle: 'விரைவு குரல் / உரை ஆர்டர்',
    quickOrderPlaceholder: 'எ.கா: 150 murukku for Retailer A',
    applyToCart: 'நிரப்பு',
    speak: 'பேசு',
    listening: 'கேட்கிறது...',
    offlineBanner: 'இணையம் இல்லை. ஆர்டர்கள் சேமிக்கப்பட்டு இணையம் வந்ததும் தானாக அனுப்பப்படும்.',
    syncNow: 'இப்போது அனுப்பு',
    noOrders: 'இன்னும் ஆர்டர்கள் இல்லை.',
    noConfirmedOrders: 'உறுதியான ஆர்டர்கள் இல்லை.',
    totalLabel: 'மொத்தம்',

    // Production
    prodFloor: 'ஸ்ரீ சர்வம் ஸ்நாக்ஸ் · உற்பத்தி தளம்',
    prodSub: 'மூலப்பொருட்கள், உற்பத்தி & மாறுபாடு',
    stockTab: 'கையிருப்பு',
    newRunTab: 'புதிய உற்பத்தி',
    runHistoryTab: 'உற்பத்தி வரலாறு',
    purchaseTab: 'கொள்முதல்',
    stockSummary: 'கையிருப்பு சுருக்கம்',
    stockSummarySub: 'அனைத்து லெட்ஜர் பதிவுகளின் கூட்டுத்தொகை (தொடக்க + கொள்முதல் - உற்பத்தி + வரவு - விற்பனை)',
    item: 'பொருள்',
    type: 'வகை',
    balance: 'இருப்பு',
    avgCost: 'சராசரி விலை',
    status: 'நிலை',
    lowReorder: 'குறைவு - வாங்குக',
    ok: 'சரி',
    flagged: 'எச்சரிக்கை',
    productLabel: 'தயாரிப்பு',
    batchCountLabel: 'பேட்ச் எண்ணிக்கை',
    expiryLabel: 'காலாவதி தேதி (விருப்பம்)',
    material: 'மூலப்பொருள்',
    planned: 'திட்டமிட்டது',
    actualIssued: 'பயன்படுத்தியது',
    variance: 'வேறுபாடு',
    flag: 'குறியீடு',
    outputAndCosts: 'உற்பத்தி & செலவுகள்',
    goodPackets: 'நல்ல பாக்கெட்டுகள்',
    damagedPackets: 'சேதமான பாக்கெட்டுகள்',
    cartonsUsed: 'பயன்படுத்திய அட்டைப் பெட்டிகள்',
    labourCost: 'கூலி செலவு (ரூ)',
    powerGasCost: 'மின்சாரம் + எரிவாயு (ரூ)',
    otherOverhead: 'மற்ற செலவுகள் (ரூ)',
    saveRun: 'உற்பத்தியை சேமி (கையிருப்பு தானாக மாறும்)',
    recordPurchase: 'கொள்முதல் பதிவு',
    recordPurchaseSub: 'புதிய விலையில் கையிருப்பு சேரும்; சராசரி விலை கணக்கிடப்படும்',
    supplier: 'சப்ளையர்',
    quantity: 'அளவு',
    unit: 'அலகு',
    rate: 'விலை',
    savePurchase: 'கொள்முதலை சேமி',
  },
} as const

export type I18nKey = keyof typeof DICT.en

export function tr(lang: Lang, key: I18nKey): string {
  return DICT[lang][key]
}

const ITEM_TA: Record<string, string> = {
  'Flour': 'அரிசி/உளுந்து மாவு (Flour)',
  'Cooking oil': 'சமையல் எண்ணெய் (Oil)',
  'Salt and spice mix': 'உப்பு & மசாலா (Spice)',
  'Besan (Gram Flour)': 'கடலை மாவு (Besan)',
  'Raw Nendran Banana': 'நேந்திரன் வாழைக்காய் (Banana)',
  'Pure Cow Ghee': 'சுத்தமான நெய் (Ghee)',
  'Cardamom & Jaggery Mix': 'ஏலக்காய் & வெல்லம் (Jaggery)',
  '200g pouch': '200கி பை (Pouch)',
  '500g Zip Pouch': '500கி ஜிப் பை (Zip Pouch)',
  '250g Sweet Box': '250கி இனிப்பு பெட்டி (Sweet Box)',
  'Carton (20 packets)': 'அட்டைப் பெட்டி (Carton)',
  'Murukku 200g': 'முறுக்கு 200கி (Murukku 200g)',
  'Murukku 500g': 'முறுக்கு 500கி (Murukku 500g)',
  'Madras Mixture 200g': 'மெட்ராஸ் மிக்சர் 200கி (Mixture)',
  'Nendran Banana Chips 200g': 'வாழைக்காய் சிப்ஸ் 200கி (Chips)',
  'Ghee Mysore Pak 250g': 'நெய் மைசூர் பாக் 250கி (Mysore Pak)',
}

export function itemLabel(name: string, lang: Lang): string {
  return lang === 'ta' ? (ITEM_TA[name] ?? name) : name
}
