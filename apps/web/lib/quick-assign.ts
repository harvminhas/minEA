import type { MinEAObject, Relationship } from "@minea/types";
import type { QueryClient } from "@tanstack/react-query";
import { objectsApi, relationshipsApi } from "@/lib/api-client";
import { applyCatalogWrite } from "@/lib/use-model-catalog";
import { REGISTRY, SYSTEM_LIFECYCLE_OPTIONS } from "@/lib/fields/registry";
import { ownershipFromEntity, ownershipToPayload, type OwnershipValue } from "@/lib/owner-fields";
import { readCostLines } from "@/lib/cost/math";
import { withQuickCostLine } from "@/lib/cost/quick-cost";
import type { OwnerPick } from "@/lib/owner-picker";

export type QuickAttr = "owner" | "hosting" | "lifecycle" | "criticality" | "vendor" | "capabilities" | "cost" | "renewal";

export const QUICK_ATTR_LABEL: Record<QuickAttr, string> = {
  owner: "Owner",
  hosting: "Hosting",
  lifecycle: "Lifecycle",
  criticality: "Criticality",
  vendor: "Vendor",
  capabilities: "Capabilities",
  cost: "Cost",
  renewal: "Renewal",
};

/** Hosting chips: the ModelDetailPanel choices, named the way the Add cards and setup name them. */
export const HOSTING_CHIPS = [
  { value: "saas", label: "SaaS" },
  { value: "own_cloud", label: "Our cloud" },
  { value: "on_premise", label: "Our server" },
  { value: "desktop", label: "People's computers" },
];

export const LIFECYCLE_CHIPS = SYSTEM_LIFECYCLE_OPTIONS.map((option) => ({ value: option.value, label: option.label }));

export const CRITICALITY_CHIPS = (REGISTRY.application.find((def) => def.key === "criticality")?.options ?? []).map((option) => ({
  value: option.value,
  label: option.label,
}));

export type QuickValue =
  | { attr: "owner"; pick: OwnerPick | null }
  | { attr: "hosting" | "lifecycle" | "criticality"; value: string | null }
  | { attr: "vendor"; party: { id: string; name: string } | null }
  | { attr: "renewal"; value: string | null }
  | { attr: "cost"; cents: number }
  | { attr: "capabilities"; capabilityId: string; capabilityType: string; linked: boolean };

type Ctx = { orgSlug: string; workspaceSlug: string; token: string; queryClient: QueryClient; actor: string };

function suppliedBy(rels: Relationship[], appId: string) {
  return rels.filter((rel) => rel.type === "supplied_by" && rel.from_object_id === appId);
}

/** Find or create the vendor record, the same way the detail panel's Vendor field does. */
export async function ensureVendor(name: string, objects: MinEAObject[], ctx: Ctx): Promise<MinEAObject> {
  const found = objects.find((item) => item.type === "external_party" && item.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (found) return found;
  const party = await objectsApi.create(ctx.orgSlug, ctx.workspaceSlug, { type: "external_party", name: name.trim(), properties: {} }, ctx.token);
  applyCatalogWrite(ctx.queryClient, ctx.orgSlug, ctx.workspaceSlug, { object: party });
  return party;
}

/** Apply one value to one app using the same writes as ModelDetailPanel's field editors. */
export async function applyQuickValue(app: MinEAObject, value: QuickValue, rels: Relationship[], ctx: Ctx) {
  const { orgSlug, workspaceSlug, token, queryClient } = ctx;
  const write = (object: MinEAObject) => applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { object });
  switch (value.attr) {
    case "owner": {
      let next: OwnershipValue;
      if (!value.pick) {
        next = { ownerTeamId: "", ownerTeamName: "", pointOfContactId: "", pointOfContactName: "" };
      } else if (value.pick.kind === "team") {
        next = { ...ownershipFromEntity(app), ownerTeamId: value.pick.id, ownerTeamName: value.pick.name };
      } else {
        next = { ...ownershipFromEntity(app), pointOfContactId: value.pick.id, pointOfContactName: value.pick.name };
      }
      write(await objectsApi.update(orgSlug, workspaceSlug, app.id, ownershipToPayload(next), token));
      return;
    }
    case "lifecycle":
      write(await objectsApi.update(orgSlug, workspaceSlug, app.id, { status: value.value } as Parameters<typeof objectsApi.update>[3], token));
      return;
    case "criticality":
    case "hosting":
    case "renewal": {
      const key = value.attr === "renewal" ? "contract_renewal" : value.attr === "hosting" ? "hosting_model" : "criticality";
      write(await objectsApi.update(orgSlug, workspaceSlug, app.id, { properties: { [key]: value.value } }, token));
      return;
    }
    case "cost": {
      const cost_lines = withQuickCostLine(readCostLines(app.properties as Record<string, unknown>), {
        cents: value.cents,
        vendor: typeof (app.properties as Record<string, unknown>)?.vendor === "string" ? ((app.properties as Record<string, unknown>).vendor as string) : null,
        actor: ctx.actor,
        id: crypto.randomUUID(),
        now: new Date().toISOString(),
      });
      write(await objectsApi.update(orgSlug, workspaceSlug, app.id, { properties: { cost_lines } }, token));
      return;
    }
    case "vendor": {
      for (const rel of suppliedBy(rels, app.id)) {
        if (value.party && rel.to_object_id === value.party.id) continue;
        await relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token);
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
      }
      if (value.party && !suppliedBy(rels, app.id).some((rel) => rel.to_object_id === value.party!.id)) {
        const created = await relationshipsApi.create(
          orgSlug,
          workspaceSlug,
          { type: "supplied_by", from_object_id: app.id, from_type: app.type, to_object_id: value.party.id, to_type: "external_party" } as Parameters<typeof relationshipsApi.create>[2],
          token
        );
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: created });
      }
      write(await objectsApi.update(orgSlug, workspaceSlug, app.id, { properties: { vendor: value.party?.name ?? null } }, token));
      return;
    }
    case "capabilities": {
      const existing = rels.filter((rel) => rel.type === "supported_by" && rel.to_object_id === app.id && rel.from_object_id === value.capabilityId);
      if (value.linked && existing.length === 0) {
        const created = await relationshipsApi.create(
          orgSlug,
          workspaceSlug,
          { type: "supported_by", from_object_id: value.capabilityId, from_type: value.capabilityType, to_object_id: app.id, to_type: app.type } as Parameters<typeof relationshipsApi.create>[2],
          token
        );
        applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { relationship: created });
      }
      if (!value.linked) {
        for (const rel of existing) {
          await relationshipsApi.delete(orgSlug, workspaceSlug, rel.id, token);
          applyCatalogWrite(queryClient, orgSlug, workspaceSlug, { removeRelationshipId: rel.id });
        }
      }
      return;
    }
  }
}

export function invalidateAfterQuick(queryClient: QueryClient, orgSlug: string, workspaceSlug: string) {
  queryClient.invalidateQueries({ queryKey: ["objects", orgSlug, workspaceSlug] });
  queryClient.invalidateQueries({ queryKey: ["relationships"] });
  queryClient.invalidateQueries({ queryKey: ["teams", orgSlug, workspaceSlug] });
  queryClient.invalidateQueries({ queryKey: ["people-contacts", orgSlug, workspaceSlug] });
}
