"use client";

import { OwnerPicker } from "@/components/people/OwnerPicker";
import type { OwnershipValue } from "@/lib/owner-fields";

interface Props {
  value: OwnershipValue;
  onChange: (value: OwnershipValue) => void;
  required?: boolean;
  pocRequired?: boolean;
  keepContactOnTeamChange?: boolean;
  className?: string;
  teamLabel?: string;
  pocLabel?: string;
}

/** Owner team + point of contact, picked (or added) from People & teams and saved by id. */
export function OwnershipFields({
  value,
  onChange,
  required = true,
  pocRequired = false,
  keepContactOnTeamChange = false,
  className = "",
  teamLabel = "Owner (team)",
  pocLabel = "Point of contact (optional)",
}: Props) {
  return (
    <div className={`space-y-3 ${className}`}>
      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1">
          {teamLabel}
          {required && <span className="text-red-500"> *</span>}
        </label>
        <OwnerPicker
          mode="team"
          label={teamLabel}
          value={value.ownerTeamId ? { kind: "team", id: value.ownerTeamId, name: value.ownerTeamName } : null}
          legacyName={value.ownerTeamId ? null : value.ownerTeamName}
          noneLabel={required ? undefined : "No team"}
          onPick={(pick) => {
            const nextId = pick?.id ?? "";
            const teamChanged = nextId !== value.ownerTeamId;
            onChange({
              ...value,
              ownerTeamId: nextId,
              ownerTeamName: pick?.name ?? "",
              ...(teamChanged && !keepContactOnTeamChange ? { pointOfContactId: "", pointOfContactName: "" } : {}),
            });
          }}
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-gray-700 mb-1">
          {pocLabel}
          {pocRequired && <span className="text-red-500"> *</span>}
        </label>
        <OwnerPicker
          mode="person"
          label={pocLabel}
          value={value.pointOfContactId ? { kind: "person", id: value.pointOfContactId, name: value.pointOfContactName } : null}
          legacyName={value.pointOfContactId ? null : value.pointOfContactName}
          noneLabel={pocRequired ? undefined : "No person"}
          onPick={(pick) => onChange({ ...value, pointOfContactId: pick?.id ?? "", pointOfContactName: pick?.name ?? "" })}
        />
      </div>
    </div>
  );
}
