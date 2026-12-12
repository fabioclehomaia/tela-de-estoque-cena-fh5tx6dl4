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
  /**
   * LISTA COMPLETA de ajustes de estoque (não um mapa "mais recente por
   * produto"): um produto pode ter ajustes vigentes em subáreas diferentes ao
   * mesmo tempo — a fonte única (buildActiveAdjustmentDeltaByProduct) decide,
   * por contagem retificada + subárea, quais deltas vigoram.
   */
  adjustments: StockAdjustment[]
  eventExitQtyByProduct: Map<string, number>
  /**
   * Contagens carregadas em memória (janela do caller). Serve para validar a
   * vigência do ajuste por subárea (regra: vale enquanto a contagem retificada
   * for a mais recente da subárea). ATENÇÃO: se o caller carrega uma janela
   * curta, a validação só enxerga o que foi carregado — a janela de 60 dias
   * cobre os casos reais (29/11 a 06/12).
   */
  counts?: InventoryCount[]
}

/**
 * Hook que consolida o estoque atual por produto a partir dos dados já
 * providos (níveis + ajustes + saídas de evento). É o consumidor padrão da
 * fonte única de verdade (src/lib/current-stock.ts): Estoque Atual, Lista de
 * Compras, modal de distribuição, relatório por área, Auditoria e CMV passam
 * por aqui.
 */
export function useCurrentStock({
  levels,
  adjustments,
  eventExitQtyByProduct,
  counts = [],
}: UseCurrentStockInput) {
  // Adaptador: contagens carregadas -> a lista leve {id, product_id, subarea_id,
  // created} que a fonte única espera para validar a vigência por subárea.
  const countRefs = useMemo(
    () =>
      counts.map((c) => ({
        id: c.id,
        product_id: c.product_id,
        subarea_id: c.subarea_id,
        created: c.created,
      })),
    [counts],
  )

  const currentStockByProduct = useMemo(
    () =>
      buildCurrentStockByProduct(
        buildLevelsTotalByProduct(levels),
        adjustments,
        buildEventExitsTotalByProduct(exitsToEventStockExitLike(eventExitQtyByProduct)),
        countRefs,
      ),
    [levels, adjustments, eventExitQtyByProduct, countRefs],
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
