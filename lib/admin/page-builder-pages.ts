export const PAGE_STATUSES = ['draft', 'published', 'archived'] as const;

export function mapWebsitePage(row: Record<string, unknown>) {
  return {
    id: row.id,
    slug: String(row.route ?? '').replace(/^\//, ''),
    title: row.title ?? null,
    status: PAGE_STATUSES.includes(row.status as never) ? row.status : 'draft',
    meta_title: row.meta_title ?? null,
    meta_desc: row.meta_desc ?? null,
  };
}
