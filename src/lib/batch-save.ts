import { createCompra, Compra, CostCategory } from '@/services/compras'
import { Product } from '@/services/products'

/** Uma linha do lançamento em lote — produto vinculado ou item avulso. */
export interface BatchLine {
  key: string
  /** item avulso: sem produto, só descrição + valor + fonte de custo */
  is_avulso: boolean
  product_id?: string
  quantity: number
  price: number // preço unitário
  description?: string
  cost_category?: CostCategory
}

export interface BatchHeader {
  supplier_id?: string
  nota_fiscal?: string
  payment_term?: string
  date: string // yyyy-MM-dd
}

export interface BatchLineFailure {
  key: string
  label: string
  reason: string
  line: BatchLine
}

/**
 * Grava as linhas do lote como compras individuais com cabeçalho comum
 * (fornecedor, data, nota fiscal, condição de pagamento). O preço do cadastro
 * de cada produto (regra "Última compra") é re-sincronizado DENTRO do serviço
 * createCompra — direto do banco, para todos os fluxos. Compras da fonte
 * "Eventos" nunca alteram o preço do cadastro (a regra também vive dentro de
 * createCompra) e não entram no CMV.
 *
 * Não é transacional no backend (PocketBase grava registro a registro); falhas
 * são coletadas por linha e devolvidas para o usuário reenviar só o que falhou.
 */
export async function saveBatchCompras(
  header: BatchHeader,
  lines: BatchLine[],
  products: Product[],
): Promise<{ saved: number; failures: BatchLineFailure[] }> {
  const productsMap = new Map(products.map((p) => [p.id, p]))
  const failures: BatchLineFailure[] = []
  let saved = 0

  for (const line of lines) {
    const label = line.is_avulso
      ? line.description || 'Item avulso'
      : productsMap.get(line.product_id || '')?.name || 'Item'

    const payload: Partial<Compra> = {
      date: header.date,
      nota_fiscal: header.nota_fiscal || undefined,
      payment_term: header.payment_term || undefined,
      quantity: line.quantity || 1,
      price: line.price,
      supplier_id: header.supplier_id || undefined,
      product_id: line.is_avulso ? undefined : line.product_id,
      is_avulsa: line.is_avulso,
      // Fonte de custo: gravada sempre que a linha traz uma — é o que marca a
      // linha como "Eventos" (fora do CMV, sem re-sincronizar preço). Para
      // linhas de produto, a categoria efetiva continua vinda do cadastro do
      // produto quando a compra não traz a própria (regra do filtro/CMV).
      ...(line.cost_category ? { cost_category: line.cost_category } : {}),
    }
    if (line.is_avulso) {
      payload.description = line.description?.trim()
      payload.cost_category = line.cost_category || 'CMV'
      // avulso herda fornecedor comum do lote, se houver
      if (header.supplier_id) payload.supplier_id = header.supplier_id
      else payload.supplier_id = undefined
    }

    try {
      await createCompra(payload)
      saved++
    } catch (err) {
      console.error('Falha ao gravar compra do lote:', label, err)
      failures.push({
        key: line.key,
        label,
        reason: (err as Error)?.message || 'Erro desconhecido no backend',
        line,
      })
    }
  }

  return { saved, failures }
}
