import { InventoryLevel } from '@/services/inventory_levels'
import { InventoryCount } from '@/services/inventory_counts'
import { Compra } from '@/services/compras'
import { Product } from '@/services/products'
import { isProcessedProduct } from '@/lib/processed-products'
import { CostCategoryType } from '@/lib/cost-categories'
import { StockAdjustment } from '@/services/stock_adjustments'
import { EventStockExit } from '@/services/event_stock_exits'
import { getStockAtDate, getEventExitsInRange } from '@/lib/stock-time-machine'

export { getStockAtDate }

/**
 * Marco temporal do FIM do período de CMV: último milissegundo do último dia.
 * O estoque final é lido nesse marco (e não em 00:00 do último dia) para que a
 * contagem de FECHAMENTO feita durante o último dia entre como estoque final
 * do período — e, por continuidade, como estoque inicial do período seguinte.
 * O estoque inicial (00:00 do primeiro dia) e o filtro de compras permanecem
 * exatamente como estavam.
 *
 * IMPORTANTE — fuso: as datas do período chegam como `new Date('yyyy-MM-dd')`
 * (meia-noite UTC) e os timestamps do banco são gravados no relógio de parede
 * com sufixo Z (ex.: contagem das 21h42 de 13/12 → '2026-12-13 21:42:45.589Z').
 * Todo o sistema compara nesses marcos de dia UTC; usar endOfDay() do date-fns
 * aqui (fuso LOCAL do navegador, UTC−3) virava "23:59 do dia 13" = 13/12
 * 02:59:59Z e as contagens de fechamento da noite do último dia ficavam FORA
 * do estoque final (EI = EF e CMV = compras). Por isso o marco é construído
 * direto em UTC, sem depender do fuso do dispositivo.
 */
const MS_IN_DAY = 86_400_000
const periodEndMarker = (endDate: Date): Date => {
  const utcDayStart = Date.UTC(
    endDate.getUTCFullYear(),
    endDate.getUTCMonth(),
    endDate.getUTCDate(),
  )
  return new Date(utcDayStart + MS_IN_DAY - 1)
}

export interface CMVBreakdown {
  product: Product
  estoqueInicial: number
  compras: number
  estoqueFinal: number
  cmv: number
  /** Preço unitário usado no CMV (média ponderada estoque anterior + compra; fallback: cadastro). */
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
  /** Valor de compras avulsas (sem produto) no período que ficou FORA do CMV por causa do filtro de categoria. */
  comprasAvulsasExcluded?: number
  comprasAvulsasExcludedCount?: number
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
  /** Preço unitário usado no CMV (média ponderada estoque anterior + compra; fallback: cadastro). */
  unitPrice: number
}

/**
 * Preço unitário do CMV: MÉDIA PONDERADA DE DUAS PARCELAS — o estoque anterior
 * (quantidade em estoque ao INÍCIO do período, no preço que já vigorava) e a
 * última compra do período (quantidade comprada, no preço da última compra
 * vinculada). Nada de depreciação sobre o histórico inteiro de compras.
 *
 * Preço que "já vigorava" antes do período: o da última compra vinculada ANTES
 * do início do período; sem nenhuma, o `price` do cadastro (o próprio estoque
 * inicial é valorizado por esse preço, então a parcela anterior é coerente).
 * Fallbacks:
 *   − sem compra dentro do período: só a parcela do estoque anterior (preço
 *     anterior/cadastro) — nunca o preço de uma compra futura;
 *   − sem estoque anterior (0): só a parcela da compra;
 *   − nenhum dos dois: undefined — o chamador cai para o `price` do cadastro.
 */
export function getLastPurchaseUnitPrice(
  compras: Compra[],
  productId: string,
  startDate: Date,
  endDate: Date,
  previousStockQtd: number,
  registeredPrice = 0,
): number | undefined {
  const parseDate = (s: string) => new Date(String(s).split(' ')[0])

  // Parcela 1: preço que vigorava ANTES do período (última compra anterior;
  // sem nenhuma, o preço do cadastro). Compras com preço 0 são ignoradas.
  let prevPrice: number | undefined
  let prevLatest: Compra | undefined
  for (const c of compras) {
    if (c.product_id !== productId || !(c.price > 0)) continue
    const d = parseDate(c.date)
    if (d >= startDate) continue
    if (!prevLatest) {
      prevLatest = c
      continue
    }
    const dl = parseDate(prevLatest.date)
    if (d > dl || (d.getTime() === dl.getTime() && c.created > prevLatest.created)) prevLatest = c
  }
  if (prevLatest) prevPrice = prevLatest.price || 0
  else if (previousStockQtd > 0 && registeredPrice > 0) prevPrice = registeredPrice

  // Parcela 2: a última compra DENTRO do período (empate na data resolve pelo
  // `created` mais recente).
  let latest: Compra | undefined
  for (const c of compras) {
    if (c.product_id !== productId || !(c.price > 0)) continue
    const d = parseDate(c.date)
    if (d < startDate || d > endDate) continue
    if (!latest) {
      latest = c
      continue
    }
    const dl = parseDate(latest.date)
    if (d > dl || (d.getTime() === dl.getTime() && c.created > latest.created)) latest = c
  }

  const prevQtd = previousStockQtd > 0 ? previousStockQtd : 0
  const prevValue = prevPrice !== undefined ? prevQtd * prevPrice : 0
  const purchaseQtd = latest ? latest.quantity || 0 : 0
  const purchaseValue = latest ? purchaseQtd * (latest.price || 0) : 0
  const totalQtd = prevQtd + purchaseQtd

  if (totalQtd <= 0) return undefined
  return (prevValue + purchaseValue) / totalQtd
}

/**
 * Fonte de custo relevante para o CMV. Matéria-prima é todo produto sem
 * `cost_category` ou com 'CMV'. Os demais tipos (Operacional, Eventos,
 * Alimentação de funcionários etc.) são DESPESAS, não CMV: seguem o mesmo
 * motor de estoque, mas podem ser isolados pelo filtro "Tipo de Despesa"
 * da aba CMV (cena-risotteria).
 */
export type CmvCostSourceFilter = 'cmv_raw_material' | CostCategoryType

function isCmvCostSource(product: Pick<Product, 'cost_category'>): boolean {
  return !product.cost_category || product.cost_category === 'CMV'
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
  // Compras de produtos PROCESSADOS não contabilizam como compra/consumo:
  // o CMV deles é (estoque inicial − estoque final) × preço do cadastro.
  const processed = isProcessedProduct(product)
  const matchingCompras = compras.filter((c) => {
    if (c.product_id !== product.id) return false
    if (processed) return false
    const d = new Date(c.date.split(' ')[0])
    return d >= startDate && d <= endDate
  })

  const comprasQtd = matchingCompras.reduce((sum, c) => sum + (c.quantity || 0), 0)
  const productCompras = matchingCompras.reduce(
    (sum, c) => sum + (c.quantity || 0) * (c.price || 0),
    0,
  )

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
      unitPrice: 0,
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
  // Estoque final no marco de virada do dia (23:59:59.999 do último dia, em
  // UTC — ver periodEndMarker): contagem de fechamento do último dia entra
  // no período.
  const estoqueFinalQtd = getStockAtDate(
    product.id,
    periodEndMarker(endDate),
    levels,
    counts,
    adjustments,
    eventExits,
  )

  // Preço unitário do CMV: para PROCESSADOS é sempre o preço do cadastro
  // (compras desconsideradas); para matéria-prima, média ponderada de duas
  // parcelas (estoque anterior × preço vigente + última compra do período ×
  // preço dela). Fallback: cadastro.
  const unitPrice = processed
    ? product.price || 0
    : (getLastPurchaseUnitPrice(
        compras,
        product.id,
        startDate,
        endDate,
        estoqueInicialQtd,
        product.price || 0,
      ) ??
      (product.price || 0))

  // Saídas para evento DENTRO do período: o estoque final já caiu com elas,
  // mas o custo não é consumo do restaurante (vai para a fonte "Eventos") —
  // devolvemos a quantidade ao consumo apurado para não inflar o CMV.
  const exitsInRangeQtd = getEventExitsInRange(
    eventExits,
    product.id,
    startDate,
    periodEndMarker(endDate),
  )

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
  // Filtro opcional por TIPO DE DESPESA (aba CMV):
  //  − undefined (padrão): comportamento atual — só matéria-prima ('CMV');
  //  − 'cmv_raw_material': idem, explícito;
  //  − um tipo de `cost_category` (ex.: 'Operacional'): isola os itens
  //    DESSE tipo. A regra de cálculo por produto não muda — apenas quem entra.
  costSourceFilter?: CmvCostSourceFilter,
  // Quando um filtro de CATEGORIA de produto está ativo, as compras avulsas
  // (sem produto vinculado) ficam FORA do CMV filtrado: elas não têm produto,
  // logo nenhuma categoria para conferir. Sem filtro de categoria, entra como
  // sempre. O valor deixado de fora volta em `comprasAvulsasExcluded` para o
  // aviso de visibilidade do relatório.
  categoryFilterActive?: boolean,
): CMVResult {
  // Processados ENTRAM no breakdown e nos totais, com regra própria:
  //   CMV = (estoque inicial − estoque final) × preço do cadastro,
  // sem parcela de compra (as compras deles são desconsideradas).
  // Matéria-prima segue como está: EI + compras − EF.
  const cmvProducts = products.filter((p) =>
    costSourceFilter && costSourceFilter !== 'cmv_raw_material'
      ? (p.cost_category || 'CMV') === costSourceFilter
      : isCmvCostSource(p),
  )

  const breakdown = cmvProducts.map((product) => {
    const processed = isProcessedProduct(product)
    const estoqueInicialQtd = getStockAtDate(
      product.id,
      startDate,
      levels,
      counts,
      adjustments,
      eventExits,
    )
    // Estoque final no marco de virada do dia (23:59:59.999 do último dia):
    // contagem de fechamento do último dia entra no período.
    const estoqueFinalQtd = getStockAtDate(
      product.id,
      periodEndMarker(endDate),
      levels,
      counts,
      adjustments,
      eventExits,
    )

    // Preço unitário do CMV: para PROCESSADOS é sempre o preço do cadastro;
    // para matéria-prima, média ponderada de duas parcelas (estoque anterior ×
    // preço vigente + última compra do período × preço dela). Fallback: cadastro.
    const unitPrice = processed
      ? product.price || 0
      : (getLastPurchaseUnitPrice(
          compras,
          product.id,
          startDate,
          endDate,
          estoqueInicialQtd,
          product.price || 0,
        ) ??
        (product.price || 0))

    const exitsInRangeQtd = getEventExitsInRange(
      eventExits,
      product.id,
      startDate,
      periodEndMarker(endDate),
    )

    const matchingCompras = compras.filter((c) => {
      if (c.product_id !== product.id) return false
      // Compras de processados ficam fora (sem dupla contagem com matéria-prima)
      if (processed) return false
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
    // Processados: compras zeradas ⇒ CMV = (EI − EF − saídas evento) × cadastro.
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

  // Compras avulsas (sem produto vinculado) no período. Com filtro por TIPO de
  // despesa: apenas as daquele tipo (padrão/`cmv_raw_material` = só 'CMV'),
  // mesma regra dos produtos acima — comportamento preservado (v0.0.135).
  const avulsasInPeriod = compras.filter((c) => {
    if (!c.is_avulsa && c.product_id) return false
    const d = new Date(c.date.split(' ')[0])
    return d >= startDate && d <= endDate
  })
  const avulsaMatchesCostSource = (c: Compra) => {
    const costCat = c.cost_category || 'CMV'
    if (costSourceFilter && costSourceFilter !== 'cmv_raw_material') {
      return costCat === costSourceFilter
    }
    return costCat === 'CMV'
  }

  // Com filtro de CATEGORIA ativo, NENHUMA avulsa entra no CMV filtrado: elas
  // não têm produto, logo nenhuma categoria para conferir — entrariam todas,
  // de qualquer tipo, vazando para o total filtrado.
  const avulsasCMV = categoryFilterActive ? [] : avulsasInPeriod.filter(avulsaMatchesCostSource)
  // Deixadas de fora PELO filtro de categoria (ou seja, as que a regra de tipo
  // deixaria entrar): viram o aviso de visibilidade, não entram no total.
  const avulsasExcluded = categoryFilterActive
    ? avulsasInPeriod.filter(avulsaMatchesCostSource)
    : []

  const totalAvulsasCMV = avulsasCMV.reduce((sum, c) => sum + (c.quantity || 1) * (c.price || 0), 0)
  const totalAvulsasExcluded = avulsasExcluded.reduce(
    (sum, c) => sum + (c.quantity || 1) * (c.price || 0),
    0,
  )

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
    comprasAvulsasExcluded: totalAvulsasExcluded,
    comprasAvulsasExcludedCount: avulsasExcluded.length,
  }
}
