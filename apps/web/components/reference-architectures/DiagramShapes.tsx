"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  CONNECTION_SHAPES,
  ENTITY_ICON_PATHS,
  ENTITY_ROW_WIDTHS,
  chevronPoints,
  connectionLabelWidth,
  connectionShapeKind,
  cylinderGeometry,
  splitConnectionLabel,
  type ConnectionShapeKind,
} from "@/lib/reference-architectures/diagram-shapes";

function useSize() {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const parent = el.parentElement;
      const w = parent?.clientWidth ?? 0;
      const h = parent?.clientHeight ?? 0;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el.parentElement ?? el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

export function CylinderShape({ selected = false }: { selected?: boolean }) {
  const { ref, w, h } = useSize();
  const g = w > 0 && h > 0 ? cylinderGeometry(0, 0, w, h) : null;
  const stroke = selected ? "#5b4ce6" : "#c99a45";
  return (
    <svg
      ref={ref}
      aria-hidden="true"
      data-shape-background="cylinder"
      className="absolute inset-0 h-full w-full overflow-visible"
      style={{ pointerEvents: "none" }}
    >
      {g && (
        <>
          <path
            d={g.body}
            fill="#ffffff"
            stroke={stroke}
            strokeWidth={selected ? 2 : 1.5}
            style={{ pointerEvents: "visiblePainted" }}
          />
          <ellipse
            cx={g.cx}
            cy={g.cy}
            rx={g.rx}
            ry={g.ry}
            fill={selected ? "#ede9fe" : "#fde7b8"}
            stroke={stroke}
            strokeWidth={selected ? 2 : 1.5}
            style={{ pointerEvents: "visiblePainted" }}
          />
        </>
      )}
    </svg>
  );
}

export function ConnectionTypeIcon({ kind, size = 14 }: { kind: string; size?: number }) {
  const s = CONNECTION_SHAPES[connectionShapeKind(kind)];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={s.icon} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      {s.paths.map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

export function ConnectionTag({ name, kind }: { name: string; kind: string }) {
  const k = connectionShapeKind(kind);
  const s = CONNECTION_SHAPES[k];
  const { ref, w, h } = useSize();
  return (
    <span
      data-connection-tag={k}
      className="relative inline-flex min-h-[27px] max-w-full items-center gap-1.5 py-1 pl-[15px] pr-[18px] text-xs font-semibold text-slate-700"
    >
      <svg ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible">
        {w > 0 && <polygon points={chevronPoints(w, h)} fill={s.fill} stroke={s.stroke} strokeWidth={1.3} strokeLinejoin="round" />}
      </svg>
      <span className="relative shrink-0"><ConnectionTypeIcon kind={k} /></span>
      <span className="relative truncate min-w-0">{name}</span>
      <span className="relative shrink-0 text-[11px] font-medium text-slate-500">· {k}</span>
    </span>
  );
}

export function ConnectionLineLabel({ label, kind, x, y, highlighted = false }: { label: string; kind: ConnectionShapeKind; x: number; y: number; highlighted?: boolean }) {
  const s = CONNECTION_SHAPES[kind];
  const w = connectionLabelWidth(label);
  const h = 24;
  const left = x - w / 2;
  const top = y - h / 2;
  const name = splitConnectionLabel(label, kind);
  return (
    <>
      <polygon
        data-connection-tag={kind}
        points={chevronPoints(w, h, left, top)}
        fill="#ffffff"
        stroke={s.stroke}
        strokeWidth={highlighted ? 2 : 1.3}
        strokeLinejoin="round"
      />
      <g transform={`translate(${left + 14} ${y - 7}) scale(0.5833)`} fill="none" stroke={s.icon} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
        {s.paths.map((p) => (
          <path key={p} d={p} />
        ))}
      </g>
      <text x={(left + 32 + left + w - 12) / 2} y={y + 3.5} textAnchor="middle" fontSize="10" fontWeight="600" fill="#334155">
        {name}
        <tspan fill="#64748b" fontWeight="500"> · {kind}</tspan>
      </text>
    </>
  );
}

export function EntityIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      {ENTITY_ICON_PATHS.map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

export function EntityRows({ standalone = false }: { standalone?: boolean }) {
  const count = standalone ? 4 : 3;
  return (
    <span aria-hidden="true" data-entity-rows className="flex w-full flex-1 flex-col bg-white" style={{ borderRadius: "0 0 4px 4px", overflow: "hidden" }}>
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className="flex w-full flex-1 items-stretch"
          style={{ minHeight: standalone ? 14 : 11, borderBottom: i === count - 1 ? undefined : "1px solid #ece5d9" }}
        >
          <span className="flex w-[22%] shrink-0 items-center border-r border-[#ece5d9] pl-2">
            <span className="block h-[3px] w-2 rounded-full bg-[#e7e1d7]" />
          </span>
          <span className="flex flex-1 items-center pl-2">
            <span className="block h-[3px] rounded-full bg-[#e7e1d7]" style={{ width: `${ENTITY_ROW_WIDTHS[i % ENTITY_ROW_WIDTHS.length]}%` }} />
          </span>
        </span>
      ))}
    </span>
  );
}

export function EntityCardContent({ name }: { name: string }) {
  return (
    <>
      <span className="flex w-full items-center gap-1.5 border-b border-[#e8cf9f] bg-[#fde7b8] px-2 py-1 text-left text-xs font-semibold text-[#78350f]" style={{ borderRadius: "4px 4px 0 0" }}>
        <EntityIcon />
        <span className="truncate">{name}</span>
      </span>
      <EntityRows />
    </>
  );
}

export function ShapeLegendIcon({ shape }: { shape: "store" | "entity" | "platform" }) {
  if (shape === "store") {
    return (
      <svg width="13" height="14" viewBox="0 0 13 14" aria-hidden="true">
        <path d="M1 3v8c0 2 11 2 11 0V3" fill="#fff" stroke="#c99a45" strokeWidth="1.1" />
        <ellipse cx="6.5" cy="3" rx="5.5" ry="2" fill="#fde7b8" stroke="#c99a45" strokeWidth="1.1" />
      </svg>
    );
  }
  if (shape === "entity") {
    return (
      <svg width="14" height="13" viewBox="0 0 14 13" aria-hidden="true">
        <rect x=".75" y=".75" width="12.5" height="11.5" rx="1" fill="#fff" stroke="#c99a45" />
        <path d="M1 1h12v3.5H1z" fill="#fcd995" />
        <path d="M1 8.5h12M5 4.5V12" stroke="#d6cbbc" />
      </svg>
    );
  }
  return <span className="inline-block h-2.5 w-3.5 rounded-[2px] border border-t-2 border-slate-300 border-t-indigo-600 bg-white" />;
}

export function ConnectionLegendIcon() {
  return (
    <svg width="17" height="11" viewBox="0 0 17 11" aria-hidden="true">
      <polygon points="1,1 13,1 16,5.5 13,10 1,10 4,5.5" fill="#eff6ff" stroke="#3b82f6" />
    </svg>
  );
}
