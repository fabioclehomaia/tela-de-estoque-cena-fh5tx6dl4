import { Compra } from '@/services/compras'
import { Product } from '@/services/products'
import { Fornecedor } from '@/services/fornecedores'
import { filterCompras, PurchasesFilterState } from './purchases-filter'

/** Fonte de custo "Eventos" — fora do CMV e da média ponderada. */
export const EVENTOS_CATEGORY = 'Eventos'

export interface EventPurchasesSummary {
  totalAmount: number
  totalLines: number
  rows: { productId: string; name: string; unit: string; quantity: number; amount: number }[]
}

/**
 * Resumo da categoria Eventos no período filtrado: total gasto e quantidade
 * por produto (compras vinculadas a produto; avulsas entram só no total).
 */
export function buildEventosSummary(
  compras: Compra[],
  productsMap: Map<string, Product>,
): EventPurchasesSummary {
  const byProduct = new Map<string, { quantity: number; amount: number }>()
  let totalAmount = 0
  let totalLines = 0

  for (const c of compras) {
    const isAvulsa = Boolean(c.is_avulsa || !c.product_id)
    const product = c.product_id ? productsMap.get(c.product_id) || c.expand?.product_id : undefined
    const effectiveCategory = isAvulsa
      ? c.cost_category || 'CMV'
      : product?.cost_category || c.cost_category || 'CMV'
    if (effectiveCategory !== EVENTOS_CATEGORY) continue

    const amount = (c.quantity || 1) * (c.price || 0)
    totalAmount += amount
    totalLines++

    if (!isAvulsa && c.product_id) {
      const entry = byProduct.get(c.product_id) || { quantity: 0, amount: 0 }
      entry.quantity += c.quantity || 0
      entry.amount += amount
      byProduct.set(c.product_id, entry)
    }
  }

  const rows = Array.from(byProduct.entries())
    .map(([productId, agg]) => {
      const product = productsMap.get(productId)
      return {
        productId,
        name: product?.name || 'Produto',
        unit: product?.unit || 'un',
        quantity: agg.quantity,
        amount: agg.amount,
      }
    })
    .sort((a, b) => b.amount - a.amount)

  return { totalAmount, totalLines, rows }
}

/** Linhas extras do resumo Eventos para o CSV do relatório de compras. */
export function buildEventosCsvSections(
  compras: Compra[],
  productsMap: Map<string, Product>,
): string[] {
  const summary = buildEventosSummary(compras, productsMap)
  const fmt = (n: number) =>
    n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const fmtQtd = (n: number) =>
    n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 4 })

  const lines: string[] = []
  lines.push('')
  lines.push(['RESUMO EVENTOS (PERÍODO FILTRADO)'].map((h) => `"${h}"`).join(';'))
  lines.push(['Total Gasto (R$)', fmt(summary.totalAmount)].map((c) => `"${c}"`).join(';'))
  lines.push(['Qtd de Lançamentos', String(summary.totalLines)].map((c) => `"${c}"`).join(';'))
  lines.push(['Produto', 'Unidade', 'Quantidade', 'Valor (R$)'].map((c) => `"${c}"`).join(';'))
  for (const row of summary.rows) {
    lines.push(
      [row.name, row.unit, fmtQtd(row.quantity), fmt(row.amount)].map((c) => `"${c}"`).join(';'),
    )
  }
  return lines
}

/**
 * Compras da categoria Eventos já passadas pelo filtro padrão da aba Compras
 * (período, fornecedor, busca, etc.) — reusa filterCompras com a categoria fixa.
 */
export function filterEventosCompras(
  compras: Compra[],
  filters: Omit<PurchasesFilterState, 'costCategory'>,
  productsMap: Map<string, Product>,
  suppliersMap: Map<string, Fornecedor>,
): Compra[] {
  return filterCompras(
    compras,
    { ...filters, costCategory: EVENTOS_CATEGORY },
    productsMap,
    suppliersMap,
  )
}
