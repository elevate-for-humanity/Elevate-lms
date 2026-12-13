type CatalogPrice = {
  price?: number | string | null;
  tuition?: number | string | null;
  total_cost?: number | string | null;
};

// Keep zero distinct from a missing price. The caller determines whether a
// free offering is allowed, while display and billing share field precedence.
export function catalogTuitionDollars(row: CatalogPrice): number {
  return Number(row.price ?? row.tuition ?? row.total_cost ?? 0);
}

export function isVehicleTraining(slug: string): boolean {
  return slug === 'automotive-technician' || slug === 'diesel-mechanic';
}
