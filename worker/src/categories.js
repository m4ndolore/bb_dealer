/**
 * Category definitions and discount thresholds (ESM port)
 */

export const CATEGORIES = {
  laptops: {
    name: 'Laptops',
    keywords: [
      'laptop', 'notebook',
      'macbook', 'macbook pro', 'macbook air',
      'chromebook', 'ultrabook',
      'omnibook', 'spectre', 'envy', 'pavilion', 'omen',
      'thinkpad', 'ideapad', 'yoga', 'legion',
      'xps', 'inspiron', 'latitude', 'alienware',
      'zenbook', 'vivobook', 'rog', 'tuf',
      'swift', 'nitro', 'predator',
      'surface laptop', 'surface book',
      'gram',
      'razer blade',
    ],
    goodDeal: 20,
    greatDeal: 25
  },
  desktops: {
    name: 'Desktops',
    keywords: [
      'desktop', 'tower', 'all-in-one', 'aio',
      'imac', 'mac mini', 'mac studio', 'mac pro',
      'optiplex', 'precision tower',
      'thinkcentre', 'thinkstation',
      'prodesk', 'elitedesk', 'z workstation',
      'intel nuc', 'mini pc', 'beelink', 'geekom',
      'raspberry pi',
    ],
    goodDeal: 20,
    greatDeal: 30
  },
  tablets: {
    name: 'Tablets',
    keywords: ['ipad', 'ipad pro', 'ipad air', 'tablet', 'surface pro', 'surface go', 'galaxy tab'],
    goodDeal: 20,
    greatDeal: 25
  },
  memory: {
    name: 'Memory',
    keywords: ['ram module', 'memory module', 'ddr4', 'ddr5', 'sodimm', 'dimm'],
    goodDeal: 25,
    greatDeal: 40
  },
  storage: {
    name: 'Storage',
    keywords: ['ssd', 'nvme', 'nas', 'hard drive', 'external drive', 'flash drive', 'portable drive'],
    goodDeal: 25,
    greatDeal: 40
  }
};

export function detectCategory(text) {
  const lowerText = text.toLowerCase();
  for (const [categoryId, config] of Object.entries(CATEGORIES)) {
    for (const keyword of config.keywords) {
      if (matchesKeyword(lowerText, keyword)) {
        return categoryId;
      }
    }
  }
  return null;
}

function matchesKeyword(text, keyword) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(text);
}

export function getThresholds(categoryId) {
  const category = CATEGORIES[categoryId];
  if (!category) return { goodDeal: 20, greatDeal: 30 };
  return { goodDeal: category.goodDeal, greatDeal: category.greatDeal };
}

export function getDealBadge(discount, categoryId) {
  const { goodDeal, greatDeal } = getThresholds(categoryId);
  if (discount >= greatDeal) return 'great';
  if (discount >= goodDeal) return 'good';
  return null;
}
