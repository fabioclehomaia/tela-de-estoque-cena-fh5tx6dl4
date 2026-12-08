import { InventoryLevel } from '@/services/inventory_levels'
import { InventoryCount } from '@/services/inventory_counts'
import { Compra } from '@/services/compras'
import { Product } from '@/services/products'
import { isProcessedProduct } from '@/lib/processed-products'
import { StockAdjustment } from '@/services/stock_adjustments'
import { EventStockExit } from '@/services/event_stock_exits'
import { getStockAtDate, getEventExitsInRange } from '@/lib/stock-time-machine'

export { getStockAtDate }

export interface CMVBreakdown {
  product: Product
  estoqueInicial: number
  compras: number
  estoqueFinal: number
  cmv: number
  /** Preço unitário usado no CMV (última compra vinculada; fallback: cadastro). */
  unitPrice: number
  // Quantidades físicas reais na unidade de medida do produto
  estoqueInicialQtd: number
  comprasQtd: number
  estoqueFinalQtd: number
  consumoQtd: number
}

export interface CMVResult {
  breakdown: CMVBreakdown[]
  totalInicial: number
  totalCompras: number
  totalFinal: number
  totalCMV: number
  comprasAvulsasCMV?: number
  comprasAvulsasCount?: number
}

export interface ProductConsumptionDetail {
  product: Product
  estoqueInicial: number
  compras: number
  estoqueFinal: number
  consumoValor: number
  estoqueInicialQtd: number
  comprasQtd: number
  estoqueFinalQtd: number
  consumoQtd: number
  comprasCount: number
  hasInventoryData: boolean // true se o produto tem contagens ou registro de nível de estoque
  /** Preço unitário usado no CMV (última compra vinculada; fallback: cadastro). */
  unitPrice: number
}

/**
 * Preço unitário para o CMV: o da compra vinculada MAIS RECENTE do produto até
 * o fim do período apurado (nunca uma compra futura — em período passado não se
 * usa preço de compra que ainda não tinha acontecido). Empate na data resolve
 * pelo `created` mais recente. Compras com preço 0/ausente são ignoradas.
 * Sem nenhuma compra elegível, devolve undefined — o chamador cai para o
 * `price` do cadastro (média ponderada, que segue existindo para outros fins).
 */
export function getLastPurchaseUnitPrice(
  compras: Compra[],
  productId: string,
  endDate: Date,
): number | undefined {
  const parseDate = (s: string) => new Date(String(s).split(' ')[0])
  let latest: Compra | undefined
  for (const c of compras) {
    if (c.product_id !== productId || !(c.price > 0)) continue
    const d = parseDate(c.date)
    if (d > endDate) continue
    if (!latest) {
      latest = c
      continue
    }
    const dl = parseDate(latest.date)
    if (d > dl || (d.getTime() === dl.getTime() && c.created > latest.created)) latest = c
  }
  return latest ? latest.price || 0 : undefined
}

/**
 * Parâmetro opcional `adjustments` (stock_adjustments): quando informado, o
 * estoque reconstruído passa a incorporar os ajustes PELA DATA DA CONTAGEM
 * retificada (adjustment_date), e não pela data de gravação do ajuste — é o
 * que torna o CMV retroativo: contagem ajustada dentro do período altera o
 * estoque inicial/final daquele período, mesmo com ajuste gravado depois.
 */
export function calculateProductConsumption(
  product: Product,
  compras: Compra[],
  levels: InventoryLevel[],
  counts: InventoryCount[],
  startDate: Date,
  endDate: Date,
  adjustments: StockAdjustment[] = [],
  eventExits: EventStockExit[] = [],
): ProductConsumptionDetail {
  const matchingCompras = compras.filter((c) => {
    if (c.product_id !== product.id) return false
    // Compras de produtos PROCESSADOS não contabilizam como compra/consumo
    if (isProcessedProduct(product)) return false
    const d = new Date(c.date.split(' ')[0])
    return d >= startDate && d <= endDate
  })

  const comprasQtd = matchingCompras.reduce((sum, c) => sum + (c.quantity || 0), 0)
  const productCompras = matchingCompras.reduce(
    (sum, c) => sum + (c.quantity || 0) * (c.price || 0),
    0,
  )

  // Preço unitário do CMV: o da ÚLTIMA COMPRA VINCULADA do produto até o fim do
  // período (nunca preço de compra futura). Fallback: preço do cadastro.
  const lastPurchasePrice = getLastPurchaseUnitPrice(compras, product.id, endDate)
  const unitPrice = lastPurchasePrice !== undefined ? lastPurchasePrice : product.price || 0

  // Verificar se o produto possui histórico de contagens ou nível de estoque
  const hasCounts = counts.some((c) => c.product_id === product.id)
  const hasLevels = levels.some((l) => l.product_id === product.id && (l.quantity ?? 0) > 0)
  const hasInventoryData = hasCounts || hasLevels

  if (!hasInventoryData) {
    // Sem nenhuma contagem ou nível de estoque registrado:
    // O consumo não pode ser inventado. Consideramos apenas compras diretas
    return {
      product,
      estoqueInicial: 0,
      compras: productCompras,
      estoqueFinal: 0,
      consumoValor: productCompras,
      estoqueInicialQtd: 0,
      comprasQtd,
      estoqueFinalQtd: 0,
      consumoQtd: comprasQtd,
      comprasCount: matchingCompras.length,
      hasInventoryData: false,
      unitPrice,
    }
  }

  const estoqueInicialQtd = getStockAtDate(
    product.id,
    startDate,
    levels,
    counts,
    adjustments,
    eventExits,
  )
  const estoqueFinalQtd = getStockAtDate(
    product.id,
    endDate,
    levels,
    counts,
    adjustments,
    eventExits,
  )

  // Saídas para evento DENTRO do período: o estoque final já caiu com elas,
  // mas o custo não é consumo do restaurante (vai para a fonte "Eventos") —
  // devolvemos a quantidade ao consumo apurado para não inflar o CMV.
  const exitsInRangeQtd = getEventExitsInRange(eventExits, product.id, startDate, endDate)

  const estoqueInicial = estoqueInicialQtd * unitPrice
  const estoqueFinal = estoqueFinalQtd * unitPrice
  const consumoQtd = estoqueInicialQtd + comprasQtd - estoqueFinalQtd - exitsInRangeQtd
  const consumoValor = estoqueInicial + productCompras - estoqueFinal - exitsInRangeQtd * unitPrice

  return {
    product,
    estoqueInicial,
    compras: productCompras,
    estoqueFinal,
    consumoValor,
    estoqueInicialQtd,
    comprasQtd,
    estoqueFinalQtd,
    consumoQtd,
    comprasCount: matchingCompras.length,
    hasInventoryData: true,
    unitPrice,
  }
}

export function calculateCMV(
  products: Product[],
  compras: Compra[],
  levels: InventoryLevel[],
  counts: InventoryCount[],
  startDate: Date,
  endDate: Date,
  adjustments: StockAdjustment[] = [],
  eventExits: EventStockExit[] = [],
): CMVResult {
  // Produtos PROCESSADOS (produzidos na cozinha) entram no CMV pela matéria-
  // prima: excluídos do breakdown e, portanto, de todos os totais.
  const cmvProducts = products.filter(
    (p) => (!p.cost_category || p.cost_category === 'CMV') && !isProcessedProduct(p),
  )

  const breakdown = cmvProducts.map((product) => {
    // Preço unitário do CMV: o da ÚLTIMA COMPRA VINCULADA do produto até o fim
    // do período (nunca preço de compra futura). Fallback: preço do cadastro.
    const lastPurchasePrice = getLastPurchaseUnitPrice(compras, product.id, endDate)
    const unitPrice = lastPurchasePrice !== undefined ? lastPurchasePrice : product.price || 0
    const estoqueInicialQtd = getStockAtDate(
      product.id,
      startDate,
      levels,
      counts,
      adjustments,
      eventExits,
    )
    const estoqueFinalQtd = getStockAtDate(
      product.id,
      endDate,
      levels,
      counts,
      adjustments,
      eventExits,
    )
    const exitsInRangeQtd = getEventExitsInRange(eventExits, product.id, startDate, endDate)

    const matchingCompras = compras.filter((c) => {
      if (c.product_id !== product.id) return false
      const d = new Date(c.date)
      return d >= startDate && d <= endDate
    })

    const comprasQtd = matchingCompras.reduce((sum, c) => sum + (c.quantity || 0), 0)
    const productCompras = matchingCompras.reduce(
      (sum, c) => sum + (c.quantity || 0) * (c.price || 0),
      0,
    )

    const estoqueInicial = estoqueInicialQtd * unitPrice
    const estoqueFinal = estoqueFinalQtd * unitPrice
    // A saída para evento derruba o estoque final, mas o custo dela não é CMV:
    // desconta a quantidade saída para evento do consumo apurado do período.
    const cmv = estoqueInicial + productCompras - estoqueFinal - exitsInRangeQtd * unitPrice
    const consumoQtd = estoqueInicialQtd + comprasQtd - estoqueFinalQtd - exitsInRangeQtd

    return {
      product,
      estoqueInicial,
      compras: productCompras,
      estoqueFinal,
      cmv,
      estoqueInicialQtd,
      comprasQtd,
      estoqueFinalQtd,
      consumoQtd,
      unitPrice,
    }
  })

  // Compras avulsas cuja fonte de custo seja 'CMV' no período
  const avulsasCMV = compras.filter((c) => {
    if (!c.is_avulsa && c.product_id) return false
    const costCat = c.cost_category || 'CMV'
    if (costCat !== 'CMV') return false
    const d = new Date(c.date.split(' ')[0])
    return d >= startDate && d <= endDate
  })

  const totalAvulsasCMV = avulsasCMV.reduce((sum, c) => sum + (c.quantity || 1) * (c.price || 0), 0)

  const produtosTotalInicial = breakdown.reduce((s, b) => s + b.estoqueInicial, 0)
  const produtosTotalCompras = breakdown.reduce((s, b) => s + b.compras, 0)
  const produtosTotalFinal = breakdown.reduce((s, b) => s + b.estoqueFinal, 0)
  const produtosTotalCMV = breakdown.reduce((s, b) => s + b.cmv, 0)

  return {
    breakdown,
    totalInicial: produtosTotalInicial,
    totalCompras: produtosTotalCompras + totalAvulsasCMV,
    totalFinal: produtosTotalFinal,
    totalCMV: produtosTotalCMV + totalAvulsasCMV,
    comprasAvulsasCMV: totalAvulsasCMV,
    comprasAvulsasCount: avulsasCMV.length,
  }
}
