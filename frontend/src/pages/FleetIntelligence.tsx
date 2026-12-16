import { lazy, Suspense, useCallback, useDeferredValue, useState } from 'react'
import type { LatLngBounds } from 'leaflet'
import { Crosshair, Search, X } from 'lucide-react'
import { FilterBar } from '../components/FilterBar'
import { DataPlate } from '../components/DataPlate'
import { RecordTable, type SortKey } from '../components/RecordTable'
import { Button } from '../components/ui/button'
import { ErrorState, Input, Panel, Select, Skeleton } from '../components/ui/primitives'
import { useFilters } from '../hooks/useFilters'
import { useFleet, useMapPoints } from '../hooks/queries'
import { int } from '../lib/format'
import type { FleetRecord } from '../lib/types'

const FleetMap = lazy(() => import('../components/FleetMap').then((m) => ({ default: m.FleetMap })))

const TS_PATTERN = /^\d{4}(-\d{0,2}(-\d{0,2}( \d{0,2}(:\d{0,2}(:\d{0,2})?)?)?)?)?$/

export default function FleetIntelligence() {
  const { filters } = useFilters()
  const [limit, setLimit] = useState(2000)
  const [selected, setSelected] = useState<FleetRecord | null>(null)
  const [viewBounds, setViewBounds] = useState<LatLngBounds | null>(null)
  const [areaFilter, setAreaFilter] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search.trim())
  const searchValid = !deferredSearch || TS_PATTERN.test(deferredSearch)

  const [sort, setSort] = useState<SortKey>('timestamp')
  const [order, setOrder] = useState<'asc' | 'desc'>('desc')
  const [page, setPage] = useState(1)

  const scoped = { ...filters, bbox: areaFilter ?? undefined }
  const map = useMapPoints(scoped, limit)
  const table = useFleet({
    ...scoped,
    ts: searchValid && deferredSearch ? deferredSearch : undefined,
    page,
    page_size: 25,
    sort,
    order,
  })

  const onBounds = useCallback((b: LatLngBounds) => setViewBounds(b), [])
  const applyArea = () => {
    if (!viewBounds) return
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    const s = clamp(viewBounds.getSouth(), -90, 90).toFixed(3)
    const n = clamp(viewBounds.getNorth(), -90, 90).toFixed(3)
    const w = clamp(viewBounds.getWest(), -180, 180).toFixed(3)
    const e = clamp(viewBounds.getEast(), -180, 180).toFixed(3)
    setAreaFilter(`${s},${w},${n},${e}`)
    setPage(1)
  }

  return (
    <>
      <FilterBar>
        <div className="flex items-center gap-2">
          <label htmlFor="map-limit" className="text-xs text-ink-3">Map sample</label>
          <Select id="map-limit" value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="fig w-[6.5rem]">
            {[1000, 2000, 5000].map((n) => (
              <option key={n} value={n}>
                {int(n)} pts
              </option>
            ))}
          </Select>
        </div>
      </FilterBar>

      <div className="space-y-3 p-3 md:p-4">
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,1.7fr)_minmax(380px,1fr)]">
          <Panel
            title="Fleet records map"
            meta={
              map.data
                ? map.data.sample_step > 1
                  ? `${int(map.data.returned)} of ${int(map.data.total_matching)} records · every ${map.data.sample_step}th in time order · clustered`
                  : `${int(map.data.returned)} records · clustered`
                : 'loading…'
            }
            actions={
              areaFilter ? (
                <Button size="sm" variant="secondary" onClick={() => setAreaFilter(null)}>
                  <X /> Clear area filter
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={applyArea} disabled={!viewBounds} title="Limit map and table to the visible area">
                  <Crosshair /> Filter to visible area
                </Button>
              )
            }
          >
            <div className="relative h-[520px]">
              {map.error && !map.data ? (
                <ErrorState error={map.error} onRetry={() => map.refetch()} />
              ) : (
                <Suspense fallback={<Skeleton className="h-full" />}>
                  <FleetMap
                    points={map.data?.points ?? []}
                    selected={selected?.timestamp}
                    onSelect={setSelected}
                    onBounds={onBounds}
                  />
                </Suspense>
              )}
              {map.isFetching && (
                <div className="absolute right-3 top-3 z-[500] border border-seam bg-panel px-2 py-1 text-2xs text-ink-2">Loading points…</div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-4 border-t border-seam px-3.5 py-1.5 text-2xs text-ink-3">
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-crit" /> High Risk</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-warn" /> Moderate</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-ok" /> Low</span>
              <span>Cluster ring: share of High Risk records inside it</span>
              <span className="ml-auto">Positions are recorded GPS readings, not live vehicle locations; there are no route or vehicle IDs.</span>
            </div>
          </Panel>
          <DataPlate record={selected} />
        </div>

        <Panel
          title="Telemetry records"
          meta={areaFilter ? 'limited to the selected map area' : 'server-side pagination'}
          actions={
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-3" />
              <label htmlFor="ts-search" className="sr-only">Search by timestamp</label>
              <Input
                id="ts-search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                placeholder="Timestamp, e.g. 2024-08-28 14"
                aria-invalid={!searchValid}
                className="fig w-64 pl-7"
              />
              {!searchValid && <span className="absolute -bottom-4 left-0 text-2xs text-crit">Use YYYY-MM-DD HH:MM</span>}
            </div>
          }
        >
          <div className="h-[560px]">
            <RecordTable
              data={table.data}
              isLoading={table.isLoading}
              error={table.error}
              onRetry={() => table.refetch()}
              sort={sort}
              order={order}
              onSort={(k) => {
                if (k === sort) setOrder(order === 'asc' ? 'desc' : 'asc')
                else {
                  setSort(k)
                  setOrder('desc')
                }
                setPage(1)
              }}
              page={page}
              onPage={setPage}
              selected={selected?.timestamp}
              onSelect={setSelected}
              emptyTitle="No records match"
              emptyHint="Check the timestamp search, the area filter, or the filters above."
            />
          </div>
        </Panel>
      </div>
    </>
  )
}
