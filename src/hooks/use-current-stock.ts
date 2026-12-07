import { useMemo } from 'react'

import type { InventoryLevel } from '@/services/inventory_levels'
import type { InventoryCount } from '@/services/inventory_counts'
import type { EventStockExit } from '@/services/event_stock_exits'
import type { StockAdjustment } from '@/services/stock_adjustments'
import {
  buildCurrentStockByProduct,
  buildLevelsTotalByProduct,
  buildEventExitsTotalByProduct,
  getCurrentStockForProduct,
  CurrentStockInfo,
} from '@/lib/current-stock'

interface UseCurrentStockInput {
  levels: InventoryLevel[]
  latestAdjustmentByProduct: Map<string, StockAdjustment>
  eventExitQtyByProduct: Map<string, number>
  /**
   * Contagens carregadas em memória (janela do caller). Serve para descobrir a
   * contagem mais recente de cada produto e validar se o ajuste ainda retifica
   * a contagem mais recente. ATENÇÃO: se o caller carrega uma janela curta
   * (ex.: Reports abre com 7 dias), a validação só enxerga o que foi carregado
   * — a janela de 60 dias cobre os casos reais (29/11 a 06/12).
   */
  counts?: InventoryCount[]
}

/**
 * Hook que consolida o estoque atual por produto a partir dos mapas já
 * providos pelos hooks de realtime (useRecentAdjustments, useEventStockExits).
 * É o consumidor padrão da fonte única de verdade (src/lib/current-stock.ts):
 * Estoque Atual, Lista de Compras, modal de distribuição, relatório por área,
 * Auditoria e CMV passam por aqui.
 */
export function useCurrentStock({
  levels,
  latestAdjustmentByProduct,
  eventExitQtyByProduct,
  counts = [],
}: UseCurrentStockInput) {
  const currentStockByProduct = useMemo(
    () =>
      buildCurrentStockByProduct(
        buildLevelsTotalByProduct(levels),
        latestAdjustmentByProduct,
        buildEventExitsTotalByProduct(exitsToEventStockExitLike(eventExitQtyByProduct)),
        buildLatestCountByProduct(counts),
      ),
    [levels, latestAdjustmentByProduct, eventExitQtyByProduct, counts],
  )

  return { currentStockByProduct }
}

/**
 * Adaptador: os hooks expõem productId -> quantidade já retirada para evento;
 * buildCurrentStockByProduct espera a lista de saídas. Reconstroem-se "saídas
 * falsas" (uma por produto) apenas com o campo que o cálculo usa (quantity).
 */
function exitsToEventStockExitLike(qtyByProduct: Map<string, number>): EventStockExit[] {
  const exits: EventStockExit[] = []
  for (const [product, quantity] of qtyByProduct) {
    exits.push({ product, quantity } as EventStockExit)
  }
  return exits
}

/** Adaptador: contagens carregadas -> mapa productId -> contagem mais recente. */
function buildLatestCountByProduct(counts: InventoryCount[]) {
  const map = new Map<string, { id: string; created: string }>()
  for (const c of counts) {
    if (!c.product_id) continue
    const prev = map.get(c.product_id)
    if (!prev || new Date(c.created) > new Date(prev.created)) {
      map.set(c.product_id, { id: c.id, created: c.created })
    }
  }
  return map
}

export { getCurrentStockForProduct }
export type { CurrentStockInfo }
