import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { api, type FilterParams } from '../lib/api'

const STATIC = 5 * 60_000 // historical telemetry: aggregates only change on re-ingestion

export const useOverview = (f: FilterParams) =>
  useQuery({
    queryKey: ['overview', f],
    queryFn: ({ signal }) => api.overview(f, signal),
    staleTime: STATIC,
    placeholderData: keepPreviousData,
  })

export const useTemperature = (f: FilterParams, granularity: string) =>
  useQuery({
    queryKey: ['temperature', f, granularity],
    queryFn: ({ signal }) => api.temperature(f, granularity, signal),
    staleTime: STATIC,
    placeholderData: keepPreviousData,
  })

export const useRisks = (f: FilterParams) =>
  useQuery({ queryKey: ['risks', f], queryFn: ({ signal }) => api.risks(f, signal), staleTime: STATIC })

export type TableQuery = FilterParams & { page: number; page_size: number; sort: string; order: string; rule?: string[] }

export const useFleet = (q: TableQuery) =>
  useQuery({
    queryKey: ['fleet', q],
    queryFn: ({ signal }) => api.fleet(q, signal),
    staleTime: STATIC,
    placeholderData: keepPreviousData,
  })

export const useIncidents = (q: TableQuery) =>
  useQuery({
    queryKey: ['incidents', q],
    queryFn: ({ signal }) => api.incidents(q, signal),
    staleTime: STATIC,
    placeholderData: keepPreviousData,
  })

export const useMapPoints = (f: FilterParams, limit: number) =>
  useQuery({
    queryKey: ['map', f, limit],
    queryFn: ({ signal }) => api.map({ ...f, limit }, signal),
    staleTime: STATIC,
    placeholderData: keepPreviousData,
  })

export const useDocuments = () =>
  useQuery({ queryKey: ['documents'], queryFn: ({ signal }) => api.documents(signal), staleTime: 60_000 })

export const useActivity = (limit: number, offset: number) =>
  useQuery({
    queryKey: ['activity', limit, offset],
    queryFn: ({ signal }) => api.activity(limit, offset, signal),
    refetchInterval: 15_000,
    placeholderData: keepPreviousData,
  })

export const useRun = (id: string | null) =>
  useQuery({ queryKey: ['run', id], queryFn: ({ signal }) => api.run(id!, signal), enabled: !!id })

export const useSystemStatus = () =>
  useQuery({
    queryKey: ['status'],
    queryFn: ({ signal }) => api.status(false, signal),
    refetchInterval: 60_000,
    staleTime: 25_000,
    retry: 0,
  })
