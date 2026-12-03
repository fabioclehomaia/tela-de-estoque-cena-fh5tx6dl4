import { useEffect, useMemo, useState } from 'react'
import type { RecordModel } from 'pocketbase'

import { getEventStockExits, EventStockExit } from '@/services/event_stock_exits'
import { useRealtime } from '@/hooks/use-realtime'

/**
 * Saídas para evento carregadas uma única vez e mantidas ao vivo por realtime
 * (mesma estratégia de useRecentAdjustments): os relatórios aplicam o delta
 * incrementalmente sem recarregar tudo.
 */
export function useEventStockExits(enabled = true) {
  const [exits, setExits] = useState<EventStockExit[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    setLoading(true)
    getEventStockExits()
      .then((rows) => {
        if (cancelled) return
        setExits(rows)
        setError(null)
      })
      .catch(() => {
        if (!cancelled) setError('Erro ao carregar saídas para evento.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [enabled])

  useRealtime<EventStockExit>(
    'event_stock_exits',
    (e) => {
      if (e.action === 'delete') {
        setExits((prev) => prev.filter((x) => x.id !== e.record.id))
      } else {
        setExits((prev) => {
          const map = new Map(prev.map((x) => [x.id, x]))
          const existing = map.get(e.record.id)
          // Realtime não traz expand: preserva o expand já carregado.
          map.set(e.record.id, { ...(existing || {}), ...e.record } as EventStockExit)
          return Array.from(map.values())
        })
      }
    },
    enabled,
  )

  // Total abatido por produto (todas as saídas — o estoque atual é "agora").
  const exitQuantityByProduct = useMemo(() => {
    const map = new Map<string, number>()
    for (const x of exits) {
      map.set(x.product, (map.get(x.product) || 0) + (x.quantity || 0))
    }
    return map
  }, [exits])

  return { exits, exitQuantityByProduct, loading, error }
}

export default useEventStockExits
