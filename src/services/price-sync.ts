import pb from '@/lib/pocketbase/client'
import { Compra } from './compras'

/**
 * Regra "Última compra" — o preço do cadastro do produto (products.price) é o
 * preço unitário da ÚLTIMA compra vinculada a ele. Aplicado na criação desde a
 * v0.0.128; este módulo re-sincroniza o preço na EDIÇÃO e na EXCLUSÃO de uma
 * compra vinculada, quando a "última compra" muda.
 *
 * Regras:
 * - Só compras COM produto vinculado entram na conta (avulsas não têm produto).
 * - Compras da fonte de custo "Eventos" não alteram o preço do cadastro
 *   (mesma regra da criação).
 * - "Última" = maior `date` (data da compra); empate resolvido pelo `created`
 *   mais recente — mesmo critério do backfill 0039.
 * - Se não restar nenhuma compra vinculada com preço (ex.: a última foi
 *   excluída), o preço ATUAL do cadastro é mantido — nunca zerado.
 */

const EVENTOS_CATEGORY = 'Eventos'

/**
 * Re-sincroniza `products.price` com o preço unitário da última compra
 * vinculada restante do produto (após uma edição ou exclusão de compra).
 *
 * @param productId id do produto dono da compra editada/excluída
 * @param compras lista já ATUALIZADA de compras (edição aplicada ou compra
 *   excluída removida) — pode ser o estado em memória da tela
 */
export async function resyncProductPriceAfterPurchaseChange(
  productId: string | undefined | null,
  compras: Compra[],
): Promise<void> {
  if (!productId) return

  // Compras restantes elegíveis do produto: com produto, fora de "Eventos" e
  // com preço praticado (> 0), ordenadas da mais recente para a mais antiga.
  const eligible = compras
    .filter(
      (c) =>
        c.product_id === productId &&
        (c.cost_category || 'CMV') !== EVENTOS_CATEGORY &&
        (c.price || 0) > 0,
    )
    .sort((a, b) => {
      const da = (a.date || '').split(' ')[0]
      const db = (b.date || '').split(' ')[0]
      if (da !== db) return da < db ? 1 : -1 // date desc
      return (b.created || '') < (a.created || '') ? -1 : 1 // created desc
    })

  const last = eligible[0]
  if (!last) return // sem compra restante: mantém o preço atual do cadastro

  const lastPurchasePrice = Math.round(last.price * 100) / 100
  await pb.collection('products').update(productId, { price: lastPurchasePrice })
}
