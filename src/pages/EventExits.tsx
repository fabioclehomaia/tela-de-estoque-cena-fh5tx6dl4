import { useEffect, useMemo, useState } from 'react'
import { CalendarPlus, Loader2, PackageMinus, Users } from 'lucide-react'
import { toast } from 'sonner'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ProductSearchCombobox } from '@/components/compras/ProductSearchCombobox'
import { getProducts, Product } from '@/services/products'
import {
  createEventStockExit,
  EventStockExit,
  getEventStockExits,
} from '@/services/event_stock_exits'
import { getInventoryLevels } from '@/services/inventory_levels'
import { useAuth } from '@/hooks/use-auth'
import { useRealtime } from '@/hooks/use-realtime'
import { cn } from '@/lib/utils'

const formatCurrency = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

const formatQty = (v: number) =>
  new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(v)

const normalizeYmd = (raw?: string | null) => (raw ? String(raw).slice(0, 10) : '')

const formatDatePt = (raw?: string | null) => {
  const ymd = normalizeYmd(raw)
  if (!ymd) return '—'
  try {
    return format(new Date(ymd + 'T00:00:00'), 'dd/MM/yyyy', { locale: ptBR })
  } catch {
    return ymd
  }
}

const formatDateTimePt = (raw?: string | null) => {
  if (!raw) return '—'
  const d = new Date(String(raw).replace(' ', 'T'))
  if (isNaN(d.getTime())) return '—'
  return format(d, 'dd/MM/yyyy HH:mm')
}

export default function EventExits() {
  const { user } = useAuth()

  // Formulário
  const [eventName, setEventName] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [productId, setProductId] = useState('')
  const [quantity, setQuantity] = useState('')
  const [saving, setSaving] = useState(false)

  // Dados
  const [products, setProducts] = useState<Product[]>([])
  const [exits, setExits] = useState<EventStockExit[]>([])
  const [levels, setLevels] = useState<
    { id: string; product_id: string; quantity: number; subarea_id?: string }[]
  >([])
  const [loading, setLoading] = useState(true)
  const [savingStage, setSavingStage] = useState<'idle' | 'submitting' | 'saved'>('idle')

  // Filtros da listagem
  const [filterStart, setFilterStart] = useState('')
  const [filterEnd, setFilterEnd] = useState('')
  const [filterEvent, setFilterEvent] = useState('')

  const productsMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])

  const loadData = async () => {
    try {
      const [prods, exitsRows, lvls] = await Promise.all([
        getProducts(),
        getEventStockExits(),
        getInventoryLevels(),
      ])
      setProducts(prods)
      setExits(exitsRows)
      setLevels(lvls)
    } catch {
      toast.error('Erro ao carregar dados. Tente novamente.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Realtime: novas saídas lançadas por outros usuários entram na listagem.
  useRealtime<EventStockExit>('event_stock_exits', (e) => {
    if (e.action === 'delete') {
      setExits((prev) => prev.filter((x) => x.id !== e.record.id))
    } else {
      setExits((prev) => {
        const map = new Map(prev.map((x) => [x.id, x]))
        map.set(e.record.id, { ...map.get(e.record.id), ...e.record } as EventStockExit)
        return Array.from(map.values()).sort(
          (a, b) => new Date(b.created).getTime() - new Date(a.created).getTime(),
        )
      })
    }
  })

  // Estoque atual do produto selecionado (níveis + delta do ajuste mais
  // recente − saídas para evento já lançadas, igual ao Estoque Atual).
  const selectedStock = useMemo(() => {
    if (!productId) return null
    const levelQty = levels
      .filter((l) => l.product_id === productId)
      .reduce((sum, l) => sum + (l.quantity || 0), 0)
    const exitsQty = exits
      .filter((x) => x.product === productId)
      .reduce((sum, x) => sum + (x.quantity || 0), 0)
    return levelQty - exitsQty
  }, [productId, levels, exits])

  const selectedProduct = productId ? productsMap.get(productId) : undefined
  const unitPrice = selectedProduct?.price || 0
  const qtyNumber = Number(quantity.replace(',', '.')) || 0
  const exitCost = qtyNumber * unitPrice

  const canSave =
    eventName.trim() !== '' && eventDate !== '' && productId !== '' && qtyNumber > 0 && !saving

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSave) return

    setSaving(true)
    setSavingStage('submitting')
    try {
      const record = await createEventStockExit({
        event_name: eventName.trim(),
        event_date: `${eventDate} 00:00:00.000Z`,
        product: productId,
        quantity: qtyNumber,
        unit_price: unitPrice,
        total_value: Math.round(exitCost * 100) / 100,
        created_by: user?.id,
      })
      setExits((prev) => [record, ...prev])
      setSavingStage('saved')
      toast.success(`Saída para "${eventName.trim()}" registrada.`)
      setProductId('')
      setQuantity('')
      // evento fica preenchido para lançamentos seguidos do mesmo evento
    } catch (err) {
      console.error('Falha ao registrar saída para evento:', err)
      toast.error('Não foi possível registrar a saída. Tente novamente.')
      setSavingStage('idle')
    } finally {
      setSaving(false)
    }
  }

  const filteredExits = useMemo(() => {
    return exits.filter((x) => {
      const ymd = normalizeYmd(x.event_date)
      if (filterStart && ymd && ymd < filterStart) return false
      if (filterEnd && ymd && ymd > filterEnd) return false
      if (filterEvent.trim()) {
        const term = filterEvent.trim().toLowerCase()
        if (!x.event_name.toLowerCase().includes(term)) return false
      }
      return true
    })
  }, [exits, filterStart, filterEnd, filterEvent])

  const totalFiltered = filteredExits.reduce((s, x) => s + (x.total_value || 0), 0)

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-700" />
      </div>
    )
  }

  return (
    <div className="w-full max-w-6xl mx-auto px-4 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold font-serif text-zinc-900 flex items-center gap-2">
          <PackageMinus className="w-6 h-6 text-emerald-800" />
          Saída para Evento
        </h1>
        <p className="text-sm text-zinc-500 mt-1">
          Retirada de produtos do estoque regular para eventos. O custo é classificado na fonte
          <span className="font-medium text-zinc-700"> Eventos</span> — não entra no CMV nem no
          preço da última compra do cadastro.
        </p>
      </div>

      {/* Formulário de lançamento */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base flex items-center gap-2">
            <CalendarPlus className="w-4 h-4 text-emerald-700" />
            Nova Saída
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label htmlFor="event-name">Nome do Evento</Label>
              <Input
                id="event-name"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
                placeholder="Ex.: Casamento Silva"
                autoComplete="off"
                maxLength={200}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="event-date">Data do Evento</Label>
              <Input
                id="event-date"
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label>Produto</Label>
              <ProductSearchCombobox
                products={products}
                value={productId}
                onChange={setProductId}
                placeholder="Buscar produto do estoque..."
              />
              {selectedProduct && (
                <p className="text-xs text-zinc-500">
                  Preço unitário atual: {formatCurrency(unitPrice)}
                  {selectedStock !== null && (
                    <>
                      {' '}
                      · Estoque atual:{' '}
                      <span className="font-medium text-zinc-700">{formatQty(selectedStock)}</span>
                    </>
                  )}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exit-quantity">Quantidade Retirada</Label>
              <Input
                id="exit-quantity"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Custo da Saída</Label>
              <div className="flex items-center h-10 px-3 rounded-md border border-zinc-200 bg-zinc-50 text-sm font-medium text-zinc-700">
                {formatCurrency(exitCost)}
              </div>
            </div>
            <div className="md:col-span-2 flex justify-end">
              <Button type="submit" disabled={!canSave} className="min-w-40">
                {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                {savingStage === 'submitting'
                  ? 'Registrando...'
                  : savingStage === 'saved'
                    ? 'Registrada ✓'
                    : 'Registrar Saída'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Filtros + totalizador */}
      <Card>
        <CardContent className="p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="filter-start">De</Label>
              <Input
                id="filter-start"
                type="date"
                value={filterStart}
                onChange={(e) => setFilterStart(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="filter-end">Até</Label>
              <Input
                id="filter-end"
                type="date"
                value={filterEnd}
                onChange={(e) => setFilterEnd(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="filter-event">Evento</Label>
              <Input
                id="filter-event"
                value={filterEvent}
                onChange={(e) => setFilterEvent(e.target.value)}
                placeholder="Buscar por nome do evento"
                autoComplete="off"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100">
            <span className="text-sm text-zinc-600">
              {filteredExits.length}{' '}
              {filteredExits.length === 1 ? 'saída encontrada' : 'saídas encontradas'}
            </span>
            <Badge
              variant="secondary"
              className="bg-emerald-50 text-emerald-900 border-emerald-200"
            >
              Total: {formatCurrency(totalFiltered)}
            </Badge>
          </div>
        </CardContent>
      </Card>

      {/* Listagem: tabela desktop / cards mobile */}
      <Card>
        <CardContent className="p-0">
          {/* Desktop */}
          <div className="hidden md:block overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Evento</TableHead>
                  <TableHead>Data do Evento</TableHead>
                  <TableHead>Produto</TableHead>
                  <TableHead className="text-right">Quantidade</TableHead>
                  <TableHead className="text-right">Custo</TableHead>
                  <TableHead>Lançado por</TableHead>
                  <TableHead>Registro</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredExits.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-sm text-zinc-500 py-8">
                      Nenhuma saída para evento registrada no período.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredExits.map((x) => {
                    const product = x.expand?.product || productsMap.get(x.product)
                    return (
                      <TableRow key={x.id}>
                        <TableCell className="font-medium text-zinc-900">{x.event_name}</TableCell>
                        <TableCell>{formatDatePt(x.event_date)}</TableCell>
                        <TableCell>
                          <span
                            className={cn(
                              product?.active === false && 'line-through text-zinc-500',
                            )}
                          >
                            {product?.name || 'Produto'}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          {formatQty(x.quantity)} {product?.unit || ''}
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {formatCurrency(x.total_value || 0)}
                        </TableCell>
                        <TableCell>{x.expand?.created_by?.name || '—'}</TableCell>
                        <TableCell className="text-xs text-zinc-500">
                          {formatDateTimePt(x.created)}
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {/* Mobile */}
          <div className="md:hidden divide-y divide-zinc-100">
            {filteredExits.length === 0 ? (
              <p className="text-center text-sm text-zinc-500 py-8">
                Nenhuma saída para evento registrada no período.
              </p>
            ) : (
              filteredExits.map((x) => {
                const product = x.expand?.product || productsMap.get(x.product)
                return (
                  <div key={x.id} className="p-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sm text-zinc-900">{x.event_name}</span>
                      <Badge
                        variant="secondary"
                        className="bg-emerald-50 text-emerald-900 border-emerald-200"
                      >
                        {formatCurrency(x.total_value || 0)}
                      </Badge>
                    </div>
                    <p className="text-xs text-zinc-500">
                      {formatDatePt(x.event_date)} ·{' '}
                      <span className={cn(product?.active === false && 'line-through')}>
                        {product?.name || 'Produto'}
                      </span>
                    </p>
                    <p className="text-xs text-zinc-500">
                      Qtd: {formatQty(x.quantity)} {product?.unit || ''}
                    </p>
                    <p className="text-xs text-zinc-400 flex items-center gap-1">
                      <Users className="w-3 h-3" />
                      {x.expand?.created_by?.name || '—'} · {formatDateTimePt(x.created)}
                    </p>
                  </div>
                )
              })
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
