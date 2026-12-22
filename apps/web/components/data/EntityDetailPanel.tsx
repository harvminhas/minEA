"use client";

import { DataObjectDetail } from "@/components/data/DataObjectDetail";
import type { ObjectDrawerTabId } from "@/components/risk/ObjectDrawerTabs";

interface Props {
  entityId: string;
  initialTab?: ObjectDrawerTabId;
  onClose: () => void;
  onUpdate: () => void;
}

export function EntityDetailPanel(props: Props) {
  return <DataObjectDetail {...props} />;
}
