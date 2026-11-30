const nf = new Intl.NumberFormat('en-US');
export const formatNumber = (n) => nf.format(n);
export const formatCompact = (n) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
/** Money is stored in minor units (cents/piasters), like the backend. */
export const formatMoney = (minor, currency = 'EGP') =>
  `${currency} ${new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(minor / 100)}`;
export const formatPercent = (n, digits = 0) => `${(n * 100).toFixed(digits)}%`;
