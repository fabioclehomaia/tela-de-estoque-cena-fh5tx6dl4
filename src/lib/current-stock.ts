import { InventoryLevel } from '@/services/inventory_levels'
import { EventStockExit } from '@/services/event_stock_exits'
import { buildAdjustmentsByCountId, type StockAdjustment } from '@/services/stock_adjustments'
import { getAdjustmentDelta } from '@/lib/stock-time-machine'

/**
 * FONTE ÚNICA DE VERDADE do estoque atual por produto.
 *
 * Regra (idêntica à reconstrução histórica em stock-time-machine.ts):
 *   estoque atual = soma dos inventory_levels gravados
 *                   + delta dos ajustes VIGENTES de cada subárea (stock_adjustments),
 *                     válido enquanto a contagem que ele retifica (campo `count`)
 *                     continuar sendo a MAIS RECENTE contagem DA SUA SUBÁREA —
 *                     contagens posteriores de OUTRAS subáreas NÃO superam o
 *                     ajuste (caso MANTEIGA)
 *                   − saídas para evento (event_stock_exits).
 *
 * inventory_levels guardam o valor CONTADO por subárea; o ajuste é a retificação
 * sobre esse valor (não é uma contagem nova de uma subárea). Saídas para evento
 * são fonte retroativa própria: não alteram o nível gravado, só o estoque atual.
 *
 * Todas as telas (Estoque Atual, Lista de Compras, modal de distribuição por
 * subárea, Auditoria, CMV) usam esta função ou o mapa derivado dela — nunca
 * somam níveis isoladamente.
 */

export interface CurrentStockInfo {
  /** Estoque atual do produto (níveis + ajustes vigentes − saídas para evento). */
  total: number
  /** Soma bruta dos níveis gravados por subárea. */
  levelsTotal: number
  /** Delta dos ajustes vigentes (soma por subárea; 0 quando vencido ou sem ajuste). */
  adjustmentDelta: number
  /** Ajuste mais recente do produto, mesmo quando vencido (para exibir origem). */
  latestAdjustment?: StockAdjustment
  /** true quando pelo menos um ajuste vigora (retifica a contagem mais recente da subárea dela). */
  adjustmentActive: boolean
  /** Total já retirado para eventos. */
  eventExitsTotal: number
}

const parseDb = (s: string): number => new Date(String(s).replace(' ', 'T')).getTime()

/** Referência leve de contagem (id + data) — suficiente para validar vigência. */
export interface LatestCountRef {
  id: string
  created: string
  subarea_id: string
}

/**
 * O ajuste vale enquanto a contagem que ele retifica (campo `count`) for a MAIS
 * RECENTE contagem DA SUA SUBÁREA. Vigência por subárea é obrigatória — caso
 * MANTEIGA: contagem 06/12 00:39 (subárea A) ajustada 0→50; contagens de 19:19 e
 * 19:43 nas subáreas B e C NÃO superam o ajuste. Caso PUDIM: ajuste sobre a
 * contagem de 29/11 e depois contagem nova DA MESMA subárea ⇒ ajuste vencido,
 * estoque atual = só a nova contagem. Sem nenhuma contagem conhecida para o
 * produto na subárea, mantém-se o ajuste ativo (não depende da janela carregada).
 */
export const isAdjustmentActive = (
  adjustment: StockAdjustment | undefined,
  latestCountOfAdjustedSubarea: LatestCountRef | undefined,
): boolean => {
  if (!adjustment) return false
  const adjustedCountId = adjustment.count || adjustment.expand?.count?.id || ''
  if (!adjustedCountId) return false
  if (!latestCountOfAdjustedSubarea) return true
  return adjustedCountId === latestCountOfAdjustedSubarea.id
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
 * Mapa productId -> ajuste mais recente do produto (por data de gravação),
 * junto com a contagem retificada por ele (a âncora da vigência).
 */
export interface LatestAdjustmentEntry {
  adjustment: StockAdjustment
  /** Id da contagem retificada (campo count do ajuste). */
  countId: string
}

/**
 * Mapa productId -> contagem mais recente por SUBÁREA. `counts` são as contagens
 * que o chamador tem em memória (Auditoria: últimos 60 dias; Reports: janela
 * global; useCurrentStock: todas as contagens carregadas pelo app).
 */
export const buildLatestCountBySubarea = (
  counts: { id: string; product_id: string; subarea_id: string; created: string }[],
): Map<string, Map<string, LatestCountRef>> => {
  const byProduct = new Map<string, Map<string, LatestCountRef>>()
  for (const c of counts) {
    if (!c.product_id || !c.subarea_id) continue
    let bySubarea = byProduct.get(c.product_id)
    if (!bySubarea) {
      bySubarea = new Map()
      byProduct.set(c.product_id, bySubarea)
    }
    const prev = bySubarea.get(c.subarea_id)
    if (!prev || parseDb(c.created) > parseDb(prev.created)) {
      bySubarea.set(c.subarea_id, { id: c.id, created: c.created, subarea_id: c.subarea_id })
    }
  }
  return byProduct
}

/**
 * Mapa productId -> delta dos ajustes VIGENTES. Um ajuste vigora enquanto a
 * contagem que ele retifica continuar sendo a mais recente DA SUA SUBÁREA.
 * Recebe as contagens (não um mapa pronto) porque a vigência depende da
 * subárea de CADA contagem retificada — o mapa por produto+subárea é derivado
 * aqui, na fonte única.
 */
export interface AdjustmentStateEntry {
  /** Soma dos deltas dos ajustes VIGENTES do produto (um por subárea, no máximo). */
  delta: number
  /** true quando pelo menos um ajuste do produto vigora. */
  active: boolean
  /** Ajuste mais recente do produto (por data de gravação), vigente ou não. */
  latestAdjustment?: StockAdjustment
}

/**
 * Mapa productId -> estado dos ajustes. Recebe a LISTA COMPLETA de ajustes: um
 * produto pode ter ajustes vigentes em subáreas diferentes ao mesmo tempo (ex.:
 * retificar a contagem de 29/11 da subárea A e a de 06/12 da subárea B) — pegar
 * só o ajuste "mais recente por produto" descartava o delta da outra subárea.
 */
export const buildActiveAdjustmentDeltaByProduct = (
  adjustments: StockAdjustment[],
  counts: { id: string; product_id: string; subarea_id: string; created: string }[],
): Map<string, AdjustmentStateEntry> => {
  // Último ajuste por contagem retificada: retificar a mesma contagem duas vezes
  // gera vários ajustes — só o mais recente de cada contagem vale.
  const latestByCount = buildAdjustmentsByCountId(adjustments)
  const latestByProductSubarea = buildLatestCountBySubarea(counts)
  const map = new Map<string, AdjustmentStateEntry>()
  for (const adjustment of latestByCount.values()) {
    const pid = adjustment.product
    const entry: AdjustmentStateEntry = map.get(pid) || { delta: 0, active: false }
    if (
      !entry.latestAdjustment ||
      parseDb(adjustment.created) > parseDb(entry.latestAdjustment.created)
    ) {
      entry.latestAdjustment = adjustment
    }
    const countId = adjustment.count || adjustment.expand?.count?.id || ''
    // Subárea da contagem retificada: vem do expand do ajuste ou da contagem carregada.
    const subareaId =
      adjustment.expand?.count?.subarea_id || counts.find((c) => c.id === countId)?.subarea_id || ''
    if (countId && !subareaId) {
      // Sem como saber a subárea (contagem não carregada): mantém o ajuste ativo
      // para não depender da janela em memória.
      entry.delta += getAdjustmentDelta(adjustment)
      entry.active = true
    } else {
      const latest = subareaId ? latestByProductSubarea.get(pid)?.get(subareaId) : undefined
      if (isAdjustmentActive(adjustment, latest)) {
        entry.delta += getAdjustmentDelta(adjustment)
        entry.active = true
      }
    }
    map.set(pid, entry)
  }
  return map
}

/**
 * Mapa productId -> estoque atual consolidado. Recebe os mapas prontos
 * (levelsTotalByProduct, eventExitsTotalByProduct) e as contagens carregadas
 * para validar a vigência por subárea na própria fonte.
 */
export const buildCurrentStockByProduct = (
  levelsTotalByProduct: Map<string, number>,
  adjustments: StockAdjustment[],
  eventExitsTotalByProduct: Map<string, number>,
  counts: { id: string; product_id: string; subarea_id: string; created: string }[] = [],
): Map<string, CurrentStockInfo> => {
  const adjustmentState = buildActiveAdjustmentDeltaByProduct(adjustments, counts)
  const map = new Map<string, CurrentStockInfo>()
  const productIds = new Set<string>([
    ...levelsTotalByProduct.keys(),
    ...adjustmentState.keys(),
    ...eventExitsTotalByProduct.keys(),
  ])
  for (const pid of productIds) {
    const levelsTotal = levelsTotalByProduct.get(pid) || 0
    const {
      delta: adjustmentDelta,
      active: adjustmentActive,
      latestAdjustment,
    } = adjustmentState.get(pid) || { delta: 0, active: false, latestAdjustment: undefined }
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
