"use client";

import { useEffect, useState } from "react";

import { AuditLogTable } from "@/components/audit-log/audit-log-table";
import { AuditSearchForm, type AuditSearchOptions } from "@/components/audit-log/audit-search-form";
import { useOrganizationTimezone } from "@/components/organization-timezone";
import { AsyncStatus, Button, EmptyState, PageHeader, StatePanel, Toast } from "@/components/ui";
import {
  emptyAuditReferences,
  type AuditLogRecord,
  type AuditReferences,
} from "@/lib/audit-log-view";
import {
  auditSearchParams,
  emptyAuditSearchFilters,
  type AuditSearchFilters,
} from "@/lib/audit-search-filters";

type SearchResult = Readonly<{
  limit: number;
  logs: readonly AuditLogRecord[];
  references: AuditReferences;
}>;

export default function AuditPage() {
  const timezone = useOrganizationTimezone();
  const [error, setError] = useState<string>();
  const [filters, setFilters] = useState<AuditSearchFilters>(emptyAuditSearchFilters);
  const [options, setOptions] = useState<AuditSearchOptions>();
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<SearchResult>();

  useEffect(() => {
    let active = true;
    void (async () => {
      const response = await fetch("/api/audit/options");
      const payload = (await response.json()) as AuditSearchOptions & { error?: string };
      if (!active) return;
      if (response.ok) setOptions(payload);
      else setError(payload.error ?? "監査ログの検索条件を取得できませんでした。");
    })();
    return () => {
      active = false;
    };
  }, []);

  async function search(conditions: AuditSearchFilters) {
    setPending(true);
    try {
      const response = await fetch(`/api/audit?${auditSearchParams(conditions)}`);
      const payload = (await response.json()) as Partial<SearchResult> & { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "監査ログを取得できませんでした。");
        return;
      }
      setResult({
        limit: payload.limit ?? 500,
        logs: payload.logs ?? [],
        references: payload.references ?? emptyAuditReferences,
      });
      setError(undefined);
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="registry-page">
      <PageHeader title="監査ログ">重要な操作を読み取り専用で確認します。</PageHeader>
      <Toast tone="error">{error}</Toast>
      <AuditSearchForm
        filters={filters}
        onChange={(patch) => setFilters((current) => ({ ...current, ...patch }))}
        onSubmit={() => void search(filters)}
        options={options}
        pending={pending}
      />
      <AsyncStatus pending={pending}>{pending ? "監査ログを検索しています" : ""}</AsyncStatus>
      {!result ? (
        <EmptyState
          action={
            <Button
              disabled={pending}
              onClick={() => {
                setFilters(emptyAuditSearchFilters);
                void search(emptyAuditSearchFilters);
              }}
              variant="secondary"
            >
              最新ログを表示
            </Button>
          }
          title="監査ログが表示されていません"
        >
          条件を指定して検索してください。
        </EmptyState>
      ) : result.logs.length === 0 ? (
        <StatePanel kind="noSearchResults" title="条件に一致する監査ログはありません">
          期間や操作などの条件を変えて検索してください。
        </StatePanel>
      ) : (
        <>
          {result.logs.length >= result.limit ? (
            <StatePanel
              kind="noSearchResults"
              title={`新しい順に${result.limit}件まで表示しています`}
            >
              これより前の記録は表示されていません。期間や操作、操作者で条件を絞って検索してください。
            </StatePanel>
          ) : (
            <p className="audit-result-count">{result.logs.length}件の記録</p>
          )}
          <AuditLogTable logs={result.logs} references={result.references} timezone={timezone} />
        </>
      )}
    </main>
  );
}
