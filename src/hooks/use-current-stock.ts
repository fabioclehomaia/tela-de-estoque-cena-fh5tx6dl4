import { useMemo } from 'react'

import type { InventoryLevel } from '@/services/inventory_levels'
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
}: UseCurrentStockInput) {
  const currentStockByProduct = useMemo(
    () =>
      buildCurrentStockByProduct(
        buildLevelsTotalByProduct(levels),
        latestAdjustmentByProduct,
        buildEventExitsTotalByProduct(exitsToEventStockExitLike(eventExitQtyByProduct)),
      ),
    [levels, latestAdjustmentByProduct, eventExitQtyByProduct],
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

export { getCurrentStockForProduct }
export type { CurrentStockInfo }
