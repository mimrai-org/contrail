"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { Skeleton } from "@repo/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";
import { QUERY_SOURCES, type TableSource } from "@repo/ui/openui/sources";
import { useQuery } from "@repo/ui/openui/use-query";

export interface DataTableProps {
  title: string;
  /** Only table-shaped sources — a row limit alone must be a complete query. */
  source: TableSource;
  limit: number;
  columns?: string[] | null;
}

type Row = Record<string, unknown>;

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number") {
    return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(2);
  }
  return String(value);
}

/**
 * Detail rows behind an answer. The agent names a source and a limit; the rows
 * themselves are fetched here, never emitted by the model.
 */
export function DataTable({ props }: ComponentRenderProps<DataTableProps>) {
  const source = QUERY_SOURCES[props.source] ?? QUERY_SOURCES["live-planes"];
  const { rows, error, loading } = useQuery<Row>(source, { limit: props.limit });

  const firstRow = rows?.[0];
  const columns =
    props.columns && props.columns.length > 0
      ? props.columns
      : firstRow
        ? Object.keys(firstRow)
        : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>{props.title}</CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : error ? (
          <p className="text-destructive text-sm">{error}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {columns.map((col) => (
                    <TableHead key={col}>{col}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {(rows ?? []).map((row, i) => (
                  <TableRow key={i}>
                    {columns.map((col) => (
                      <TableCell key={col} className="tabular-nums">
                        {formatCell(row[col])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
