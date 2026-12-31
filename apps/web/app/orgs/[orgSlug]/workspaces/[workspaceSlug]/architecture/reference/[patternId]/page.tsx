"use client";

import { use } from "react";
import { ReferenceArchitectureDetail } from "@/components/reference-architectures/ReferenceArchitectureDetail";

export default function ReferenceArchitectureDetailPage({
  params,
}: {
  params: Promise<{ patternId: string }>;
}) {
  const { patternId } = use(params);
  return <ReferenceArchitectureDetail patternId={patternId} />;
}
