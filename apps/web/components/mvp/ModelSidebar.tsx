"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  Blocks,
  Bot,
  Boxes,
  Cable,
  Calendar,
  Cloud,
  Database,
  Layers,
  LayoutGrid,
  Lock,
  Map,
  Network,
  Server,
  Shield,
  Sparkles,
  Users,
} from "lucide-react";
import { useTenancy } from "@/lib/tenancy";
import { type ModelSection } from "@/lib/mvp-paths";
import { useModelNavExtras } from "@/lib/use-repository-nav-counts";
import { catalogStats } from "@/lib/model-catalog";
import { l2Capabilities } from "@/lib/capability-assessment";
import { useModelCatalog } from "@/lib/use-model-catalog";
import {
  BLUEPRINTS_HUB_PATH,
  SYSTEM_ARCHITECTURE_PATH,
  modelNavGroups,
  platformsCloudCount,
} from "@/lib/architecture-nav";
import { useOptionalAuth } from "@/lib/auth-context";
import { readSidebarCollapsed, writeSidebarCollapsed } from "@/lib/model-sidebar-collapsed";
import { groupBlueprintFamilies } from "@/lib/reference-architectures/versioning";
import { groupSystemArchitectureLayouts } from "@/lib/reference-architectures/system-layout";
import { ModelSidebarView, type SidebarIcon, type SidebarNavItem } from "@/components/mvp/ModelSidebarView";

/** Blueprints listed under BLUEPRINTS before "More…" links to the full hub. */
const SIDEBAR_BLUEPRINT_LIMIT = 3;

const ICONS: Record<string, SidebarIcon> = {
  overview: LayoutGrid,
  capabilities: Map,
  "data-model": Layers,
  "data-domains": Layers,
  "sensitive-data": Lock,
  applications: Boxes,
  "ai-agents": Bot,
  platforms: Cloud,
  servers: Server,
  "data-stores": Database,
  connections: Cable,
  vendors: Shield,
  people: Users,
  "reference-architectures": Blocks,
  "system-architecture": Network,
  roadmap: Calendar,
};

function useSubnavOpen() {
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("bubomap-model-subnav");
      if (raw) setOpen(JSON.parse(raw) as Record<string, boolean>);
    } catch {
      setOpen({});
    }
  }, []);

  const toggle = (key: string, next: boolean) => {
    setOpen((current) => {
      const updated = { ...current, [key]: next };
      window.localStorage.setItem("bubomap-model-subnav", JSON.stringify(updated));
      return updated;
    });
  };

  return { open, toggle };
}

export function ModelSidebar({
  active,
  collapsed: collapsedProp,
  onCollapsedChange,
  showcaseTooltip,
}: {
  active?: ModelSection;
  collapsed?: boolean;
  onCollapsedChange?: (next: boolean) => void;
  showcaseTooltip?: string;
}) {
  const pathname = usePathname();
  const { orgSlug, workspaceSlug, basePath } = useTenancy();
  const { data: extras } = useModelNavExtras(orgSlug ?? "", workspaceSlug ?? "");
  const catalog = useModelCatalog();
  const stats = catalogStats(catalog.data?.rows ?? []);
  const subnav = useSubnavOpen();
  const uid = useOptionalAuth()?.user?.uid ?? null;
  const [storedCollapsed, setStoredCollapsed] = useState(false);

  useEffect(() => {
    setStoredCollapsed(readSidebarCollapsed(window.localStorage, uid));
  }, [uid]);

  const collapsed = collapsedProp ?? storedCollapsed;
  const setCollapsed = (next: boolean) => {
    setStoredCollapsed(next);
    writeSidebarCollapsed(window.localStorage, next, uid);
    onCollapsedChange?.(next);
  };

  const objects = catalog.data?.objects;
  const countTypes = (types: string[]) => {
    if (!objects) return undefined;
    const wanted = new Set(types);
    return objects.filter((object) => wanted.has(object.type)).length;
  };

  const connections = countTypes(["integration_flow", "api", "event"]);
  const people = extras
    ? (extras["people/teams"] ?? 0) + (extras["people/contacts"] ?? 0)
    : undefined;
  const locations = catalog.data ? catalog.data.locations?.length ?? 0 : undefined;
  const platforms = countTypes(["cloud_service", "tool"]);

  const counts: Record<string, number | undefined> = {
    applications: countTypes(["application"]),
    "ai-agents": countTypes(["agent"]),
    platforms: platforms != null && locations != null ? platformsCloudCount(platforms, locations) : undefined,
    servers: countTypes(["model"]),
    connections,
    vendors: catalog.data ? stats.vendorCount : undefined,
    people,
    capabilities: catalog.data ? l2Capabilities(catalog.data.objects).length : undefined,
    "data-model": countTypes(["data_object"]),
    "sensitive-data": countTypes(["data_object"]),
    "data-stores": countTypes(["data_store"]),
    "data-domains": countTypes(["data_domain"]),
    roadmap: countTypes(["roadmap_item"]),
  };

  // One clean entry per Reference architecture family (system layouts are excluded).
  const blueprintFamilies = groupBlueprintFamilies(objects ?? []);
  const objectsById = new globalThis.Map((objects ?? []).map((o) => [o.id, o]));
  const systemLayouts = groupSystemArchitectureLayouts(objects ?? []).filter((f) => objectsById.has(f.systemId));
  const hubHref = `${basePath}${BLUEPRINTS_HUB_PATH}`;
  const systemsHref = `${basePath}${SYSTEM_ARCHITECTURE_PATH}`;

  const sections = modelNavGroups(basePath).map((group) => {
    const items = group.items.map((item): SidebarNavItem => ({
      label: item.label,
      href: item.href,
      icon: ICONS[item.key],
      count: counts[item.key],
      match: item.match,
      ...(item.key === "reference-architectures" || item.key === "system-architecture" ? { hubOnly: true } : {}),
    }));
    if (group.id === "architecture") {
      // Saved reference architectures are listed right under "Reference architectures".
      const listed: SidebarNavItem[] = [];
      for (const family of blueprintFamilies.slice(0, SIDEBAR_BLUEPRINT_LIMIT)) {
        listed.push({
          label: family.name,
          title: family.name,
          href: `${hubHref}/${family.primary.id}`,
          match: family.versions.map((v) => `${BLUEPRINTS_HUB_PATH}/${v.id}`),
          indent: true,
          hideWhenCollapsed: true,
        });
      }
      if (blueprintFamilies.length > SIDEBAR_BLUEPRINT_LIMIT) {
        listed.push({
          label: "More…",
          title: `All ${blueprintFamilies.length} reference architectures`,
          href: hubHref,
          match: [],
          indent: true,
          hideWhenCollapsed: true,
        });
      }
      const refIdx = items.findIndex((item) => item.href === hubHref);
      items.splice(refIdx + 1, 0, ...listed);

      // Saved live system architectures are listed right under "System architecture".
      const listedSystems: SidebarNavItem[] = [];
      for (const fam of systemLayouts.slice(0, SIDEBAR_BLUEPRINT_LIMIT)) {
        const sysObj = objectsById.get(fam.systemId)!;
        listedSystems.push({
          label: sysObj.name,
          title: sysObj.name,
          href: `${systemsHref}/${encodeURIComponent(fam.systemId)}`,
          match: [`${SYSTEM_ARCHITECTURE_PATH}/${fam.systemId}`, `${SYSTEM_ARCHITECTURE_PATH}/${encodeURIComponent(fam.systemId)}`],
          indent: true,
          hideWhenCollapsed: true,
          liveDot: true,
        });
      }
      if (systemLayouts.length > SIDEBAR_BLUEPRINT_LIMIT) {
        listedSystems.push({
          label: "More…",
          title: `All ${systemLayouts.length} system architectures`,
          href: systemsHref,
          match: [],
          indent: true,
          hideWhenCollapsed: true,
        });
      }
      const sysIdx = items.findIndex((item) => item.href === systemsHref);
      if (sysIdx >= 0) items.splice(sysIdx + 1, 0, ...listedSystems);
    }
    return { id: group.id, label: group.label, items };
  });

  const completenessLabel = catalog.data
    ? `Model ${stats.completeness}% complete`
    : catalog.isError
      ? "Model didn't load"
      : "Loading the model…";

  return (
    <ModelSidebarView
      pathname={pathname}
      active={active}
      basePath={basePath}
      collapsed={collapsed}
      onToggle={() => setCollapsed(!collapsed)}
      sections={sections}
      subnav={subnav}
      completeness={catalog.data ? stats.completeness : null}
      completenessLabel={completenessLabel}
      missing={catalog.data ? stats.missing : null}
      showcaseTooltip={showcaseTooltip}
    />
  );
}
