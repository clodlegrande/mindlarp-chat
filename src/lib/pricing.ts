export interface PricingPlan {
  id: 'pro' | 'plus' | 'studio';
  name: string;
  usd: string;
  rub: string;
  multiplier: string;
  tagline: string;
  quota: string;
  popular: boolean;
  features: readonly string[];
}

// Mirrors mindlarp.com/pricing: USD headline, RUB equivalent underneath.
export const PRICING_PLANS: readonly PricingPlan[] = [
  {
    id: 'pro',
    name: 'Pro',
    usd: '$19',
    rub: '1,600 ₽',
    multiplier: '12.5× Free',
    tagline: 'For everyday work, research & coding.',
    quota: '250 requests / week',
    popular: false,
    features: [
      '250 requests / week (12.5× Free)',
      'All 250/wk usable in Agent & Coding',
      '2× longer answers (8,192 tokens)',
      '24-step Coding & 12-step Agent loops',
    ],
  },
  {
    id: 'plus',
    name: 'Plus',
    usd: '$79',
    rub: '6,600 ₽',
    multiplier: '50× Free',
    tagline: 'Best value for builders & heavy agent workflows.',
    quota: '1,000 requests / week',
    popular: true,
    features: [
      '1,000 requests / week (50× Free)',
      'All 1,000/wk usable in Agent & Coding',
      'Full 8,192-token outputs & artifacts',
      'Shared across MindLarp Chat & API',
    ],
  },
  {
    id: 'studio',
    name: 'Studio',
    usd: '$120',
    rub: '10,000 ₽',
    multiplier: '125× Free',
    tagline: 'Maximum headroom for intensive daily work.',
    quota: '2,500 requests / week',
    popular: false,
    features: [
      '2,500 requests / week (125× Free)',
      'Highest weekly capacity for Coding & API',
      'Full 8,192-token outputs & 24-step loops',
      'Shared across all MindLarp services',
    ],
  },
] as const;

export interface ComparisonRow {
  feature: string;
  free: string;
  pro: string;
  plus: string;
  studio: string;
  highlight?: boolean;
}

export const PLAN_COMPARISON: readonly ComparisonRow[] = [
  {
    feature: 'Weekly requests',
    free: '20 / week',
    pro: '250 / week',
    plus: '1,000 / week',
    studio: '2,500 / week',
    highlight: true,
  },
  {
    feature: 'Agent & Coding allowance',
    free: '5 / week',
    pro: 'All 250 / week',
    plus: 'All 1,000 / week',
    studio: 'All 2,500 / week',
    highlight: true,
  },
  {
    feature: 'Coding agent depth',
    free: 'Up to 12 steps',
    pro: 'Up to 24 steps',
    plus: 'Up to 24 steps',
    studio: 'Up to 24 steps',
  },
  {
    feature: 'General agent depth',
    free: 'Up to 6 steps',
    pro: 'Up to 12 steps',
    plus: 'Up to 12 steps',
    studio: 'Up to 12 steps',
  },
  {
    feature: 'Max output per reply',
    free: '4,096 tokens',
    pro: '8,192 tokens',
    plus: '8,192 tokens',
    studio: '8,192 tokens',
  },
  {
    feature: 'PDF, PPTX, DOCX & HTML artifacts',
    free: 'Included',
    pro: 'Included',
    plus: 'Included',
    studio: 'Included',
  },
  {
    feature: 'Shared MindLarp & API access',
    free: 'Included',
    pro: 'Included',
    plus: 'Included',
    studio: 'Included',
  },
];
