/** Model › Capabilities (/model/capabilities) edits the map; Views › Capability map (/views/capability-map) shows it; domain pages stay at /business/capabilities/domains/<id>, in the Model layout. */
export const NO_DOMAIN_ID = "no-domain";

export function isNoDomain(id: string): boolean {
  return id === NO_DOMAIN_ID;
}

export function capabilityMapPath(orgSlug: string, workspaceSlug: string): string {
  return `/orgs/${orgSlug}/workspaces/${workspaceSlug}/model/capabilities`;
}

/** The synthetic "No domain" card has no page. */
export function domainDetailPath(orgSlug: string, workspaceSlug: string, domainId: string, opts: { fromViews?: boolean } = {}): string | null {
  if (isNoDomain(domainId)) return null;
  const path = `/orgs/${orgSlug}/workspaces/${workspaceSlug}/business/capabilities/domains/${domainId}`;
  return opts.fromViews ? `${path}?from=views` : path;
}

/** Views › Capability map (the executive map). */
export function executiveMapPathFor(orgSlug: string, workspaceSlug: string): string {
  return `/orgs/${orgSlug}/workspaces/${workspaceSlug}/views/capability-map`;
}
