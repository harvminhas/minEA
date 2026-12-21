"use client";

import { createContext, useContext } from "react";

/**
 * Model > Applications tells the add panels when they sit on that page, so the review step can show
 * "Add N apps" as its one primary action and report when the review / hosting step is on screen
 * (the page then hides the list underneath). Elsewhere (Ask, full-page setup) nothing changes.
 */
export type AddScreen = {
  onApplicationsPage: boolean;
  setFocus: (open: boolean) => void;
};

export const AddScreenContext = createContext<AddScreen>({ onApplicationsPage: false, setFocus: () => {} });

export function useAddScreen() {
  return useContext(AddScreenContext);
}
