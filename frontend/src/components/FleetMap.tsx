import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet.markercluster'
import { MapContainer, TileLayer, useMap, CircleMarker, Tooltip as LTooltip } from 'react-leaflet'
import { int, num, ts } from '../lib/format'
import type { FleetRecord } from '../lib/types'

const US_CENTER: [number, number] = [39.5, -96]
const RISK_VAR: Record<string, string> = {
  'High Risk': 'var(--c-crit)',
  'Moderate Risk': 'var(--c-warn)',
  'Low Risk': 'var(--c-ok)',
}

function resolveVar(v: string): string {
  const m = v.match(/var\((--[^)]+)\)/)
  if (!m) return v
  return getComputedStyle(document.documentElement).getPropertyValue(m[1]).trim() || '#888'
}

function ClusterLayer({
  points,
  selected,
  onSelect,
}: {
  points: FleetRecord[]
  selected?: string | null
  onSelect: (r: FleetRecord) => void
}) {
  const map = useMap()
  const groupRef = useRef<L.MarkerClusterGroup | null>(null)
  const markersRef = useRef<Map<string, L.CircleMarker>>(new Map())

  useEffect(() => {
    const colors = {
      'High Risk': resolveVar(RISK_VAR['High Risk']),
      'Moderate Risk': resolveVar(RISK_VAR['Moderate Risk']),
      'Low Risk': resolveVar(RISK_VAR['Low Risk']),
    } as Record<string, string>
    const group = L.markerClusterGroup({
      chunkedLoading: true,
      showCoverageOnHover: false,
      maxClusterRadius: 48,
      iconCreateFunction: (cluster) => {
        const children = cluster.getAllChildMarkers() as unknown as { options: { risk?: string } }[]
        const high = children.filter((c) => c.options.risk === 'High Risk').length
        const share = high / children.length
        const ring = share >= 0.75 ? colors['High Risk'] : share >= 0.5 ? colors['Moderate Risk'] : colors['Low Risk']
        const size = children.length > 500 ? 46 : children.length > 100 ? 38 : 30
        return L.divIcon({
          html: `<div class="cluster-icon" style="--ring:${ring};width:${size}px;height:${size}px" title="${Math.round(share * 100)}% High Risk">${children.length}</div>`,
          className: '',
          iconSize: [size, size],
        })
      },
    })
    const lookup = new Map<string, L.CircleMarker>()
    for (const p of points) {
      if (p.latitude === null || p.longitude === null) continue
      const color = colors[p.risk_classification ?? ''] ?? '#888'
      const marker = L.circleMarker([p.latitude, p.longitude], {
        radius: 5,
        color,
        weight: 1,
        fillColor: color,
        fillOpacity: 0.75,
        risk: p.risk_classification ?? undefined,
      } as L.CircleMarkerOptions & { risk?: string })
      marker.bindTooltip(
        `<div style="font-family:var(--font-mono);font-size:11px">${ts(p.timestamp)}<br/>${num(p.temperature_c)} °C · ${p.risk_classification ?? ''}</div>`,
        { direction: 'top' },
      )
      marker.on('click', () => onSelect(p))
      lookup.set(p.timestamp, marker)
      group.addLayer(marker as unknown as L.Marker)
    }
    map.addLayer(group)
    groupRef.current = group
    markersRef.current = lookup
    return () => {
      map.removeLayer(group)
    }
  }, [map, points, onSelect])

  useEffect(() => {
    if (!selected) return
    const m = markersRef.current.get(selected)
    if (m && groupRef.current) {
      groupRef.current.zoomToShowLayer(m as unknown as L.Marker, () => m.openTooltip())
    }
  }, [selected])

  return null
}

function BoundsReporter({ onBounds }: { onBounds?: (b: L.LatLngBounds) => void }) {
  const map = useMap()
  useEffect(() => {
    if (!onBounds) return
    const handler = () => onBounds(map.getBounds())
    map.on('moveend', handler)
    return () => {
      map.off('moveend', handler)
    }
  }, [map, onBounds])
  return null
}

export function FleetMap({
  points,
  selected,
  onSelect,
  onBounds,
  height = '100%',
}: {
  points: FleetRecord[]
  selected?: string | null
  onSelect: (r: FleetRecord) => void
  onBounds?: (b: L.LatLngBounds) => void
  height?: string | number
}) {
  return (
    <MapContainer center={US_CENTER} zoom={4} minZoom={2} style={{ height, width: '100%' }} worldCopyJump>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ClusterLayer points={points} selected={selected} onSelect={onSelect} />
      <BoundsReporter onBounds={onBounds} />
    </MapContainer>
  )
}

/** 1-degree grid cells from the overview aggregate: size = records, colour = High Risk share. */
export function GeoGridMap({ cells, height = 260 }: { cells: { lat: number; lon: number; count: number; high_risk: number }[]; height?: number }) {
  const max = Math.max(1, ...cells.map((c) => c.count))
  return (
    <MapContainer center={[40, -95]} zoom={4} minZoom={2} style={{ height, width: '100%' }} scrollWheelZoom={false} attributionControl>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {cells.map((c) => {
        const share = c.high_risk / c.count
        const color = share >= 0.75 ? 'var(--c-crit)' : share >= 0.5 ? 'var(--c-warn)' : 'var(--c-ok)'
        return (
          <CircleMarker
            key={`${c.lat},${c.lon}`}
            center={[c.lat, c.lon]}
            radius={2 + Math.sqrt(c.count / max) * 9}
            pathOptions={{ color, fillColor: color, fillOpacity: 0.55, weight: 0.5 }}
          >
            <LTooltip>
              <span className="fig text-xs">
                {c.lat}°, {c.lon}° · {int(c.count)} records · {Math.round(share * 100)}% High Risk
              </span>
            </LTooltip>
          </CircleMarker>
        )
      })}
    </MapContainer>
  )
}
