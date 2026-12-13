"use client";

import { Suspense } from "react";
import { ExecutiveCapabilityMap } from "@/components/views/ExecutiveCapabilityMap";

/** Views › Capability map: the executive map, full width (Model › Capabilities is where it is edited). */
export default function CapabilityMapViewPage() {
  return (
    <Suspense fallback={null}>
      <ExecutiveCapabilityMap />
    </Suspense>
  );
}
