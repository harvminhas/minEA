"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTenancy } from "@/lib/tenancy";
import { useOptionalAuth } from "@/lib/auth-context";
import {
  DEFAULT_HOME_FAVORITES,
  HOME_FAVORITES_EVENT,
  hasCustomHomeFavorites,
  homeFavoritesScope,
  homeFavoritesStorageKey,
  isHomeFavorite,
  loadHomeFavorites,
  MAX_HOME_FAVORITES,
  resetHomeFavorites,
  toggleHomeFavorite,
  type HomeFavoriteRef,
} from "@/lib/home-favorites";

/**
 * Home Favorites for the signed-in user in this workspace. Stars on Reports/Views and the home grid all
 * use this hook; a window event keeps every mounted copy in sync, and the storage event syncs other tabs.
 */
export function useHomeFavorites() {
  const { orgSlug, workspaceSlug } = useTenancy();
  const uid = useOptionalAuth()?.user?.uid ?? null;
  const scope = homeFavoritesScope(orgSlug, workspaceSlug, uid);
  const [list, setList] = useState<HomeFavoriteRef[]>(() => DEFAULT_HOME_FAVORITES.map((ref) => ({ ...ref })));
  const [custom, setCustom] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const sync = () => {
      setList(loadHomeFavorites(scope));
      setCustom(hasCustomHomeFavorites(scope));
    };
    sync();
    setReady(true);
    const onLocal = (event: Event) => {
      const detail = (event as CustomEvent<{ scopeKey?: string }>).detail;
      if (!detail?.scopeKey || detail.scopeKey === scope) sync();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === homeFavoritesStorageKey(scope)) sync();
    };
    window.addEventListener(HOME_FAVORITES_EVENT, onLocal);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(HOME_FAVORITES_EVENT, onLocal);
      window.removeEventListener("storage", onStorage);
    };
  }, [scope]);

  const toggle = useCallback((ref: HomeFavoriteRef) => setList(toggleHomeFavorite(scope, ref)), [scope]);
  const reset = useCallback(() => setList(resetHomeFavorites(scope)), [scope]);
  const has = useCallback((ref: HomeFavoriteRef) => isHomeFavorite(list, ref), [list]);

  return useMemo(
    () => ({ list, ready, custom, full: list.length >= MAX_HOME_FAVORITES, max: MAX_HOME_FAVORITES, has, toggle, reset }),
    [list, ready, custom, has, toggle, reset],
  );
}
