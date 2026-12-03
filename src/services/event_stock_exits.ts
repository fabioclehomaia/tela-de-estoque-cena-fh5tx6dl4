import pb from '@/lib/pocketbase/client'
import { Product } from './products'

/**
 * Saída de estoque para evento (Opção A — retirada simples, sem reversão).
 * O custo é classificado na fonte "Eventos": não entra no CMV nem na média
 * ponderada; a quantidade é abatida do estoque atual nos relatórios.
 */
export interface EventStockExit {
  id: string
  collectionId: string
  collectionName: string
  event_name: string
  event_date: string // yyyy-MM-dd HH:mm:ss.SSSZ
  product: string
  quantity: number
  unit_price: number
  total_value: number
  created_by?: string
  created: string
  updated: string
  expand?: {
    product?: Product
    created_by?: { id: string; name: string; email?: string }
  }
}

export const getEventStockExits = () =>
  pb.collection('event_stock_exits').getFullList<EventStockExit>({
    sort: '-created',
    expand: 'product,created_by',
  })

export const createEventStockExit = (data: {
  event_name: string
  event_date: string
  product: string
  quantity: number
  unit_price: number
  total_value: number
  created_by?: string
}) => pb.collection('event_stock_exits').create<EventStockExit>(data)
