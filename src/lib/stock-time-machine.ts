import { InventoryLevel } from '@/services/inventory_levels'
import { InventoryCount } from '@/services/inventory_counts'
import { StockAdjustment } from '@/services/stock_adjustments'
import { EventStockExit } from '@/services/event_stock_exits'

/** Data de uma contagem/ajuste (campos "yyyy-MM-dd HH:mm:ss.SSSZ" ou ISO). */
const parseDbDate = (s: string): Date => new Date(String(s).replace(' ', 'T'))

/**
 * Ajuste de estoque efetivo para a data da contagem retificada:
 * corrected_quantity − original_quantity (pode ser negativo).
 */
export const getAdjustmentDelta = (a: StockAdjustment): number =>
  (a.corrected_quantity || 0) - (a.original_quantity || 0)

/**
 * Ajuste mais recente (por data de gravação) para o par produto+contagem.
 * Recontar a mesma contagem gera vários ajustes: só o último vale.
 */
export const getLatestAdjustmentForCount = (
  adjustments: StockAdjustment[],
  productId: string,
  countId: string,
): StockAdjustment | undefined => {
  let latest: StockAdjustment | undefined
  for (const a of adjustments) {
    if (a.product !== productId || a.count !== countId) continue
    if (!latest || parseDbDate(a.created) > parseDbDate(latest.created)) latest = a
  }
  return latest
}

/**
 * Ajuste mais recente por contagem retificada, indexado por countId. Usado para
 * saber o valor CORRIGIDO de qualquer contagem (mesmo quando o ajuste dela já
 * foi superado por uma contagem posterior da mesma subárea — nesse caso a
 * correção ainda vale ENTRE a contagem retificada e a que a superou).
 */
const buildAdjByCountId = (
  adjustments: StockAdjustment[],
  productId: string,
): Map<string, StockAdjustment> => {
  const map = new Map<string, StockAdjustment>()
  for (const a of adjustments) {
    if (a.product !== productId) continue
    const existing = map.get(a.count)
    if (!existing || parseDbDate(a.created) > parseDbDate(existing.created)) map.set(a.count, a)
  }
  return map
}

/** Valor de estoque que uma contagem representa: o corrigido (ajuste) ou o contado. */
const valueOfCount = (
  count: InventoryCount,
  adjByCountId: Map<string, StockAdjustment>,
): number => {
  const adj = adjByCountId.get(count.id)
  if (adj) return adj.corrected_quantity || 0
  return count.counted_quantity || 0
}

/**
 * Delta total dos ajustes VIGENTES do produto: um ajuste vigora enquanto a
 * contagem que ele retifica (campo `count`) continuar sendo a MAIS RECENTE
 * contagem DA SUA SUBÁREA. Vigência por subárea é obrigatória: contagens de
 * outras subáreas no mesmo dia (caso MANTEIGA: contagem 00:39 ajustada 0→50 na
 * subárea A; contagens 19:19 e 19:43 nas subáreas B e C) NÃO superam o ajuste —
 * só uma nova contagem da MESMA subárea reancora a verdade.
 */
export const getActiveAdjustmentDelta = (
  productId: string,
  adjustments: StockAdjustment[],
  counts: InventoryCount[],
): number => {
  // Contagem mais recente do produto por subárea.
  const latestBySubarea = new Map<string, InventoryCount>()
  for (const c of counts) {
    if (c.product_id !== productId || !c.subarea_id) continue
    const prev = latestBySubarea.get(c.subarea_id)
    if (!prev || parseDbDate(c.created) > parseDbDate(prev.created)) {
      latestBySubarea.set(c.subarea_id, c)
    }
  }
  let total = 0
  for (const latest of latestBySubarea.values()) {
    const adj = getLatestAdjustmentForCount(adjustments, productId, latest.id)
    if (adj) total += getAdjustmentDelta(adj)
  }
  return total
}

/**
 * Quantidade retirada para evento do produto ENTRE a data-alvo e hoje
 * (event_date > date). A saída para evento NÃO altera o nível gravado
 * (inventory_levels): ela é uma fonte retroativa própria, como os ajustes.
 * Ou seja: para reconstruir o estoque de uma data passada, o que saiu para
 * evento DEPOIS dessa data precisa ser devolvido ao cálculo.
 */
export const getEventExitsAfter = (
  exits: EventStockExit[],
  productId: string,
  date: Date,
): number => {
  let total = 0
  for (const e of exits) {
    if (e.product !== productId) continue
    const exitDate = parseDbDate(e.event_date)
    if (exitDate > date) total += e.quantity || 0
  }
  return total
}

/**
 * Estoque físico do produto na data informada, reconstruído por subárea.
 *
 * Modelo (o mesmo da fonte única em current-stock.ts):
 *   estoque(date) = níveis gravados
 *                   + delta dos ajustes VIGENTES (contagem retificada ainda é a
 *                     mais recente da subárea dela) — a partir da DATA DA
 *                     CONTAGEM retificada, nunca antes
 *                   − saídas para evento até a data
 *                   − variação real de cada contagem posterior à data.
 *
 * A variação real de uma contagem X é medida contra o snapshot anterior DA
 * MESMA subárea (corrigido, se a contagem anterior tiver ajuste; na falta de
 * contagem carregada, o previous_quantity gravado na própria X). Isso corrige o
 * caso MANTEIGA no CMV: o estoque FINAL volta a incluir o +50 do ajuste
 * (74 = 24 de níveis + 50) e o estoque INICIAL fica em 29 — o delta do ajuste
 * cai no CMV do período da contagem retificada, sem vazar para os períodos
 * anteriores nem se repetir no seguinte.
 */
export function getStockAtDate(
  productId: string,
  date: Date,
  levels: InventoryLevel[],
  counts: InventoryCount[],
  adjustments: StockAdjustment[] = [],
  eventExits: EventStockExit[] = [],
): number {
  const adjByCountId = buildAdjByCountId(adjustments, productId)

  // 1. Saídas para evento anteriores ou no próprio dia da data-alvo: fazem
  //    parte do estoque daquela data (já saíram).
  const exitsUpToDate = eventExits
    .filter((e) => e.product === productId && parseDbDate(e.event_date) <= date)
    .reduce((sum, e) => sum + (e.quantity || 0), 0)

  // 2. Base: níveis gravados + ajustes vigentes (o nível guarda o valor CONTADO;
  //    o ajuste vigente é a retificação sobre ele).
  const levelsTotal = levels
    .filter((l) => l.product_id === productId)
    .reduce((sum, l) => sum + (l.quantity || 0), 0)
  const activeDelta = getActiveAdjustmentDelta(productId, adjustments, counts)
  let stock = levelsTotal + activeDelta - exitsUpToDate

  // 3. Contagens posteriores à data-alvo: desfaz a variação que cada uma causou,
  //    por subárea, medindo contra o snapshot anterior DA MESMA subárea.
  const bySubarea = new Map<string, InventoryCount[]>()
  for (const c of counts) {
    if (c.product_id !== productId) continue
    const key = c.subarea_id || `__count__${c.id}`
    const list = bySubarea.get(key)
    if (list) list.push(c)
    else bySubarea.set(key, [c])
  }
  for (const list of bySubarea.values()) {
    list.sort((a, b) => parseDbDate(a.created).getTime() - parseDbDate(b.created).getTime())
    for (let i = 0; i < list.length; i++) {
      const c = list[i]
      if (parseDbDate(c.created) <= date) continue
      const prev = i > 0 ? list[i - 1] : undefined
      const valueAfter = valueOfCount(c, adjByCountId)
      const valueBefore = prev ? valueOfCount(prev, adjByCountId) : c.previous_quantity || 0
      stock -= valueAfter - valueBefore
    }
  }

  return stock
}

/**
 * Quantidade total retirada para eventos do produto DENTRO do intervalo
 * [startDate, endDate] — usada para compensar o consumo apurado (CMV):
 * o que saiu para evento não é consumo de restaurante, e o custo vai para a
 * fonte "Eventos", não para CMV.
 */
export function getEventExitsInRange(
  exits: EventStockExit[],
  productId: string,
  startDate: Date,
  endDate: Date,
): number {
  let total = 0
  for (const e of exits) {
    if (e.product !== productId) continue
    const d = parseDbDate(e.event_date)
    if (d >= startDate && d <= endDate) total += e.quantity || 0
  }
  return total
}
