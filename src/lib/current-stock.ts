import { InventoryLevel } from '@/services/inventory_levels'
import { EventStockExit } from '@/services/event_stock_exits'
import { getAdjustmentDelta } from '@/lib/stock-time-machine'
import type { StockAdjustment } from '@/services/stock_adjustments'

/**
 * FONTE ÚNICA DE VERDADE do estoque atual por produto.
 *
 * Regra (a mesma já usada pela aba Estoque Atual de Reports):
 *   estoque atual = soma dos inventory_levels gravados
 *                   + delta do ajuste mais recente do produto (stock_adjustments),
 *                     válido SOMENTE enquanto a contagem que ele retifica (campo
 *                     `count`) for a MAIS RECENTE contagem do produto — com
 *                     contagem posterior, o ajuste vira histórico e o estoque
 *                     atual é só a nova contagem
 *                   − saídas para evento (event_stock_exits).
 *
 * inventory_levels guardam o valor CONTADO por subárea; o ajuste é a retificação
 * sobre esse total (não é uma contagem nova de uma subárea). Saídas para evento
 * são fonte retroativa própria: não alteram o nível gravado, só o estoque atual.
 *
 * Todas as telas (Estoque Atual, Lista de Compras, modal de distribuição por
 * subárea, Auditoria, CMV) usam esta função ou o mapa derivado dela — nunca
 * somam níveis isoladamente.
 */

export interface CurrentStockInfo {
  /** Estoque atual do produto (níveis + ajuste vigente − saídas para evento). */
  total: number
  /** Soma bruta dos níveis gravados por subárea. */
  levelsTotal: number
  /** Delta do ajuste vigente do produto (0 quando vencido ou sem ajuste). */
  adjustmentDelta: number
  /** Ajuste mais recente do produto, mesmo quando vencido (para exibir origem). */
  latestAdjustment?: StockAdjustment
  /** true quando o ajuste mais recente ainda retifica a contagem mais recente. */
  adjustmentActive: boolean
  /** Total já retirado para eventos. */
  eventExitsTotal: number
}

const parseDb = (s: string): number => new Date(String(s).replace(' ', 'T')).getTime()

/** Contagem mais recente conhecida de um produto (id + data de gravação). */
export interface LatestCountRef {
  id: string
  created: string
}

/**
 * O ajuste só vale enquanto a contagem que ele retifica (campo `count`) for a
 * MAIS RECENTE contagem do produto. Caso PUDIM: ajustes sobre a contagem de
 * 29/11 + contagem de 06/12 ⇒ ajuste vencido, estoque atual = só a nova contagem
 * (não ~18). Caso CAMARÃO EMPANADO: ajuste sobre a própria contagem mais recente
 * ⇒ segue valendo (não regride).
 *
 * Sem nenhuma contagem conhecida para o produto, mantém-se o comportamento
 * anterior (ajuste vale) para não depender da janela carregada pelo chamador.
 */
export const isAdjustmentActive = (
  adjustment: StockAdjustment | undefined,
  latestCount: LatestCountRef | undefined,
): boolean => {
  if (!adjustment) return false
  const adjustedCountId = adjustment.count || adjustment.expand?.count?.id || ''
  if (!adjustedCountId) return false
  if (!latestCount?.id) return true
  return adjustedCountId === latestCount.id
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
 * Mapa productId -> contagem mais recente do produto. `counts` são as contagens
 * que o chamador tem em memória (Auditoria: últimos 60 dias; Reports: janela
 * global; useCurrentStock: todas as contagens carregadas pelo app).
 */
export const buildLatestCountByProduct = (
  counts: { id: string; product_id: string; created: string }[],
): Map<string, LatestCountRef> => {
  const map = new Map<string, LatestCountRef>()
  for (const c of counts) {
    const prev = map.get(c.product_id)
    if (!prev || parseDb(c.created) > parseDb(prev.created)) {
      map.set(c.product_id, { id: c.id, created: c.created })
    }
  }
  return map
}

/**
 * Mapa productId -> estoque atual consolidado. Recebe os mapas prontos
 * (levelsTotalByProduct, eventExitsTotalByProduct, latestCountByProduct) para
 * não refazer trabalho quando o chamador já os tem.
 */
export const buildCurrentStockByProduct = (
  levelsTotalByProduct: Map<string, number>,
  latestAdjustmentByProduct: Map<string, StockAdjustment>,
  eventExitsTotalByProduct: Map<string, number>,
  latestCountByProduct: Map<string, LatestCountRef> = new Map(),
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
    const adjustmentActive = isAdjustmentActive(
      latestAdjustment,
      latestCountByProduct.get(pid),
    )
    const adjustmentDelta = adjustmentActive ? getAdjustmentDelta(latestAdjustment!) : 0
    const eventExitsTotal = eventExitsTotalByProduct.get(pid) || 0
    map.set(pid, {
      total: levelsTotal + adjustmentDelta - eventExitsTotal,
      levelsTotal,
      adjustmentDelta,
      latestAdjustment,
      adjustmentActive,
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
  adjustmentActive: false,
  eventExitsTotal: 0,
  ...(currentStockByProduct.get(productId) || {}),
})
