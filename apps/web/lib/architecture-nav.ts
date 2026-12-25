/** Hub path for Blueprints (stored as reference architectures; route kept for compatibility). */
export const BLUEPRINTS_HUB_PATH = "/strategy/reference-architectures";

/** Model sidebar groups. */

import { modelPath } from "@/lib/mvp-paths";

export type NavGroupId = "overview" | "business" | "technology" | "blueprints" | "plan" | "organisation";

export type ModelNavItem = {
  key: string;
  label: string;
  href: string;
  match: string[];
};

export type ModelNavGroup = {
  id: NavGroupId;
  /** Null means no section label (Overview sits alone at the top). */
  label: string | null;
  items: ModelNavItem[];
};

/**
 * Products, Journeys and the retired product-capability heatmap are not listed.
 * Their direct URLs still render.
 */
export function modelNavGroups(basePath: string): ModelNavGroup[] {
  return [
    {
      id: "overview",
      label: null,
      items: [
        { key: "overview", label: "Overview", href: modelPath(basePath, "overview"), match: ["/model/overview"] },
      ],
    },
    {
      id: "business",
      label: "Business",
      items: [
        { key: "capabilities", label: "Capability map", href: `${basePath}/model/capabilities`, match: ["/model/capabilities", "/business/capabilities"] },
        {
          key: "data-model",
          label: "Data model",
          href: `${basePath}/data/data-domains`,
          match: ["/data/data-domains", "/data/data-objects", "/data/model", "/data/domains", "/data/sensitive-data"],
        },
      ],
    },
    {
      id: "technology",
      label: "Technology",
      items: [
        {
          key: "applications",
          label: "Applications",
          href: modelPath(basePath, "applications"),
          match: ["/application/applications", "/application/components", "/model/applications"],
        },
        {
          key: "ai-agents",
          label: "AI Agents",
          href: modelPath(basePath, "agents"),
          match: ["/model/agents", "/model/ai-models"],
        },
        {
          key: "platforms",
          label: "Platforms & cloud",
          href: modelPath(basePath, "platforms"),
          match: ["/model/platforms", "/model/locations"],
        },
        { key: "servers", label: "Servers & devices", href: modelPath(basePath, "servers"), match: ["/model/servers", "/model/infrastructure"] },
        { key: "data-stores", label: "Data stores", href: `${basePath}/data/data-stores`, match: ["/data/data-stores"] },
        {
          key: "connections",
          label: "Connections",
          href: modelPath(basePath, "connections"),
          match: ["/integration/", "/model/connections"],
        },
      ],
    },
    {
      id: "blueprints",
      label: "Blueprints",
      items: [
        // Blueprint links (first 3) and More… are added from the workspace catalog in ModelSidebar.
        { key: "blueprints-draw", label: "Draw with AI", href: `${basePath}/strategy/reference-architectures?draw=1`, match: [BLUEPRINTS_HUB_PATH] },
      ],
    },
    {
      id: "plan",
      label: "Plan",
      items: [
        { key: "roadmap", label: "Roadmaps", href: `${basePath}/strategy/roadmaps`, match: ["/strategy/roadmaps"] },
      ],
    },
    {
      id: "organisation",
      label: "Organisation",
      items: [
        { key: "vendors", label: "Vendors & contracts", href: modelPath(basePath, "vendors"), match: ["/model/vendors"] },
        { key: "people", label: "People & teams", href: modelPath(basePath, "owners"), match: ["/people/", "/model/owners"] },
      ],
    },
  ];
}

/** Platforms & cloud badge is platforms plus locations (locations are folded into that page). */
export function platformsCloudCount(platformCount: number, locationCount: number): number {
  return platformCount + locationCount;
}

/** @deprecated Use modelNavGroups. Kept for any leftover imports during the cutover. */
export function architectureItems(basePath: string): ModelNavItem[] {
  return modelNavGroups(basePath).flatMap((group) => group.items).filter((item) => item.key !== "overview");
}

/** @deprecated Use modelNavGroups. */
export function visibleArchitectureItems(items: ModelNavItem[]): ModelNavItem[] {
  return items;
}
