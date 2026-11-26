import { Button } from "@/components/ui/button";

/**
 * Lets the viewer switch a chart between units. Quantities recorded in
 * different units (kg, pieces, sacks, ...) cannot be added together, so a chart
 * shows one unit at a time. Renders nothing when there is only one unit.
 */
export function UnitToggle({
  units,
  value,
  onChange,
}: {
  units: string[];
  value: string | undefined;
  onChange: (unit: string) => void;
}) {
  if (units.length < 2) return null;
  return (
    <div role="group" aria-label="Unit" className="flex flex-wrap gap-1">
      {units.map((u) => (
        <Button
          key={u}
          type="button"
          size="sm"
          variant={u === value ? "default" : "outline"}
          aria-pressed={u === value}
          className="h-7 px-2.5 text-xs"
          onClick={() => onChange(u)}
        >
          {u}
        </Button>
      ))}
    </div>
  );
}
