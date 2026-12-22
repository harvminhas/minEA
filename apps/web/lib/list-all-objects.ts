import type { ObjectListResponse } from "@minea/types";

/** Largest page the objects API allows (page_size le=200). */
export const OBJECT_LIST_MAX_PAGE_SIZE = 200;

type ListParams = { type?: string; status?: string; search?: string };

type ListFn = (
  orgSlug: string,
  workspaceSlug: string,
  params: ListParams & { page?: number; page_size?: number },
  token: string
) => Promise<ObjectListResponse>;

/**
 * Load every page of an objects list (the API defaults to 50 per page, max 200).
 * Page 1 is fetched first; remaining pages are fetched in parallel and merged,
 * deduplicated by id.
 */
export async function listAllObjectsWith(
  list: ListFn,
  orgSlug: string,
  workspaceSlug: string,
  params: ListParams,
  token: string
): Promise<ObjectListResponse> {
  const pageSize = OBJECT_LIST_MAX_PAGE_SIZE;
  const first = await list(orgSlug, workspaceSlug, { ...params, page: 1, page_size: pageSize }, token);
  const firstItems = first.items ?? [];
  const total = typeof first.total === "number" ? first.total : firstItems.length;

  let all = firstItems;
  if (total > firstItems.length && firstItems.length > 0) {
    const pageCount = Math.ceil(total / pageSize);
    const pages: number[] = [];
    for (let p = 2; p <= pageCount; p += 1) pages.push(p);
    const rest = await Promise.all(
      pages.map((page) => list(orgSlug, workspaceSlug, { ...params, page, page_size: pageSize }, token))
    );
    all = [...firstItems, ...rest.flatMap((r) => r.items ?? [])];
  }

  const seen = new Set<string>();
  const items = all.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });

  return { ...first, items, total: Math.max(total, items.length), page: 1, page_size: pageSize };
}
