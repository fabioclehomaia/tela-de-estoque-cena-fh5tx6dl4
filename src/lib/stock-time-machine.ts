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
 * Estoque físico do produto na data informada: nível atual (inventory_levels)
 * reconstruído com TODAS as correções retroativas posteriores à data.
 *
 * Fontes das correções (em ordem decrescente de prioridade):
 *  1. stock_adjustments — delta do ajuste pela DATA DA CONTAGEM retificada
 *     (adjustment_date), mesmo que o ajuste tenha sido gravado depois;
 *  2. event_stock_exits — saída para evento com event_date posterior à data:
 *     devolve ao estoque histórico o que foi retirado depois;
 *  3. diferença da própria contagem (counted − previous), como hoje.
 *
 * Assim, um ajuste cuja contagem é DENTRO do período apurado altera o estoque
 * inicial e/ou final daquele período automaticamente — o CMV retroativo. E a
 * saída para evento cai do estoque ATUAL (nível gravado não muda; os relatórios
 * subtraem as saídas), mas não distorce o CMV: o consumo apurado no período
 * desconta o que foi retirado para evento.
 */
export function getStockAtDate(
  productId: string,
  date: Date,
  levels: InventoryLevel[],
  counts: InventoryCount[],
  adjustments: StockAdjustment[] = [],
  eventExits: EventStockExit[] = [],
): number {
  // Nível gravado já aparece líquido das saídas para evento nos relatórios
  // (Estoque Atual), então aqui não descontamos de novo o total: descontamos
  // apenas as saídas com event_date <= date, e as posteriores voltam.

  // 1. Saídas para evento anteriores ou no próprio dia da data-alvo: fazem
  //    parte do estoque daquela data (já saíram).
  const exitsUpToDate = eventExits
    .filter((e) => e.product === productId && parseDbDate(e.event_date) <= date)
    .reduce((sum, e) => sum + (e.quantity || 0), 0)

  const currentStock =
    levels
      .filter((l) => l.product_id === productId)
      .reduce((sum, l) => sum + (l.quantity || 0), 0) - exitsUpToDate

  // Correções de contagens posteriores à data, já consolidando o ajuste
  // (quando existir) no lugar da diferença bruta counted − previous.
  let retrospective = 0
  for (const c of counts) {
    if (c.product_id !== productId) continue
    const countDate = parseDbDate(c.created)
    if (countDate <= date) continue
    // O ajuste é a diferença real apurada na contagem: (corrigido − contado).
    // Só vale para a contagem que ele retifica (campo `count`) — nunca para
    // contagens posteriores, cuja diferença real é counted − previous.
    // Assim o CMV da semana da contagem ajustada fica corrigido, e o período
    // seguinte (a partir da próxima contagem) volta a usar as contagens
    // normalmente — o delta não vaza para frente.
    const adjustment = getLatestAdjustmentForCount(adjustments, productId, c.id)
    if (adjustment) {
      retrospective -= adjustment.corrected_quantity - adjustment.original_quantity
    } else {
      retrospective -= (c.counted_quantity || 0) - (c.previous_quantity || 0)
    }
  }

  return currentStock + retrospective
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
