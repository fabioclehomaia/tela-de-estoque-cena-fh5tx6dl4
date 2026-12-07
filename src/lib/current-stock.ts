import { InventoryLevel } from '@/services/inventory_levels'
import { EventStockExit } from '@/services/event_stock_exits'
import { getAdjustmentDelta } from '@/lib/stock-time-machine'
import type { StockAdjustment } from '@/services/stock_adjustments'

/**
 * FONTE ÚNICA DE VERDADE do estoque atual por produto.
 *
 * Regra (a mesma já usada pela aba Estoque Atual de Reports):
 *   estoque atual = soma dos inventory_levels gravados
 *                   + delta do ajuste mais recente do produto (stock_adjustments)
 *                   − saídas para evento (event_stock_exits).
 *
 * inventory_levels guardam o valor CONTADO por subárea; o ajuste é a retificação
 * sobre esse total (não é uma contagem nova de uma subárea). Saídas para evento
 * são fonte retroativa própria: não alteram o nível gravado, só o estoque atual.
 *
 * Todas as telas (Estoque Atual, Lista de Compras, modal de distribuição por
 * subárea, relatório por área, Auditoria, CMV) usam esta função ou o mapa
 * derivado dela — nunca somam níveis isoladamente.
 */

export interface CurrentStockInfo {
  /** Estoque atual do produto (níveis + ajuste − saídas para evento). */
  total: number
  /** Soma bruta dos níveis gravados por subárea. */
  levelsTotal: number
  /** Delta do ajuste mais recente do produto (0 quando não há ajuste). */
  adjustmentDelta: number
  /** Ajuste mais recente do produto (para exibir origem/data). */
  latestAdjustment?: StockAdjustment
  /** Total já retirado para eventos. */
  eventExitsTotal: number
}

/** Mapa productId -> soma bruta dos níveis gravados. */
export const buildLevelsTotalByProduct = (levels: InventoryLevel[]) => {
  const map = new Map<string, number>()
  for (const l of levels) {
    map.set(l.product_id, (map.get(l.product_id) || 0) + (l.quantity || 0))
  }
  return map
}

/** Mapa productId -> total já retirado para eventos. */
export const buildEventExitsTotalByProduct = (exits: EventStockExit[]) => {
  const map = new Map<string, number>()
  for (const x of exits) {
    map.set(x.product, (map.get(x.product) || 0) + (x.quantity || 0))
  }
  return map
}

/**
 * Mapa productId -> estoque atual consolidado. Recebe os mapas prontos
 * (levelsTotalByProduct, eventExitsTotalByProduct) para não refazer trabalho
 * quando o chamador já os tem.
 */
export const buildCurrentStockByProduct = (
  levelsTotalByProduct: Map<string, number>,
  latestAdjustmentByProduct: Map<string, StockAdjustment>,
  eventExitsTotalByProduct: Map<string, number>,
): Map<string, CurrentStockInfo> => {
  const map = new Map<string, CurrentStockInfo>()
  const productIds = new Set<string>([
    ...levelsTotalByProduct.keys(),
    ...latestAdjustmentByProduct.keys(),
    ...eventExitsTotalByProduct.keys(),
  ])
  for (const pid of productIds) {
    const levelsTotal = levelsTotalByProduct.get(pid) || 0
    const latestAdjustment = latestAdjustmentByProduct.get(pid)
    const adjustmentDelta = latestAdjustment ? getAdjustmentDelta(latestAdjustment) : 0
    const eventExitsTotal = eventExitsTotalByProduct.get(pid) || 0
    map.set(pid, {
      total: levelsTotal + adjustmentDelta - eventExitsTotal,
      levelsTotal,
      adjustmentDelta,
      latestAdjustment,
      eventExitsTotal,
    })
  }
  return map
}

/** Estoque atual consolidado de um produto a partir do mapa pronto. */
export const getCurrentStockForProduct = (
  currentStockByProduct: Map<string, CurrentStockInfo>,
  productId: string,
): CurrentStockInfo => ({
  total: 0,
  levelsTotal: 0,
  adjustmentDelta: 0,
  eventExitsTotal: 0,
  ...(currentStockByProduct.get(productId) || {}),
})
