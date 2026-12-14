import { useState, useEffect, useMemo, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { format } from 'date-fns'
import {
  Plus,
  Edit,
  Trash2,
  ShoppingCart,
  Sparkles,
  ReceiptText,
  FilterX,
  Layers,
  Loader2,
} from 'lucide-react'
import { getCompras, createCompra, updateCompra, deleteCompra, Compra } from '@/services/compras'
import { getProducts, updateProduct, Product } from '@/services/products'
import { resyncProductPriceAfterPurchaseChange } from '@/services/price-sync'

import { getFornecedores, Fornecedor } from '@/services/fornecedores'
import { getProductPriceHistory, ProductPriceHistory } from '@/services/product_price_history'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { InactiveProductMark } from '@/components/shared/InactiveProductMark'
import { CompraAvulsaModal } from '@/components/compras/CompraAvulsaModal'
import { InvoiceMirrorModal } from '@/components/compras/InvoiceMirrorModal'
import { EventosSummaryCard } from '@/components/compras/EventosSummaryCard'
import { BatchEntryModal, BatchSeed } from '@/components/compras/BatchEntryModal'
import { ProductSearchCombobox } from '@/components/compras/ProductSearchCombobox'
import { isProcessedCompra } from '@/lib/processed-products'
import { PurchasesFilterBar } from '@/components/compras/PurchasesFilterBar'
import { PriceVariationAlert } from '@/components/compras/PriceVariationAlert'
import { checkPriceVariation } from '@/lib/price-variation'
import {
  PurchasesFilterState,
  initialPurchasesFilters,
  filterCompras,
  countActiveFilters,
} from '@/lib/purchases-filter'
import { downloadPurchasesCsv } from '@/lib/purchases-export'
import {
  EVENTOS_CATEGORY,
  EventPurchasesSummary,
  buildEventosCsvSections,
  buildEventosSummary,
} from '@/lib/eventos-purchases'
import { useRealtime } from '@/hooks/use-realtime'
import { extractFieldErrors, getErrorMessage } from '@/lib/pocketbase/errors'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const schema = z.object({
  product_id: z.string().min(1, 'Selecione um produto'),
  supplier_id: z.string().min(1, 'Selecione um fornecedor'),
  quantity: z.number().min(0.0001, 'Inválido'),
  price: z.number().min(0, 'Inválido'),
  nota_fiscal: z.string().optional(),
  payment_term: z.string().optional(),
  date: z.string().min(1, 'Data é obrigatória'),
})

const formatCurrency = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

const defaultValues = {
  product_id: '',
  supplier_id: '',
  quantity: 0,
  price: 0,
  nota_fiscal: '',
  payment_term: '',
  date: format(new Date(), 'yyyy-MM-dd'),
}

// Proteção anti-duplicidade: compra idêntica (mesmo produto, qtd, preço, NF e data)
// gravada nos últimos segundos faz o app avisar em vez de duplicar.
const RECENT_DUPLICATE_WINDOW_MS = 60_000

const findRecentDuplicate = (
  compras: Compra[],
  data: { product_id: string; quantity: number; price: number; nota_fiscal?: string; date: string },
) => {
  const cutoff = Date.now() - RECENT_DUPLICATE_WINDOW_MS
  return compras.find((c) => {
    const createdMs = c.created ? new Date(c.created).getTime() : NaN
    if (!Number.isFinite(createdMs) || createdMs < cutoff) return false
    const sameProduct = (c.product_id || '') === data.product_id
    const sameQuantity = Math.abs((c.quantity || 0) - (data.quantity || 0)) < 0.0001
    const samePrice = Math.abs((c.price || 0) - (data.price || 0)) < 0.0001
    const sameNota = (c.nota_fiscal || '') === (data.nota_fiscal || '')
    const sameDate = (c.date || '').split(' ')[0] === (data.date || '')
    return sameProduct && sameQuantity && samePrice && sameNota && sameDate
  })
}

export default function Purchases() {
  const [compras, setCompras] = useState<Compra[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [suppliers, setSuppliers] = useState<Fornecedor[]>([])
  const [priceHistory, setPriceHistory] = useState<ProductPriceHistory[]>([])
  const [isOpen, setIsOpen] = useState(false)
  const [isAvulsaOpen, setIsAvulsaOpen] = useState(false)
  const [isAiMirrorOpen, setIsAiMirrorOpen] = useState(false)
  const [isBatchOpen, setIsBatchOpen] = useState(false)
  const [batchSeed, setBatchSeed] = useState<BatchSeed | null>(null)
  const [editingAvulsaCompra, setEditingAvulsaCompra] = useState<Compra | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [filters, setFilters] = useState<PurchasesFilterState>(initialPurchasesFilters)
  const [isExporting, setIsExporting] = useState(false)
  const [isSavingCompra, setIsSavingCompra] = useState(false)
  const isSavingCompraRef = useRef(false)
  // Compra recém-gravada, para destacá-la na listagem após o sucesso
  const [recentCompraId, setRecentCompraId] = useState<string | null>(null)

  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues,
  })

  const selectedProductId = form.watch('product_id')
  const enteredPrice = form.watch('price')
  const selectedProduct = products.find((p) => p.id === selectedProductId)

  const priceVariationCheck = useMemo(() => {
    return checkPriceVariation(enteredPrice, selectedProduct, priceHistory)
  }, [enteredPrice, selectedProduct, priceHistory])

  const loadData = async () => {
    const [c, p, s, ph] = await Promise.all([
      getCompras(),
      getProducts(),
      getFornecedores(),
      getProductPriceHistory().catch((err) => {
        console.warn('Não foi possível carregar histórico de preços:', err)
        return []
      }),
    ])
    setCompras(c)
    setProducts(p)
    setSuppliers(s)
    setPriceHistory(ph)
  }
  useEffect(() => {
    loadData()
  }, [])
  useRealtime('compras', loadData)
  useRealtime('fornecedores', loadData)
  useRealtime('products', loadData)
  useRealtime('product_price_history', loadData)

  const productsMap = useMemo(() => {
    const map = new Map<string, Product>()
    products.forEach((p) => map.set(p.id, p))
    return map
  }, [products])

  const suppliersMap = useMemo(() => {
    const map = new Map<string, Fornecedor>()
    suppliers.forEach((s) => map.set(s.id, s))
    return map
  }, [suppliers])

  const filteredCompras = useMemo(() => {
    return filterCompras(compras, filters, productsMap, suppliersMap)
  }, [compras, filters, productsMap, suppliersMap])

  // Total financeiro exibido: compras de produtos PROCESSADOS (produzidos na
  // cozinha) não são contabilizadas — a listagem histórica continua visível.
  const totalAmountFiltered = useMemo(() => {
    return filteredCompras.reduce((sum, c) => {
      if (isProcessedCompra(c, productsMap)) return sum
      return sum + (c.quantity || 1) * (c.price || 0)
    }, 0)
  }, [filteredCompras, productsMap])

  const activeFiltersCount = countActiveFilters(filters)

  // Resumo de Eventos (itens 1 e 2 do checklist): visível quando o filtro de
  // categoria está em 'Eventos' — total gasto no período + quantidade por produto.
  const isEventosFilter = filters.costCategory === EVENTOS_CATEGORY
  const eventosSummary = useMemo(
    () => (isEventosFilter ? buildEventosSummary(filteredCompras, productsMap) : null),
    [isEventosFilter, filteredCompras, productsMap],
  )

  const handleExportCsv = () => {
    if (filteredCompras.length === 0 && !eventosSummary) {
      toast.warning('Nenhuma compra para exportar com os filtros atuais.')
      return
    }

    try {
      setIsExporting(true)
      downloadPurchasesCsv(
        filteredCompras,
        filters,
        productsMap,
        suppliersMap,
        buildEventosCsvSections(filteredCompras, productsMap),
      )
      toast.success(
        `Relatório exportado com sucesso! (${filteredCompras.length} ${filteredCompras.length === 1 ? 'registro' : 'registros'})`,
      )
    } catch (err) {
      console.error('Falha ao exportar relatório de compras:', err)
      toast.error('Erro ao gerar relatório CSV.')
    } finally {
      setIsExporting(false)
    }
  }

  const onSubmit = async (data: z.infer<typeof schema>) => {
    // Evita reenvio por duplo clique enquanto a gravação anterior está em andamento
    if (isSavingCompraRef.current) return
    isSavingCompraRef.current = true
    setIsSavingCompra(true)
    try {
      const payload = {
        ...data,
        nota_fiscal: data.nota_fiscal || undefined,
        payment_term: data.payment_term || undefined,
      }
      if (editingId) {
        await updateCompra(editingId, payload)
        setIsOpen(false)
        // Re-sincroniza o preço do cadastro com o da última compra restante
        // (regra "Última compra"): a edição pode ter corrigido preço, data ou
        // quantidade da compra que era (ou passou a ser) a última.
        // Compras da fonte "Eventos" continuam sem alterar o preço do cadastro.
        try {
          const edited = compras.find((c) => c.id === editingId)
          const newProductId = (payload.product_id as string) || edited?.product_id
          const oldProductId =
            edited?.product_id && edited.product_id !== newProductId ? edited.product_id : undefined
          // A compra editada pode ter mudado de produto: ambos precisam de
          // re-sincronização (o antigo perdeu a compra, o novo pode tê-la ganhado).
          // Este formulário não lança fonte "Eventos" (compra vinculada é CMV),
          // mas a categoria da compra original é respeitada por segurança.
          const editedCostCat = edited?.cost_category || 'CMV'
          const affectedProductIds = [newProductId, oldProductId].filter(
            (id): id is string => Boolean(id) && editedCostCat !== 'Eventos',
          )
          if (affectedProductIds.length > 0) {
            // Compra editada já aplicada na lista em memória
            const comprasAposEdicao = compras.map((c) =>
              c.id === editingId ? { ...c, ...payload } : c,
            )
            for (const pid of affectedProductIds) {
              await resyncProductPriceAfterPurchaseChange(pid, comprasAposEdicao)
            }
          }
        } catch (priceErr) {
          console.error('Falha ao re-sincronizar preço do produto após editar compra:', priceErr)
          toast.warning('Compra atualizada, mas o preço do produto não foi re-sincronizado.')
        }
        toast.success('Compra atualizada com sucesso!')
      } else {
        // Proteção anti-duplicidade: compra idêntica há menos de 1 minuto
        const recentDuplicate = findRecentDuplicate(compras, data)
        if (recentDuplicate) {
          toast.warning(
            'Uma compra idêntica deste produto já foi gravada há menos de 1 minuto. ' +
              'Confira a listagem antes de lançar novamente — nada foi gravado agora.',
            { duration: 9000 },
          )
          return
        }
        const created = await createCompra(payload)
        // Destaca a compra nova na listagem (o modal fecha logo abaixo)
        setRecentCompraId(created.id)

        // Atualizar o preço do cadastro com o preço unitário da ÚLTIMA compra
        // vinculada (apenas na criação de nova compra) — regra escolhida pelo
        // usuário ("Última compra"): sem média ponderada do histórico.
        // Compras da fonte "Eventos" não atualizam o preço do cadastro.
        let priceUpdateWarning = false
        const costCat = created.cost_category || 'CMV'
        try {
          const product = products.find((p) => p.id === data.product_id)
          if (product && costCat !== 'Eventos') {
            const lastPurchasePrice = Math.round(data.price * 100) / 100
            await updateProduct(product.id, { price: lastPurchasePrice })
          }
        } catch (priceErr) {
          console.error('Falha ao atualizar preço da última compra do produto:', priceErr)
          priceUpdateWarning = true
        }

        setIsOpen(false)
        toast.success(
          `Compra de ${formatCurrency(data.quantity * data.price)} gravada com sucesso!` +
            (priceUpdateWarning ? ' (preço do produto não foi atualizado)' : ''),
        )
        if (priceUpdateWarning) {
          toast.warning('Compra registrada, mas não foi possível atualizar o preço do produto.')
        }
      }
    } catch (e) {
      const errs = extractFieldErrors(e)
      Object.keys(errs).forEach((k) => form.setError(k as any, { message: errs[k] }))
      const serverMsg = getErrorMessage(e)
      const fallbackMsg =
        'Erro ao registrar a compra. Verifique os dados e tente novamente — os campos continuam preenchidos.'
      toast.error(serverMsg && !/unexpected/i.test(serverMsg) ? serverMsg : fallbackMsg)
    } finally {
      isSavingCompraRef.current = false
      // Em caso de SUCESSO o estado de envio permanece travado: o modal já foi
      // fechado e o formulário resetado, então um novo clique não reenvia os
      // mesmos dados. Ele só é liberado quando o modal é reaberto ou ao editar.
      if (isOpen) setIsSavingCompra(false)
    }
  }

  const handleOpenNovoCompra = () => {
    setEditingId(null)
    form.reset(defaultValues)
    setIsSavingCompra(false)
    isSavingCompraRef.current = false
  }

  const handleEdit = (c: Compra) => {
    if (c.is_avulsa || !c.product_id) {
      setEditingAvulsaCompra(c)
      setIsAvulsaOpen(true)
      return
    }

    setEditingId(c.id)
    form.reset({
      product_id: c.product_id,
      supplier_id: c.supplier_id || '',
      quantity: c.quantity || 0,
      price: c.price || 0,
      nota_fiscal: c.nota_fiscal || '',
      payment_term: c.payment_term || '',
      date: c.date ? c.date.split(' ')[0] : format(new Date(), 'yyyy-MM-dd'),
    })
    setIsOpen(true)
  }

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open)
    if (!open) {
      setEditingId(null)
      setRecentCompraId(null)
      form.reset(defaultValues)
      setIsSavingCompra(false)
      isSavingCompraRef.current = false
    }
  }

  const handleDelete = async (id: string) => {
    if (!window.confirm('Excluir esta compra?')) return
    const compraExcluida = compras.find((c) => c.id === id)
    try {
      await deleteCompra(id)
      // Re-sincroniza o preço do cadastro com o da última compra RESTANTE
      // (regra "Última compra"): a excluída pode ter sido a última. Se não
      // restar nenhuma, o preço atual do cadastro é mantido — nunca zerado.
      // Compras da fonte "Eventos" continuam sem alterar o preço do cadastro.
      if (compraExcluida?.product_id) {
        try {
          if ((compraExcluida.cost_category || 'CMV') !== 'Eventos') {
            const comprasAposExclusao = compras.filter((c) => c.id !== id)
            await resyncProductPriceAfterPurchaseChange(
              compraExcluida.product_id,
              comprasAposExclusao,
            )
          }
        } catch (priceErr) {
          console.error('Falha ao re-sincronizar preço do produto após excluir compra:', priceErr)
          toast.warning('Compra excluída, mas o preço do produto não foi re-sincronizado.')
        }
      }
      toast.success('Compra excluída')
    } catch {
      toast.error('Erro ao excluir.')
    }
  }

  return (
    <div className="p-4 md:p-8 max-w-5xl mx-auto w-full flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold font-serif text-emerald-900">Compras</h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Gerencie compras de produtos, compras avulsas e leitura de notas fiscais
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Botão Ler Nota com IA */}
          <Button
            variant="outline"
            className="border-emerald-200 text-emerald-800 hover:bg-emerald-50 hover:text-emerald-900 gap-1.5"
            onClick={() => setIsAiMirrorOpen(true)}
          >
            <Sparkles className="w-4 h-4 text-emerald-600" />
            Ler nota
          </Button>

          {/* Botão Lançamento em Lote */}
          <Button
            variant="outline"
            className="border-emerald-200 text-emerald-800 hover:bg-emerald-50 hover:text-emerald-900 gap-1.5"
            onClick={() => {
              setBatchSeed(null)
              setIsBatchOpen(true)
            }}
          >
            <Layers className="w-4 h-4 text-emerald-600" />
            Compra em Lote
          </Button>

          {/* Botão Compra Avulsa */}
          <Button
            variant="outline"
            className="border-zinc-300 text-zinc-700 hover:bg-zinc-50 gap-1.5"
            onClick={() => {
              setEditingAvulsaCompra(null)
              setIsAvulsaOpen(true)
            }}
          >
            <ReceiptText className="w-4 h-4 text-zinc-600" />
            Compra Avulsa
          </Button>

          {/* Botão Nova Compra de Produto */}
          <Dialog open={isOpen} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
              <Button
                className="bg-emerald-600 hover:bg-emerald-700"
                onClick={() => {
                  handleOpenNovoCompra()
                }}
              >
                <Plus className="w-4 h-4 mr-1.5" /> Nova Compra
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[500px]">
              <DialogHeader>
                <DialogTitle>{editingId ? 'Editar Compra' : 'Nova Compra'}</DialogTitle>
              </DialogHeader>
              <Form {...form}>
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                  <FormField
                    control={form.control}
                    name="product_id"
                    render={({ field }) => (
                      <FormItem className="flex flex-col">
                        <FormLabel>Produto</FormLabel>
                        <FormControl>
                          <ProductSearchCombobox
                            products={products}
                            value={field.value}
                            onChange={(id) => {
                              field.onChange(id)
                              // Se o produto selecionado tiver preço sugerido ou unidade, a UI já reflete via selectedProduct
                            }}
                            placeholder="Buscar produto por nome..."
                            onlyActive={true}
                            selectedProduct={selectedProduct}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="supplier_id"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Fornecedor</FormLabel>
                        <Select onValueChange={field.onChange} value={field.value}>
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Selecione" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {suppliers.map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={form.control}
                      name="quantity"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Quantidade</FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              step="any"
                              {...field}
                              value={field.value ?? ''}
                              onChange={(e) =>
                                field.onChange(e.target.value === '' ? 0 : Number(e.target.value))
                              }
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="price"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel className="flex items-center gap-2">
                            <span>Preço Unitário (R$)</span>
                            {selectedProduct?.unit && (
                              <Badge
                                variant="secondary"
                                className="text-[10px] font-normal px-1.5 py-0"
                              >
                                por {selectedProduct.unit}
                              </Badge>
                            )}
                          </FormLabel>
                          <FormControl>
                            <Input
                              type="number"
                              step="any"
                              {...field}
                              value={field.value ?? ''}
                              onChange={(e) =>
                                field.onChange(e.target.value === '' ? 0 : Number(e.target.value))
                              }
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>

                  {/* Alerta de variação de preço > 15% */}
                  {priceVariationCheck.hasVariation && (
                    <PriceVariationAlert check={priceVariationCheck} unit={selectedProduct?.unit} />
                  )}

                  <div className="grid grid-cols-2 gap-4">
                    <FormField
                      control={form.control}
                      name="nota_fiscal"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Nota Fiscal</FormLabel>
                          <FormControl>
                            <Input {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="payment_term"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Condição de Pagamento</FormLabel>
                          <FormControl>
                            <Input placeholder="Ex: 30 dias" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                  <FormField
                    control={form.control}
                    name="date"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Data</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <Button
                    type="submit"
                    className="w-full bg-emerald-600 hover:bg-emerald-700"
                    disabled={isSavingCompra}
                  >
                    {isSavingCompra ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Salvando...
                      </>
                    ) : editingId ? (
                      'Salvar alterações'
                    ) : (
                      'Salvar'
                    )}
                  </Button>
                </form>
              </Form>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      {/* Resumo de Eventos: total gasto + quantidade por produto no período */}
      {eventosSummary && <EventosSummaryCard summary={eventosSummary} />}

      {/* Barra de Filtros e Exportação */}
      {compras.length > 0 && (
        <PurchasesFilterBar
          filters={filters}
          onChange={setFilters}
          suppliers={suppliers}
          totalFiltered={filteredCompras.length}
          totalOriginal={compras.length}
          totalAmountFiltered={totalAmountFiltered}
          onExportCsv={handleExportCsv}
          isExporting={isExporting}
        />
      )}

      <div className="grid gap-3">
        {filteredCompras.map((c) => {
          const isAvulsa = Boolean(c.is_avulsa || !c.product_id)
          const valorTotal = (c.quantity || 1) * (c.price || 0)
          const product = c.product_id
            ? productsMap.get(c.product_id) || c.expand?.product_id
            : undefined
          const supplier = c.supplier_id
            ? suppliersMap.get(c.supplier_id) || c.expand?.supplier_id
            : undefined

          return (
            <div
              key={c.id}
              className={`flex flex-col sm:flex-row sm:items-center justify-between p-4 border rounded-lg shadow-sm gap-3 transition-colors ${
                c.id === recentCompraId
                  ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-300'
                  : isAvulsa
                    ? 'bg-amber-50/40 border-amber-200'
                    : 'bg-white border-zinc-200'
              }`}
            >
              <div className="flex flex-col gap-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {c.id === recentCompraId && (
                    <Badge className="bg-emerald-600 text-white text-[10px] py-0">
                      Gravada agora
                    </Badge>
                  )}
                  {isAvulsa ? (
                    <>
                      <Badge
                        variant="outline"
                        className="bg-amber-100 text-amber-900 border-amber-300 font-semibold text-xs"
                      >
                        Avulsa
                      </Badge>
                      <span className="font-semibold text-zinc-900">
                        {c.description || 'Compra avulsa'}
                      </span>
                      {c.cost_category && (
                        <Badge
                          variant="secondary"
                          className="text-[11px] bg-zinc-100 text-zinc-700"
                        >
                          {c.cost_category}
                        </Badge>
                      )}
                    </>
                  ) : (
                    <>
                      <InactiveProductMark
                        active={product?.active}
                        nameClassName="font-semibold text-zinc-900"
                      >
                        {product?.name || c.expand?.product_id?.name || 'Produto'}
                      </InactiveProductMark>
                      <span className="text-xs text-zinc-500 whitespace-nowrap">
                        {c.quantity} {product?.unit || c.expand?.product_id?.unit || 'un'} ×{' '}
                        {formatCurrency(c.price)}
                      </span>
                      {product?.cost_category && (
                        <Badge
                          variant="outline"
                          className="text-[10px] text-zinc-500 border-zinc-200 font-normal"
                        >
                          {product.cost_category}
                        </Badge>
                      )}
                    </>
                  )}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-500">
                  {supplier?.name ? (
                    <span className="font-medium text-zinc-600">{supplier.name}</span>
                  ) : isAvulsa ? (
                    <span className="italic text-zinc-400">Sem fornecedor</span>
                  ) : null}
                  <span>
                    {c.date
                      ? format(new Date(c.date.split(' ')[0] + 'T00:00:00'), 'dd/MM/yyyy')
                      : ''}
                  </span>
                  {c.nota_fiscal && (
                    <span className="bg-zinc-100 text-zinc-700 px-1.5 py-0.2 rounded font-mono text-[11px]">
                      NF: {c.nota_fiscal}
                    </span>
                  )}
                  {c.payment_term && <span>Pag: {c.payment_term}</span>}
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                <span className="font-bold text-emerald-700 font-mono text-base">
                  {formatCurrency(valorTotal)}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => handleEdit(c)}
                  title="Editar compra"
                >
                  <Edit className="w-4 h-4 text-zinc-500" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => handleDelete(c.id)}
                  title="Excluir compra"
                >
                  <Trash2 className="w-4 h-4 text-red-500" />
                </Button>
              </div>
            </div>
          )
        })}

        {/* Estado vazio quando não há NENHUMA compra cadastrada */}
        {compras.length === 0 && (
          <div className="text-center py-16 flex flex-col items-center text-zinc-500 bg-white rounded-xl border border-dashed border-zinc-200 p-6">
            <ShoppingCart className="w-12 h-12 mb-3 text-zinc-300" />
            <p className="font-medium text-zinc-700 mb-1">Nenhuma compra registrada</p>
            <p className="text-sm text-zinc-400 max-w-sm mb-4">
              Registre compras com produtos vinculados, registre compras avulsas ou use "Ler nota"
              para importar notas fiscais com IA.
            </p>
            <div className="flex flex-wrap gap-2 justify-center">
              <Button
                size="sm"
                variant="outline"
                className="border-emerald-200 text-emerald-800 hover:bg-emerald-50"
                onClick={() => setIsAiMirrorOpen(true)}
              >
                <Sparkles className="w-3.5 h-3.5 mr-1 text-emerald-600" />
                Ler nota com IA
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingAvulsaCompra(null)
                  setIsAvulsaOpen(true)
                }}
              >
                <ReceiptText className="w-3.5 h-3.5 mr-1" />
                Compra avulsa
              </Button>
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700"
                onClick={() => {
                  handleOpenNovoCompra()
                  setIsOpen(true)
                }}
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                Nova compra de produto
              </Button>
            </div>
          </div>
        )}

        {/* Estado vazio quando compras existem mas os filtros não retornam nada */}
        {compras.length > 0 && filteredCompras.length === 0 && (
          <div className="text-center py-12 flex flex-col items-center text-zinc-500 bg-white rounded-xl border border-dashed border-zinc-200 p-6">
            <FilterX className="w-10 h-10 mb-2.5 text-zinc-300" />
            <p className="font-semibold text-zinc-700 mb-1">
              Nenhuma compra encontrada com os filtros atuais
            </p>
            <p className="text-xs text-zinc-400 max-w-md mb-4">
              Tente ampliar as datas, remover filtros de valor, fornecedor ou nota fiscal para ver
              mais resultados.
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setFilters(initialPurchasesFilters)}
              className="text-xs gap-1.5"
            >
              Limpar todos os filtros ({activeFiltersCount})
            </Button>
          </div>
        )}
      </div>

      {/* Modal Compra Avulsa */}
      <CompraAvulsaModal
        open={isAvulsaOpen}
        onOpenChange={(open) => {
          setIsAvulsaOpen(open)
          if (!open) setEditingAvulsaCompra(null)
        }}
        editingCompra={editingAvulsaCompra}
        onSuccess={loadData}
      />

      {/* Modal Leitura de Nota com IA + Espelho Editável */}
      <InvoiceMirrorModal
        open={isAiMirrorOpen}
        onOpenChange={setIsAiMirrorOpen}
        products={products}
        suppliers={suppliers}
        priceHistory={priceHistory}
        onSuccess={loadData}
        onSendToBatch={(seed) => {
          setIsAiMirrorOpen(false)
          setBatchSeed(seed)
          setIsBatchOpen(true)
        }}
      />

      {/* Modal Lançamento em Lote */}
      <BatchEntryModal
        open={isBatchOpen}
        onOpenChange={(open) => {
          setIsBatchOpen(open)
          if (!open) setBatchSeed(null)
        }}
        products={products}
        suppliers={suppliers}
        priceHistory={priceHistory}
        seed={batchSeed}
        onSuccess={loadData}
      />
    </div>
  )
}
