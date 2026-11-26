import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Users,
  Map,
  Sprout,
  Wheat,
  Ruler,
  Scale,
  Beef,
  Fish,
  Waves,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeader } from "@/components/shared/PageHeader";
import { StatCard } from "@/components/shared/StatCard";
import { UnitToggle } from "@/components/shared/UnitToggle";
import { useUnitChoice } from "@/hooks/useUnitChoice";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingState, EmptyState, ErrorState } from "@/components/shared/states";
import { formatNumber } from "@/lib/utils";
import { useAuth } from "@/hooks/useAuth";
import {
  buildYieldTrend,
  fetchDashboardBreakdowns,
  fetchDashboardSummary,
  rowsForUnit,
  splitUnitTotals,
  unitsByRecords,
  type UnitTotal,
} from "@/features/analytics";

const PIE_COLORS = ["#1b9e4b", "#5cb85c", "#84cc16", "#22c55e", "#15803d", "#65a30d", "#a3e635", "#16a34a"];

const fmt2 = (n: number) => formatNumber(n, 2);

/** A stat card for a quantity that may be recorded in several units. */
function UnitStatCard({
  label,
  totals,
  icon,
  accent,
  hint,
}: {
  label: string;
  totals: UnitTotal[];
  icon: React.ComponentProps<typeof StatCard>["icon"];
  accent: React.ComponentProps<typeof StatCard>["accent"];
  hint: string;
}) {
  const { primary, others } = splitUnitTotals(totals, fmt2);
  return (
    <StatCard
      label={label}
      value={primary}
      icon={icon}
      accent={accent}
      hint={others ?? hint}
    />
  );
}

/** Card header with a title and, when the data has several units, a unit picker. */
function ChartHeader({
  title,
  units,
  unit,
  onUnit,
}: {
  title: string;
  units?: string[];
  unit?: string;
  onUnit?: (u: string) => void;
}) {
  return (
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
      <CardTitle>
        {title}
        {unit && <span className="ml-1 font-normal text-muted-foreground">({unit})</span>}
      </CardTitle>
      {units && onUnit && <UnitToggle units={units} value={unit} onChange={onUnit} />}
    </CardHeader>
  );
}

export default function DashboardPage() {
  const { profile } = useAuth();
  const summary = useQuery({ queryKey: ["dashboard-summary"], queryFn: fetchDashboardSummary });
  const breakdowns = useQuery({
    queryKey: ["dashboard-breakdowns"],
    queryFn: fetchDashboardBreakdowns,
  });

  const s = summary.data;
  const b = breakdowns.data;

  const cropUnits = React.useMemo(() => unitsByRecords(b?.yieldByCrop ?? []), [b]);
  const [cropUnit, setCropUnit] = useUnitChoice(cropUnits);
  const trendUnits = React.useMemo(() => unitsByRecords(b?.yieldTrend ?? []), [b]);
  const [trendUnit, setTrendUnit] = useUnitChoice(trendUnits);
  const catchUnits = React.useMemo(() => unitsByRecords(b?.fishCatchBySubsector ?? []), [b]);
  const [catchUnit, setCatchUnit] = useUnitChoice(catchUnits);
  const aquaUnits = React.useMemo(() => unitsByRecords(b?.aquacultureBySpecies ?? []), [b]);
  const [aquaUnit, setAquaUnit] = useUnitChoice(aquaUnits);

  const byCrop = cropUnit ? rowsForUnit(b?.yieldByCrop ?? [], cropUnit) : [];
  const byCatch = catchUnit ? rowsForUnit(b?.fishCatchBySubsector ?? [], catchUnit) : [];
  const byAqua = aquaUnit ? rowsForUnit(b?.aquacultureBySpecies ?? [], aquaUnit) : [];
  // With no harvest yet (no unit), the yield series is empty and area still plots.
  const trendData = b ? buildYieldTrend(b.yieldTrend, b.areaTrend, trendUnit ?? "") : [];

  return (
    <div>
      <PageHeader
        title={`Welcome${profile ? `, ${profile.first_name}` : ""}`}
        description="Overview of agricultural data and key performance indicators for the OMA."
      />

      {summary.isLoading ? (
        <LoadingState label="Loading dashboard…" />
      ) : summary.isError ? (
        <ErrorState
          message={summary.error instanceof Error ? summary.error.message : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard label="Registered Farmers" value={formatNumber(s?.farmerCount)} icon={Users} accent="primary" />
          <StatCard label="Farms" value={formatNumber(s?.farmCount)} icon={Map} accent="emerald" />
          <StatCard label="Crop Types" value={formatNumber(s?.cropCount)} icon={Sprout} accent="sky" />
          <StatCard label="Active Plantings" value={formatNumber(s?.activePlantings)} icon={Wheat} accent="amber" />
          <StatCard
            label="Total Area Planted"
            value={`${formatNumber(s?.totalAreaPlanted, 2)} ha`}
            icon={Ruler}
            accent="primary"
          />
          <UnitStatCard
            label="Total Yield Recorded"
            totals={s?.totalYield ?? []}
            icon={Scale}
            accent="emerald"
            hint="aggregate harvested quantity"
          />
          <StatCard
            label="Livestock & Poultry Inventory"
            value={formatNumber(s?.animalInventory)}
            icon={Beef}
            accent="amber"
            hint="recorded animal count"
          />
          <UnitStatCard
            label="Fish Catch Recorded"
            totals={s?.fishCatch ?? []}
            icon={Fish}
            accent="sky"
            hint="aggregate municipal catch"
          />
          <UnitStatCard
            label="Aquaculture Harvest"
            totals={s?.aquacultureHarvest ?? []}
            icon={Waves}
            accent="primary"
            hint="aggregate cycle harvest"
          />
        </div>
      )}

      {breakdowns.isLoading ? (
        <LoadingState label="Loading charts…" />
      ) : breakdowns.isError ? (
        <div className="mt-6">
          <ErrorState
            message={breakdowns.error instanceof Error ? breakdowns.error.message : undefined}
          />
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <ChartHeader
              title="Crop Production Distribution"
              units={cropUnits}
              unit={cropUnit}
              onUnit={setCropUnit}
            />
            <CardContent>
              {byCrop.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <PieChart>
                    <Pie
                      data={byCrop}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      outerRadius={100}
                      label={(e) => e.name}
                    >
                      {byCrop.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: number) => `${fmt2(v)} ${cropUnit}`} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No harvest data yet" description="Record harvests to see distribution." />
              )}
            </CardContent>
          </Card>

          <Card>
            <ChartHeader title="Area Planted by Barangay (ha)" />
            <CardContent>
              {b && b.areaByBarangay.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={b.areaByBarangay.slice(0, 8)}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" fontSize={12} interval={0} angle={-20} textAnchor="end" height={60} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(v: number) => `${fmt2(v)} ha`} />
                    <Bar dataKey="value" fill="#1b9e4b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No planting data yet" description="Record plantings to compare barangays." />
              )}
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <ChartHeader
              title="Yearly Yield & Area Trend"
              units={trendUnits}
              unit={trendUnit}
              onUnit={setTrendUnit}
            />
            <CardContent>
              {trendData.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <LineChart data={trendData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="period" fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(v: number) => fmt2(v)} />
                    <Legend />
                    <Line
                      type="monotone"
                      dataKey="yield"
                      name={trendUnit ? `Yield (${trendUnit})` : "Yield"}
                      stroke="#1b9e4b"
                      strokeWidth={2}
                    />
                    <Line type="monotone" dataKey="area" name="Area (ha)" stroke="#0ea5e9" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No trend data yet" description="Historical trends appear as records accumulate." />
              )}
            </CardContent>
          </Card>

          <Card>
            <ChartHeader title="Livestock & Poultry Inventory by Species" />
            <CardContent>
              {b && b.livestockBySpecies.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={b.livestockBySpecies.slice(0, 8)}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" fontSize={12} interval={0} angle={-20} textAnchor="end" height={60} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(v: number) => formatNumber(v)} />
                    <Bar dataKey="value" name="Inventory" fill="#d97706" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No livestock data yet" description="Record livestock inventory to see species distribution." />
              )}
            </CardContent>
          </Card>

          <Card>
            <ChartHeader
              title="Fish Catch by Subsector"
              units={catchUnits}
              unit={catchUnit}
              onUnit={setCatchUnit}
            />
            <CardContent>
              {byCatch.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <PieChart>
                    <Pie
                      data={byCatch}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      outerRadius={100}
                      label={(e) => e.name}
                    >
                      {byCatch.map((_, i) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: number) => `${fmt2(v)} ${catchUnit}`} />
                  </PieChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No fish catch data yet" description="Record fish catch to see subsector distribution." />
              )}
            </CardContent>
          </Card>

          <Card className="lg:col-span-2">
            <ChartHeader
              title="Aquaculture Harvest by Species"
              units={aquaUnits}
              unit={aquaUnit}
              onUnit={setAquaUnit}
            />
            <CardContent>
              {byAqua.length > 0 ? (
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={byAqua.slice(0, 8)}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" fontSize={12} interval={0} angle={-20} textAnchor="end" height={60} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(v: number) => `${fmt2(v)} ${aquaUnit}`} />
                    <Bar dataKey="value" name="Harvest" fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <EmptyState title="No aquaculture harvest yet" description="Record harvested culture cycles to see species distribution." />
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
