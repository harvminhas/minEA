import { objectsApi } from "@/lib/api-client";
import { listAllObjectsWith } from "@/lib/list-all-objects";
import type { ObjectListResponse } from "@minea/types";

/** Load every page of an objects list (see listAllObjectsWith). */
export function listAllObjects(
  orgSlug: string,
  workspaceSlug: string,
  params: { type?: string; status?: string; search?: string },
  token: string
): Promise<ObjectListResponse> {
  return listAllObjectsWith(objectsApi.list, orgSlug, workspaceSlug, params, token);
}
