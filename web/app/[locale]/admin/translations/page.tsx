'use client'

import { useEffect, useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/navigation'
import { Input, Select, Button, Alert, Spinner } from '@/components/admin/ui'
import { PaginationBar } from '@/components/admin/pagination-bar'
import { Toast } from '@/components/admin/toast'
import { type ReactNode } from 'react'

type TranslationRow = {
  key: string
  en: string
  am: string
  om: string
  so: string
  source?: string
}

type TranslationsPageState = {
  rows: TranslationRow[]
  originalRows: TranslationRow[]
  page: number
  pageSize: number
  total: number
  search: string
  missingOnly: boolean
  busy: boolean
  error: string | null
}

export default function TranslationsPage() {
  const t = useTranslations('admin.translations')
  const router = useRouter()

  const [state, setState] = useState<TranslationsPageState>({
    rows: [],
    originalRows: [],
    page: 1,
    pageSize: 25,
    total: 0,
    search: '',
    missingOnly: false,
    busy: false,
    error: null,
  })

  // Fetch translations from backend
  const fetchRows = useCallback(async () => {
    try {
      setState((s) => ({ ...s, busy: true, error: null }))
      const response = await fetch(
        `/api/v1/translations?page=${state.page}&limit=${state.pageSize}&search=${encodeURIComponent(state.search)}&missingOnly=${state.missingOnly}`,
        {
          headers: {
            'Accept': 'application/json',
          },
          credentials: 'include',
        }
      )

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        throw new Error(errData.detail || `HTTP ${response.status}`)
      }

      const result = await response.json()
      setState((s) => ({
        ...s,
        rows: result.rows,
        originalRows: result.rows.map((r: TranslationRow) => ({ ...r })),
        total: result.total,
        busy: false,
      }))
    } catch (e: any) {
      setState((s) => ({ ...s, error: e.message || 'Failed to load translations', busy: false }))
    }
  }, [state.page, state.pageSize, state.search, state.missingOnly])

  useEffect(() => {
    fetchRows()
  }, [fetchRows])

  const handleSave = useCallback(async (key: string, lang: string, newValue: string) => {
    try {
      setState((s) => ({ ...s, busy: true, error: null }))
      const response = await fetch(`/api/v1/translations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({ key, lang, value: newValue }),
      })

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        throw new Error(errData.detail || `HTTP ${response.status}`)
      }

      const result = await response.json()
      // Update local state
      setState((s) => {
        const newRows = s.rows.map((r) => r.key === key ? { ...r, [lang]: newValue } : r)
        return { ...s, rows: newRows, originalRows: newRows.map(r => ({ ...r })), busy: false }
      })

      // Show toast
      Toast({ message: t('saved', { key }), onClose: () => {} })
    } catch (e: any) {
      setState((s) => ({ ...s, error: e.message || 'Save failed', busy: false }))
      Toast({ message: t('saveError', { key, error: e.message }), onClose: () => {} })
    }
  }, [t])

  const computedRows = state.rows.filter((row) => {
    if (!state.missingOnly) return true
    // Show only rows where at least one non-en language is empty/missing
    return row.am === '' || row.om === '' || row.so === ''
  })

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setState((s) => ({ ...s, search: e.target.value, page: 1 }))
    fetchRows()
  }, [])

  const handleMissingOnlyChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const checked = (e.target as HTMLSelectElement).value === '1'
    setState((s) => ({ ...s, missingOnly: checked, page: 1 }))
    fetchRows()
  }, [])

  // Pagination state
  const start = (state.page - 1) * state.pageSize
  const end = start + state.pageSize
  const pagedRows = computedRows.slice(start, end)

  return (
    <div className="min-h-screen p-4">
      <h1 className="mb-6 text-3xl font-semibold">{t('pageTitle')}</h1>

      <Alert tone="error">{state.error}</Alert>

      <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Select
          disabled={state.busy}
          onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
            const checked = (e.target as HTMLSelectElement).value === '1'
            setState((s) => ({ ...s, missingOnly: checked, page: 1 }))
            fetchRows()
          }}
          value={state.missingOnly ? '1' : '0'}
        >
          <option value="0">{t('showAll')}</option>
          <option value="1">{t('missingOnly')}</option>
        </Select>

        <Input
          placeholder={t('searchPlaceholder')}
          value={state.search}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setState((s) => ({ ...s, search: e.target.value, page: 1 }))
            fetchRows()
          }}
          disabled={state.busy}
        />
      </div>

      {state.busy && <Spinner className="mt-2" />}

      {pagedRows.length === 0 && (
        <p className="mt-4 text-foreground/50">{t('noRowsFound')}</p>
      )}

      {pagedRows.length > 0 && (
        <table className="w-full min-w-[36rem] text-left text-sm rounded-xl border border-bg/50 bg-card">
          <thead className="bg-bg/50 text-[11px] tracking-wider text-bg/80 uppercase">
            <tr>
              <th className="px-4 py-3 font-semibold">{t('key')}</th>
              <th className="px-4 py-3 font-semibold">{t('en')}</th>
              <th className="px-4 py-3 font-semibold">{t('am')}</th>
              <th className="px-4 py-3 font-semibold">{t('om')}</th>
              <th className="px-4 py-3 font-semibold">{t('so')}</th>
              <th className="px-4 py-3 font-semibold">{t('actions')}</th>
            </tr>
          </thead>
          <tbody>
            {pagedRows.map((row) => (
              <tr key={row.key}>
                <td>
                  <Input value={row.key} readOnly className="w-full" />
                </td>
                <td>
                  <Input
                    value={row.en}
                    onChange={(e: any) => handleSave(row.key, 'en', e.target.value)}
                    disabled={state.busy}
                  />
                </td>
                <td>
                  <Input
                    value={row.am}
                    onChange={(e: any) => handleSave(row.key, 'am', e.target.value)}
                    disabled={state.busy}
                  />
                </td>
                <td>
                  <Input
                    value={row.om}
                    onChange={(e: any) => handleSave(row.key, 'om', e.target.value)}
                    disabled={state.busy}
                  />
                </td>
                <td>
                  <Input
                    value={row.so}
                    onChange={(e: any) => handleSave(row.key, 'so', e.target.value)}
                    disabled={state.busy}
                  />
                </td>
                <td>
                  {row.source ? (
                    `Source: ${row.source}`
                  ) : null}
                  <Button
                    size="sm"
                    onClick={() => window.open(`/admin/translations/key/${row.key}`, '_blank')}
                    disabled={state.busy}
                  >
                    {t('viewDetail')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <PaginationBar
        hasPrevious={state.page > 1}
        hasNext={state.page * state.pageSize < state.total}
        loading={state.busy}
        onPrevious={() => setState((s) => ({ ...s, page: s.page - 1 }))}
        onNext={() => setState((s) => ({ ...s, page: s.page + 1 }))}
        count={Math.ceil(state.total / state.pageSize)}
      />

      {/* Toast shown via handleSave calls; kept here for fallback */}
      <Toast message={null} onClose={() => {}} />
    </div>
  )
}