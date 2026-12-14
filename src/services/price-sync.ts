import pb from '@/lib/pocketbase/client'
import { toast } from 'sonner'

/**
 * Regra "Última compra" — o preço do cadastro do produto (products.price) é o
 * preço unitário da ÚLTIMA compra vinculada a ele. Na CRIAÇÃO, cada fluxo
 * (individual, lote, espelho da nota IA) já grava o preço; este módulo
 * re-sincroniza o preço na EDIÇÃO e na EXCLUSÃO de uma compra.
 *
 * A re-sincronização roda DENTRO dos serviços updateCompra/deleteCompra
 * (src/services/compras.ts), lendo as compras restantes DIRETO DO BANCO —
 * fonte única de verdade. Assim ela vale para TODOS os fluxos de lançamento
 * (compra individual, compra em lote, espelho da nota IA, compra avulsa) e
 * para qualquer fluxo futuro, mesmo com a listagem da tela desatualizada.
 *
 * Regras:
 * - Só compras COM produto vinculado entram na conta (avulsas não têm produto).
 * - Compras da fonte de custo "Eventos" não alteram o preço do cadastro
 *   (mesma regra da criação): ficam fora do cálculo da "última compra".
 * - "Última" = maior `date` (data da compra); empate resolvido pelo `created`
 *   mais recente — mesmo critério do backfill 0039.
 * - Se não restar nenhuma compra vinculada com preço, o preço ATUAL do
 *   cadastro é mantido — nunca zerado.
 * - Falha de re-sincronização avisa via toast e NUNCA derruba a operação da
 *   compra (que já foi gravada com sucesso).
 */

const EVENTOS_CATEGORY = 'Eventos'

/** Campos de compra usados no cálculo (registro cru do PocketBase). */
interface CompraLike {
  id: string
  product_id?: string
  price?: number
  date?: string
  created?: string
  cost_category?: string
}

/**
 * Preço unitário da última compra ELEGÍVEL de uma lista já atualizada
 * (compras restantes do produto), ou null se não houver nenhuma.
 */
export function getLastEligiblePurchasePrice(compras: CompraLike[]): number | null {
  const eligible = compras
    .filter((c) => (c.cost_category || 'CMV') !== EVENTOS_CATEGORY && (c.price || 0) > 0)
    .sort((a, b) => {
      const da = (a.date || '').split(' ')[0]
      const db = (b.date || '').split(' ')[0]
      if (da !== db) return da < db ? 1 : -1 // date desc
      return (b.created || '') < (a.created || '') ? -1 : 1 // created desc
    })

  const last = eligible[0]
  return last ? Math.round((last.price || 0) * 100) / 100 : null
}

/**
 * Re-sincroniza products.price de cada produto informado com o preço da
 * última compra ELEGÍVEL restante, lendo as compras DIRETO DO BANCO.
 * Nunca lança erro: falha por produto vira aviso (toast) e a operação da
 * compra — já gravada — permanece bem-sucedida.
 */
export async function resyncProductPricesFromDatabase(
  productIds: Array<string | undefined | null>,
): Promise<void> {
  const uniqueIds = Array.from(new Set(productIds.filter((id): id is string => Boolean(id))))

  for (const productId of uniqueIds) {
    try {
      const compras = await pb
        .collection('compras')
        .getFullList<CompraLike>({ filter: `product_id = "${productId}"` })

      const lastPrice = getLastEligiblePurchasePrice(compras)
      if (lastPrice === null) continue // sem compra restante: mantém o preço atual (não zera)

      await pb.collection('products').update(productId, { price: lastPrice })
    } catch (err) {
      console.error('Falha ao re-sincronizar preço do cadastro do produto:', productId, err)
      toast.warning(
        'A compra foi gravada, mas o preço do cadastro do produto não foi re-sincronizado.',
      )
    }
  }
}
