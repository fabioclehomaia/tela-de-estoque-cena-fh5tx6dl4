import pb from '@/lib/pocketbase/client'
import { Product } from './products'
import { Fornecedor } from './fornecedores'
import { resyncProductPricesFromDatabase } from './price-sync'

export type CostCategory =
  | 'CMV'
  | 'Manutenção predial'
  | 'Utensílios'
  | 'Alimentação de funcionários'
  | 'Limpeza'
  | 'Descartáveis'
  | 'Decoração'
  | 'Operacional'
  | 'Eventos'

export interface Compra {
  id: string
  product_id?: string
  supplier_id?: string
  quantity: number
  price: number
  nota_fiscal?: string
  payment_term?: string
  date: string
  description?: string
  cost_category?: CostCategory
  is_avulsa?: boolean
  created: string
  updated: string
  expand?: {
    product_id?: Product
    supplier_id?: Fornecedor
  }
}

export const getCompras = () =>
  pb.collection('compras').getFullList<Compra>({
    sort: '-date',
    expand: 'product_id,supplier_id',
  })

/**
 * Cria uma compra e re-sincroniza o preço do cadastro do produto vinculado
 * (regra "Última compra"), lendo as compras restantes DIRETO DO BANCO — dentro
 * do serviço, para que TODOS os fluxos de criação herdem a regra: compra
 * individual, compra em lote (batch-save) e espelho da nota por IA. Cobre
 * também compra com data retroativa, que pode não ser a mais recente na tela.
 * Compras da fonte "Eventos" nunca alteram o preço do cadastro. Falha de
 * re-sincronização só avisa: a criação da compra permanece bem-sucedida.
 */
export const createCompra = async (data: Partial<Compra>) => {
  const created = await pb.collection('compras').create<Compra>(data)

  const productId = created.product_id
  const costCat = created.cost_category || 'CMV'
  if (productId && costCat !== 'Eventos') {
    await resyncProductPricesFromDatabase([productId])
  }
  return created
}

/**
 * Edita uma compra e re-sincroniza o preço do cadastro dos produtos afetados
 * (regra "Última compra"), lendo as compras restantes direto do banco — dentro
 * do serviço, para que TODOS os fluxos herdem a regra. A compra que mudou de
 * produto sincroniza o novo E o antigo. Compras da fonte "Eventos" nunca
 * alteram o preço do cadastro: se a compra era e continua sendo "Eventos",
 * nada é re-sincronizado; se entrou ou saiu de "Eventos", o produto afetado
 * é re-sincronizado. Falha de re-sincronização só avisa: a edição da compra
 * permanece bem-sucedida.
 */
export const updateCompra = async (id: string, data: Partial<Compra>) => {
  // Snapshot ANTES da edição: identifica o produto antigo quando a compra muda de produto.
  const before = await pb
    .collection('compras')
    .getOne<Compra>(id)
    .catch(() => undefined)
  const beforeProductId = before?.product_id
  const beforeCostCat = before?.cost_category || 'CMV'

  const updated = await pb.collection('compras').update<Compra>(id, data)

  const newProductId = updated.product_id || beforeProductId
  const newCostCat = updated.cost_category || beforeCostCat

  // O preço do cadastro só reage a compras FORA da fonte "Eventos": se a compra
  // era "Eventos" e continua sendo, nada muda. Se entrou/saiu de "Eventos", ou
  // mudou de preço/data/produto, os produtos afetados são re-sincronizados.
  const wasEventos = beforeCostCat === 'Eventos'
  const isEventos = newCostCat === 'Eventos'
  if (wasEventos && isEventos) return updated

  const affected = [newProductId, wasEventos || isEventos ? beforeProductId : undefined].filter(
    (id): id is string => Boolean(id),
  )

  // Quando a compra saiu de "Eventos", o produto antigo (sem a compra elegível
  // antes) também precisa ser re-sincronizado.
  if (wasEventos && !isEventos && beforeProductId) affected.push(beforeProductId)

  await resyncProductPricesFromDatabase(affected)
  return updated
}

/**
 * Exclui uma compra e re-sincroniza o preço do cadastro do produto da compra
 * excluída (regra "Última compra"), lendo as compras restantes direto do banco
 * — dentro do serviço, para que TODOS os fluxos herdem a regra. Compras da
 * fonte "Eventos" nunca alteram o preço do cadastro. Falha de re-sincronização
 * só avisa: a exclusão da compra permanece bem-sucedida.
 */
export const deleteCompra = async (id: string) => {
  // Snapshot ANTES da exclusão: a compra some do banco, então o produto afetado
  // só é conhecível aqui.
  const before = await pb
    .collection('compras')
    .getOne<Compra>(id)
    .catch(() => undefined)
  const productId = before?.product_id
  const costCat = before?.cost_category || 'CMV'

  await pb.collection('compras').delete(id)

  if (!productId || costCat === 'Eventos') return
  await resyncProductPricesFromDatabase([productId])
}
