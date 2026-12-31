"use client";

import { use } from "react";
import { LiveSystemDiagram } from "@/components/reference-architectures/LiveSystemDiagram";

export default function LiveSystemDiagramPage({
  params,
}: {
  params: Promise<{ systemId: string }>;
}) {
  const { systemId } = use(params);
  return <LiveSystemDiagram systemId={systemId} />;
}
