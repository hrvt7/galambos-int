import type { Customer, PackagingType, TypeAlias } from './types';

// Unit values are rough market estimates for the demo, not Galambos data.
export const PACKAGING_TYPES: PackagingType[] = [
  { code: 'KLT3215', name: 'KLT 300×200×147', family: 'KLT', unitValueEur: 3.5 },
  { code: 'KLT4315', name: 'KLT 400×300×147', family: 'KLT', unitValueEur: 5.2 },
  { code: 'KLT6420', name: 'KLT 600×400×213', family: 'KLT', unitValueEur: 8.9 },
  { code: 'GLT1208', name: 'GLT 1200×800', family: 'GLT', unitValueEur: 95 },
  { code: 'GBOX', name: 'Gitterbox (rácsos konténer)', family: 'GBOX', unitValueEur: 180 },
];

// Fictional customer. Any resemblance to a real company is unintended.
export const CUSTOMERS: Customer[] = [
  {
    id: 'raba-parts',
    name: 'Rába-Parts Kft. (kitalált)',
    industry: 'Autóipari Tier-1',
    tolerancePct: 0.5,
    toleranceMinQty: 2,
  },
];

// How the customer names our packaging types in their own statement.
export const ALIASES: TypeAlias[] = [
  { customerId: 'raba-parts', aliasCode: '3215 KLT szürke', typeCode: 'KLT3215', status: 'approved' },
  { customerId: 'raba-parts', aliasCode: '4315-KLT', typeCode: 'KLT4315', status: 'approved' },
  { customerId: 'raba-parts', aliasCode: '6280 KLT kék', typeCode: 'KLT6420', status: 'approved' },
  { customerId: 'raba-parts', aliasCode: 'GLT 1208', typeCode: 'GLT1208', status: 'approved' },
  { customerId: 'raba-parts', aliasCode: 'Gitterbox', typeCode: 'GBOX', status: 'approved' },
];

export const typeByCode = (code: string): PackagingType => {
  const t = PACKAGING_TYPES.find((p) => p.code === code);
  if (!t) throw new Error(`Unknown packaging type: ${code}`);
  return t;
};
