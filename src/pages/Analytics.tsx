import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { LoadingState, EmptyState } from "@/components/shared/states";
import { UnitToggle } from "@/components/shared/UnitToggle";
import { useUnitChoice } from "@/hooks/useUnitChoice";
import { formatDate, formatNumber } from "@/lib/utils";
import {
  buildYieldTrend,
  fetchAquacultureStatistics,
  fetchCropStatistics,
  fetchDashboardBreakdowns,
  fetchFisheriesStatistics,
  fetchLivestockStatistics,
  unitsByRecords,
} from "@/features/analytics";
import type { PeriodType } from "@/types/database";

export default function AnalyticsPage() {
  const [periodType, setPeriodType] = React.useState<PeriodType>("YEARLY");

  // Shares the dashboard's query: the yearly yield/area series is one of the
  // breakdowns computed in SQL (migration 0017), with yield kept per unit.
  const trend = useQuery({ queryKey: ["dashboard-breakdowns"], queryFn: fetchDashboardBreakdowns });
  const trendUnits = React.useMemo(
    () => unitsByRecords(trend.data?.yieldTrend ?? []),
    [trend.data]
  );
  const [trendUnit, setTrendUnit] = useUnitChoice(trendUnits);
  const trendData = trend.data
    ? buildYieldTrend(trend.data.yieldTrend, trend.data.areaTrend, trendUnit ?? "")
    : [];
  // Summaries are computed live by SQL functions for the selected period, so
  // they always reflect the current records and need no recompute step.
  const stats = useQuery({
    queryKey: ["crop-statistics", periodType],
    queryFn: () => fetchCropStatistics(periodType),
  });
  const livestockStats = useQuery({
    queryKey: ["livestock-statistics", periodType],
    queryFn: () => fetchLivestockStatistics(periodType),
  });
  const fisheriesStats = useQuery({
    queryKey: ["fisheries-statistics", periodType],
    queryFn: () => fetchFisheriesStatistics(periodType),
  });
  const aquacultureStats = useQuery({
    queryKey: ["aquaculture-statistics", periodType],
    queryFn: () => fetchAquacultureStatistics(periodType),
  });

  const hasData = trendData.length >= 2;
  const statRows = stats.data ?? [];
  const livestockRows = livestockStats.data ?? [];
  const fisheriesRows = fisheriesStats.data ?? [];
  const aquacultureRows = aquacultureStats.data ?? [];

  return (
    <div>
      <PageHeader
        title="Analytics"
        description="Statistical summaries and historical crop yield trend analysis."
      />

      <div className="space-y-6">
        {trend.isLoading ? (
          <LoadingState label="Computing analytics…" />
        ) : !hasData ? (
          <Card>
            <EmptyState
              title="Not enough historical data"
              description="At least two years of harvest records are needed to compute yield trends."
            />
          </Card>
        ) : (
          <>
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
                <div className="space-y-1.5">
                  <CardTitle>Crop Yield Trend</CardTitle>
                  <CardDescription>
                    Historical recorded yield per year
                    {trendUnit ? ` in ${trendUnit}` : ""}, based on stored harvest records.
                  </CardDescription>
                </div>
                <UnitToggle units={trendUnits} value={trendUnit} onChange={setTrendUnit} />
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={340}>
                  <LineChart data={trendData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="period" fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip
                      formatter={(v: number) => `${formatNumber(v, 2)}${trendUnit ? ` ${trendUnit}` : ""}`}
                    />
                    <Legend />
                    <Line
                      type="monotone"
                      dataKey="yield"
                      name={trendUnit ? `Yield (${trendUnit})` : "Yield"}
                      stroke="#1b9e4b"
                      strokeWidth={2.5}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Area Planted Over Time</CardTitle>
                <CardDescription>Total hectares planted per year.</CardDescription>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={300}>
                  <AreaChart data={trendData}>
                    <defs>
                      <linearGradient id="areaFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#1b9e4b" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#1b9e4b" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="period" fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip formatter={(v: number) => `${formatNumber(v, 2)} ha`} />
                    <Area
                      type="monotone"
                      dataKey="area"
                      name="Area (ha)"
                      stroke="#1b9e4b"
                      fill="url(#areaFill)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </>
        )}

        <Card>
          <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-end">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Reporting period</Label>
              <Select value={periodType} onValueChange={(v) => setPeriodType(v as PeriodType)}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MONTHLY">Monthly</SelectItem>
                  <SelectItem value="QUARTERLY">Quarterly</SelectItem>
                  <SelectItem value="YEARLY">Yearly</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <p className="text-sm text-muted-foreground">
              The summaries below are computed from the current records for the selected period.
            </p>
          </CardContent>
        </Card>

        {/* Statistical summaries — crops */}
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Crop Statistical Summaries</CardTitle>
            <CardDescription>
              Computed per crop, barangay and harvest unit. Yields recorded in different units are
              never added together.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {stats.isLoading ? (
              <LoadingState label="Loading summaries…" />
            ) : statRows.length === 0 ? (
              <EmptyState
                title="No harvest records yet"
                description="Summaries appear once harvests have been recorded."
              />
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Crop</TableHead>
                      <TableHead>Barangay</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Area (ha)</TableHead>
                      <TableHead>Total Yield</TableHead>
                      <TableHead>Unit</TableHead>
                      <TableHead>Avg/ha</TableHead>
                      <TableHead>Farmers</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {statRows.map((s) => (
                      <TableRow key={`${s.crop_id}|${s.barangay ?? ""}|${s.unit}|${s.period_start}`}>
                        <TableCell className="font-medium">{s.crop_name}</TableCell>
                        <TableCell>{s.barangay ?? "All"}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          <Badge variant="secondary" className="mr-1">
                            {periodType}
                          </Badge>
                          {formatDate(s.period_start)} – {formatDate(s.period_end)}
                        </TableCell>
                        <TableCell>{formatNumber(s.total_area_planted, 2)}</TableCell>
                        <TableCell>{formatNumber(s.total_yield, 2)}</TableCell>
                        <TableCell>{s.unit}</TableCell>
                        <TableCell>{formatNumber(s.average_yield_per_hectare, 2)}</TableCell>
                        <TableCell>{formatNumber(s.farmer_count)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Statistical summaries — livestock & poultry */}
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Livestock & Poultry Statistical Summaries</CardTitle>
            <CardDescription>
              Computed per species and barangay for the selected reporting period.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {livestockStats.isLoading ? (
              <LoadingState label="Loading summaries…" />
            ) : livestockRows.length === 0 ? (
              <EmptyState
                title="No livestock records yet"
                description="Summaries appear once livestock records have been encoded."
              />
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Species</TableHead>
                      <TableHead>Barangay</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Inventory</TableHead>
                      <TableHead>Births</TableHead>
                      <TableHead>Deaths</TableHead>
                      <TableHead>Disposed</TableHead>
                      <TableHead>Production</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {livestockRows.map((s) => (
                      <TableRow key={`${s.species_id}|${s.barangay ?? ""}|${s.period_start}`}>
                        <TableCell className="font-medium">{s.species_name}</TableCell>
                        <TableCell>{s.barangay ?? "All"}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          <Badge variant="secondary" className="mr-1">
                            {periodType}
                          </Badge>
                          {formatDate(s.period_start)} – {formatDate(s.period_end)}
                        </TableCell>
                        <TableCell>{formatNumber(s.total_inventory)}</TableCell>
                        <TableCell>{formatNumber(s.total_births)}</TableCell>
                        <TableCell>{formatNumber(s.total_deaths)}</TableCell>
                        <TableCell>{formatNumber(s.total_disposed)}</TableCell>
                        <TableCell>{formatNumber(s.total_production, 2)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Statistical summaries — fisheries */}
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Fisheries Statistical Summaries</CardTitle>
            <CardDescription>
              Computed per species and municipal subsector for the selected reporting period.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {fisheriesStats.isLoading ? (
              <LoadingState label="Loading summaries…" />
            ) : fisheriesRows.length === 0 ? (
              <EmptyState
                title="No fish catch records yet"
                description="Summaries appear once fish catch has been encoded."
              />
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Subsector</TableHead>
                      <TableHead>Species</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Total Catch</TableHead>
                      <TableHead>Unit</TableHead>
                      <TableHead>Records</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {fisheriesRows.map((s) => (
                      <TableRow key={`${s.subsector}|${s.species_name}|${s.unit}|${s.period_start}`}>
                        <TableCell className="font-medium">
                          {s.subsector === "MARINE_MUNICIPAL"
                            ? "Marine (municipal)"
                            : "Inland (municipal)"}
                        </TableCell>
                        <TableCell>{s.species_name}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          <Badge variant="secondary" className="mr-1">
                            {periodType}
                          </Badge>
                          {formatDate(s.period_start)} – {formatDate(s.period_end)}
                        </TableCell>
                        <TableCell>{formatNumber(s.total_catch, 2)}</TableCell>
                        <TableCell>{s.unit ?? "kg"}</TableCell>
                        <TableCell>{formatNumber(s.catch_records)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Statistical summaries — aquaculture */}
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Aquaculture Statistical Summaries</CardTitle>
            <CardDescription>
              Stocked and harvested quantities per species and site type, grouped by unit, for the
              selected reporting period.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {aquacultureStats.isLoading ? (
              <LoadingState label="Loading summaries…" />
            ) : aquacultureRows.length === 0 ? (
              <EmptyState
                title="No aquaculture cycles yet"
                description="Summaries appear once culture cycles have been encoded."
              />
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Species</TableHead>
                      <TableHead>Site type</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Stocked</TableHead>
                      <TableHead>Harvested</TableHead>
                      <TableHead>Unit</TableHead>
                      <TableHead>Active</TableHead>
                      <TableHead>Harvested</TableHead>
                      <TableHead>Lost</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {aquacultureRows.map((s) => (
                      <TableRow key={`${s.species_name}|${s.site_type ?? ""}|${s.unit}|${s.period_start}`}>
                        <TableCell className="font-medium">{s.species_name}</TableCell>
                        <TableCell>{s.site_type ?? "All"}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          <Badge variant="secondary" className="mr-1">
                            {periodType}
                          </Badge>
                          {formatDate(s.period_start)} – {formatDate(s.period_end)}
                        </TableCell>
                        <TableCell>{formatNumber(s.total_stocked, 2)}</TableCell>
                        <TableCell>{formatNumber(s.total_harvested, 2)}</TableCell>
                        <TableCell>{s.unit}</TableCell>
                        <TableCell>{formatNumber(s.active_cycles)}</TableCell>
                        <TableCell>{formatNumber(s.harvested_cycles)}</TableCell>
                        <TableCell>{formatNumber(s.lost_cycles)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
