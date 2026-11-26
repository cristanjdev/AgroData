import * as React from "react";

/**
 * Keeps track of which unit a chart shows. Starts on the first unit in `units`
 * (the most-recorded one) and falls back to it if the chosen unit disappears
 * after the data changes.
 */
export function useUnitChoice(units: string[]): [string | undefined, (unit: string) => void] {
  const [chosen, setChosen] = React.useState<string | undefined>(undefined);
  const unit = chosen !== undefined && units.includes(chosen) ? chosen : units[0];
  return [unit, setChosen];
}
