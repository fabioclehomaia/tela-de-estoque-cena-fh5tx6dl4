import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import {
  format,
  parseISO,
  isWithinInterval,
  startOfDay,
  endOfDay,
  subDays,
  startOfMonth,
  subMonths,
  endOfMonth,
  differenceInCalendarDays,
} from 'date-fns'
import {
  CheckCircle2,
  Calendar as CalendarIcon,
  FilterX,
  Search,
  Loader2,
  ListOrdered,
  History,
  Download,
  ShoppingCart,
  TrendingUp,
  ImageIcon,
  DollarSign,
  ArrowUp,
  ArrowDown,
  Calculator,
  BarChart3,
  ChevronDown,
  Layers,
  Check,
  X,
  AlertTriangle,
  Clock,
  ShieldAlert,
  ShieldCheck,
  Package,
  SlidersHorizontal,
} from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis, Line, LineChart } from 'recharts'
import { ChartContainer, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { getLastCountDateByArea } from '@/services/inventory_counts'
import { InventoryCount } from '@/services/inventory_counts'
import { useInventoryCounts } from '@/hooks/use-inventory-counts'
import { getInventoryLevels, InventoryLevel } from '@/services/inventory_levels'
import { getAreas, getSubareas, getCategories, Area, Subarea, Category } from '@/services/inventory'
import { getUsers, User } from '@/services/users'
import { getProducts, Product } from '@/services/products'
import { getProductPriceHistory, ProductPriceHistory } from '@/services/product_price_history'
import { useAuth } from '@/hooks/use-auth'
import { useRealtime } from '@/hooks/use-realtime'
import { useRecentAdjustments } from '@/hooks/use-recent-adjustments'
import { useEventStockExits } from '@/hooks/use-event-stock-exits'
import { useCurrentStock } from '@/hooks/use-current-stock'
import { getAdjustmentDelta } from '@/lib/stock-time-machine'
import type { CurrentStockInfo } from '@/lib/current-stock'
import type { RecordModel } from 'pocketbase'
import pb from '@/lib/pocketbase/client'
import { useToast } from '@/hooks/use-toast'
import { cn } from '@/lib/utils'
import { CmvReport } from '@/components/reports/CmvReport'
import { FinancialDashboard } from '@/components/reports/FinancialDashboard'
import AdjustmentsReport from '@/components/reports/AdjustmentsReport'
import PriceStalenessReport from '@/components/reports/PriceStalenessReport'
import StockAuditReport from '@/components/reports/StockAuditReport'
import { InactiveProductMark } from '@/components/shared/InactiveProductMark'

const safeDate = (dateStr: string) => parseISO(dateStr.replace(' ', 'T'))

const formatCurrency = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)

const COST_CATEGORIES = [
  'CMV',
  'Manutenção predial',
  'Utensílios',
  'Alimentação de funcionários',
  'Limpeza',
  'Descartáveis',
  'Decoração',
  'Operacional',
] as const

export default function Reports() {
  const { user: currentUser } = useAuth()
  const { toast } = useToast()
  // Contagens: abertura focada no Estoque Atual — só a janela recente (7 dias)
  // vem do servidor, o mínimo para as colunas "Última Contagem / Responsável".
  // O histórico completo (60 dias ou intervalo filtrado) é buscado sob demanda,
  // apenas quando o usuário abre uma sub-aba que precisa dele.
  const {
    counts,
    countsLoading,
    ensureRange: ensureCountsRange,
    rangeLoading: countsRangeLoading,
    countsError,
    reloadCounts,
  } = useInventoryCounts(true, 7)
  const [countsRangeRequested, setCountsRangeRequested] = useState(false)
  // Última contagem REAL de cada área (vinda do servidor), incluindo contagens
  // anteriores à janela de 60 dias — o painel de frescor usa isso para não
  // marcar como "Nunca contada" uma área que já foi contada há mais tempo.
  const [lastCountByArea, setLastCountByArea] = useState<Map<string, string>>(new Map())
  const lastCountAreasLoadedRef = useRef(false)
  const lastCountFetchRef = useRef<AbortController | null>(null)
  const [levels, setLevels] = useState<InventoryLevel[]>([])
  const [areas, setAreas] = useState<Area[]>([])
  const [subareas, setSubareas] = useState<Subarea[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState('summary')

  const [startDate, setStartDate] = useState<string>('')
  const [endDate, setEndDate] = useState<string>('')
  const [userId, setUserId] = useState<string>('_all_')
  const [areaId, setAreaId] = useState<string>('_all_')
  const [subareaId, setSubareaId] = useState<string>('_all_')
  const [auditEventType, setAuditEventType] = useState<string>('_all_')
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([])
  const [categoryPopoverOpen, setCategoryPopoverOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const [selectedProduct, setSelectedProduct] = useState<any>(null)
  const [sortField, setSortField] = useState<'count' | 'name' | 'category' | 'quantity' | 'value'>(
    'count',
  )
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc')
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [exportFormat, setExportFormat] = useState<'csv' | 'pdf' | 'doc'>('pdf')
  const [priceHistory, setPriceHistory] = useState<ProductPriceHistory[]>([])
  const [priceHistoryLoading, setPriceHistoryLoading] = useState(false)
  const [priceHistoryLoaded, setPriceHistoryLoaded] = useState(false)
  const [priceHistoryRequested, setPriceHistoryRequested] = useState(false)
  const [selectedPriceProducts, setSelectedPriceProducts] = useState<string[]>([])
  const [priceSearchQuery, setPriceSearchQuery] = useState('')
  const [selectedCostCategories, setSelectedCostCategories] = useState<string[]>([])
  const [activeShortcut, setActiveShortcut] = useState<string>('')

  useEffect(() => {
    const loadData = async () => {
      try {
        setLoading(true)
        // Abertura: apenas o essencial para o Estoque Atual e a Lista de
        // Compras. Usuários e histórico de preços ficam sob demanda (aba
        // Histórico e aba Preços, respectivamente).
        const [fetchedAreas, fetchedSubareas, fetchedCategories, fetchedLevels, fetchedProducts] =
          await Promise.all([
            getAreas(),
            getSubareas(),
            getCategories(),
            getInventoryLevels(),
            getProducts(),
          ])
        setAreas(fetchedAreas)
        setSubareas(fetchedSubareas)
        setCategories(fetchedCategories)
        setLevels(fetchedLevels)
        setProducts(fetchedProducts)
      } catch (error) {
        toast({
          title: 'Erro',
          description: 'Erro ao carregar os relatórios.',
          variant: 'destructive',
        })
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [toast])

  // Ajustes de estoque: carregados uma vez e mantidos ao vivo por realtime.
  // A fonte única aplica o delta de cada ajuste VIGENTE (por subárea) sobre o
  // nível contado — a lista completa é passada, não só o mais recente.
  const { adjustments } = useRecentAdjustments()
  // Saídas para evento abatem o estoque atual do produto (fonte retroativa,
  // como os ajustes: inventory_levels guardam o valor contado).
  const { exitQuantityByProduct: eventExitQtyByProduct } = useEventStockExits()

  // FONTE ÚNICA DE VERDADE do estoque atual por produto (níveis + delta dos
  // ajustes vigentes por subárea − saídas para evento). Estoque Atual, Lista
  // de Compras, modal de distribuição por subárea, relatório por área,
  // Auditoria e CMV passam por este mapa — nenhuma tela soma níveis isoladamente.
  const { currentStockByProduct } = useCurrentStock({
    levels,
    adjustments,
    eventExitQtyByProduct,
    // A contagem mais recente do produto decide se o ajuste ainda vale: com
    // contagem posterior à contagem retificada, o ajuste vira histórico e o
    // estoque atual = só a nova contagem (caso PUDIM: 06/12 zera o +18).
    counts,
  })

  // Realtime: produtos (nome, preço unitário, ativo) — merge incremental, sem
  // recarregar tudo. Uma compra retificada reflete no valor em estoque na hora.
  useRealtime<RecordModel & Partial<Product>>('products', (e) => {
    if (e.action === 'delete') {
      setProducts((prev) => prev.filter((p) => p.id !== e.record.id))
    } else {
      setProducts((prev) => {
        const map = new Map(prev.map((p) => [p.id, p]))
        const existing = map.get(e.record.id)
        // Realtime não traz expand: preserva o expand já carregado.
        map.set(e.record.id, { ...(existing || {}), ...e.record } as Product)
        return Array.from(map.values())
      })
    }
  })

  // Realtime: níveis de estoque — merge incremental (idem produtos).
  useRealtime<RecordModel & Partial<InventoryLevel>>('inventory_levels', (e) => {
    if (e.action === 'delete') {
      setLevels((prev) => prev.filter((l) => l.id !== e.record.id))
    } else {
      setLevels((prev) => {
        const map = new Map(prev.map((l) => [l.id, l]))
        const existing = map.get(e.record.id)
        map.set(e.record.id, { ...(existing || {}), ...e.record } as InventoryLevel)
        return Array.from(map.values())
      })
    }
  })

  // Usuários: necessários na aba Histórico (filtro "Funcionário" e a coluna).
  const [usersLoaded, setUsersLoaded] = useState(false)
  const [usersLoading, setUsersLoading] = useState(false)
  useEffect(() => {
    if (activeTab !== 'history' || usersLoaded || usersLoading) return
    setUsersLoading(true)
    getUsers()
      .then(setUsers)
      .catch(() => {})
      .finally(() => {
        setUsersLoaded(true)
        setUsersLoading(false)
      })
  }, [activeTab, usersLoaded, usersLoading])

  // Histórico de preços: usado apenas na aba Preços e no bloco "Valor
  // Consumido por Produto" da aba Tendências. Buscado uma única vez, sob
  // demanda, com cache (priceHistoryLoaded evita rebuscar ao voltar para a aba).
  useEffect(() => {
    if (priceHistoryLoaded || priceHistoryLoading) return
    const needsPriceHistory =
      activeTab === 'prices' || activeTab === 'trends' || activeTab === 'price-staleness'
    if (!needsPriceHistory) return
    setPriceHistoryLoading(true)
    getProductPriceHistory()
      .then((h) => setPriceHistory(h))
      .catch(() => {})
      .finally(() => {
        setPriceHistoryLoaded(true)
        setPriceHistoryLoading(false)
      })
  }, [activeTab, priceHistoryLoaded, priceHistoryLoading])

  // Quando o usuário pede um período que alcança dados anteriores aos últimos
  // 60 dias, busca do servidor (com filtro no backend) o intervalo necessário.
  // Abas que precisam de mais profundidade do que a janela inicial (7 dias):
  // ao entrar nelas, estende a cobertura para os últimos 60 dias — uma única
  // vez, já coberto pelo próprio hook (ensureRange não rebusca o que existe).
  useEffect(() => {
    const isCountBackedTab = activeTab === 'history' || activeTab === 'trends'
    if (!isCountBackedTab) return
    setCountsRangeRequested(true)
    ensureCountsRange(format(subDays(new Date(), 60), 'yyyy-MM-dd'))
  }, [activeTab, ensureCountsRange])

  // Filtro de datas em aba suportada: se o intervalo pede algo anterior à
  // cobertura carregada, busca aquele intervalo no servidor. (A aba Preços
  // filtra histórico de preços, não contagens — não dispara busca de contagens.)
  useEffect(() => {
    const isCountBackedTab = activeTab === 'history' || activeTab === 'trends'
    if (!isCountBackedTab) return
    if (!startDate) return
    const from = format(safeDate(startDate), 'yyyy-MM-dd')
    if (from > format(subDays(new Date(), 60), 'yyyy-MM-dd')) return
    setCountsRangeRequested(true)
    ensureCountsRange(from)
  }, [activeTab, startDate, ensureCountsRange])

  // Abas CMV e Análise Financeira: relatar o período selecionado para que o
  // histórico de contagens anterior aos últimos 60 dias seja buscado do servidor.
  const handleCountsPeriodChange = useCallback(
    (startIso: string) => {
      if (!startIso) return
      const from = format(safeDate(startIso), 'yyyy-MM-dd')
      if (from > format(subDays(new Date(), 60), 'yyyy-MM-dd')) return
      setCountsRangeRequested(true)
      ensureCountsRange(from)
    },
    [ensureCountsRange],
  )

  const getCategoryName = (id: string) =>
    categories.find((c) => c.id === id)?.name || 'Desconhecida'

  // Restrição de acesso por perfil (employee restrito a áreas/subáreas permitidas)
  // Busca no servidor a última contagem real de cada área (uma requisição
  // perPage=1 por área, sort=-created). Roda uma vez por montagem, depois que
  // as áreas chegam; realtime cobre contagens novas via `counts`.
  useEffect(() => {
    if (areas.length === 0) return
    lastCountFetchRef.current?.abort()
    const controller = new AbortController()
    lastCountFetchRef.current = controller
    getLastCountDateByArea(areas.map((a) => a.id))
      .then((map) => {
        if (controller.signal.aborted) return
        setLastCountByArea(map)
        lastCountAreasLoadedRef.current = true
      })
      .catch(() => {})
  }, [areas])

  const availableAreas = useMemo(() => {
    if (!currentUser) return areas
    if (currentUser.role === 'admin' || currentUser.role === 'manager') return areas
    const userAreaIds = currentUser.area_ids || []
    const userSubareaIds = currentUser.subarea_ids || []
    if (userAreaIds.length === 0 && userSubareaIds.length === 0) return areas
    return areas.filter(
      (a) =>
        userAreaIds.includes(a.id) ||
        subareas.some((s) => s.area_id === a.id && userSubareaIds.includes(s.id)),
    )
  }, [areas, subareas, currentUser])

  const availableSubareas = useMemo(() => {
    let filtered = subareas
    if (areaId !== '_all_') {
      filtered = filtered.filter((s) => s.area_id === areaId)
    }
    if (currentUser && currentUser.role === 'employee') {
      const userAreaIds = currentUser.area_ids || []
      const userSubareaIds = currentUser.subarea_ids || []
      if (userAreaIds.length > 0 || userSubareaIds.length > 0) {
        filtered = filtered.filter(
          (s) => userAreaIds.includes(s.area_id) || userSubareaIds.includes(s.id),
        )
      }
    }
    return filtered
  }, [subareas, areaId, currentUser])

  // Mapa da última contagem por produto no geral
  const latestCountByProduct = useMemo(() => {
    const map = new Map<string, InventoryCount>()
    for (const count of counts) {
      const existing = map.get(count.product_id)
      if (!existing || new Date(count.created) > new Date(existing.created)) {
        map.set(count.product_id, count)
      }
    }
    return map
  }, [counts])

  // Mapa da última contagem por produto e subárea específica
  const latestCountByProductAndSubarea = useMemo(() => {
    const map = new Map<string, InventoryCount>()
    for (const count of counts) {
      if (!count.product_id || !count.subarea_id) continue
      const key = `${count.product_id}_${count.subarea_id}`
      const existing = map.get(key)
      if (!existing || new Date(count.created) > new Date(existing.created)) {
        map.set(key, count)
      }
    }
    return map
  }, [counts])

  // Status de frescor de contagem por área (menos de 7 dias = em dia; >= 7 dias ou nunca contada = alerta)
  // Base: a última contagem REAL de cada área vinda do servidor
  // (getLastCountDateByArea), que cobre contagens anteriores à janela de 60
  // dias; as contagens carregadas cobrem o que for mais recente que isso.
  const areaFreshnessStatus = useMemo(() => {
    const subareaToArea = new Map<string, string>()
    subareas.forEach((s) => {
      if (s.area_id) subareaToArea.set(s.id, s.area_id)
    })

    const latestDateByArea = new Map<string, Date>()
    for (const [aId, created] of lastCountByArea) {
      latestDateByArea.set(aId, safeDate(created))
    }
    for (const count of counts) {
      let aId = count.expand?.subarea_id?.expand?.area_id?.id
      if (!aId && count.subarea_id) {
        aId = subareaToArea.get(count.subarea_id)
      }
      if (!aId) continue
      const d = safeDate(count.created)
      const existing = latestDateByArea.get(aId)
      if (!existing || d > existing) {
        latestDateByArea.set(aId, d)
      }
    }

    const now = new Date()
    return availableAreas.map((area) => {
      const lastDate = latestDateByArea.get(area.id)
      if (!lastDate) {
        return {
          area,
          lastDate: null,
          daysSince: null,
          isFresh: false,
          label: 'Nunca contada',
        }
      }
      const daysSince = differenceInCalendarDays(now, lastDate)
      const isFresh = daysSince < 7
      return {
        area,
        lastDate,
        daysSince,
        isFresh,
        label:
          daysSince === 0 ? 'Hoje' : daysSince === 1 ? 'Ontem (há 1 dia)' : `Há ${daysSince} dias`,
      }
    })
  }, [availableAreas, subareas, counts, lastCountByArea])

  const areasNeedingCount = useMemo(() => {
    return areaFreshnessStatus.filter((a) => !a.isFresh)
  }, [areaFreshnessStatus])

  // Master lookup for areas/subareas associated with each product (based on levels + history)
  const productLocations = useMemo(() => {
    const map = new Map<string, { areas: Set<string>; subareas: Set<string> }>()
    products.forEach((p) => map.set(p.id, { areas: new Set(), subareas: new Set() }))
    levels.forEach((l) => {
      const p = map.get(l.product_id)
      if (p) {
        p.subareas.add(l.subarea_id)
        const aId = l.expand?.subarea_id?.expand?.area_id?.id
        if (aId) p.areas.add(aId)
      }
    })
    counts.forEach((c) => {
      const p = map.get(c.product_id)
      if (p) {
        p.subareas.add(c.subarea_id)
        const aId = c.expand?.subarea_id?.expand?.area_id?.id
        if (aId) p.areas.add(aId)
      }
    })
    return map
  }, [products, levels, counts])

  // --- HISTORY TAB DATA ---
  const filteredCounts = useMemo(() => {
    return counts.filter((count) => {
      const product = count.expand?.product_id
      const productName = product?.name?.toLowerCase() || ''
      if (searchQuery && !productName.includes(searchQuery.toLowerCase())) return false

      if (startDate && endDate) {
        const date = safeDate(count.created)
        const start = startOfDay(safeDate(startDate))
        const end = endOfDay(safeDate(endDate))
        if (!isWithinInterval(date, { start, end })) return false
      } else if (startDate) {
        const date = safeDate(count.created)
        if (date < startOfDay(safeDate(startDate))) return false
      } else if (endDate) {
        const date = safeDate(count.created)
        if (date > endOfDay(safeDate(endDate))) return false
      }

      if (userId !== '_all_' && count.user_id !== userId) return false
      if (
        selectedCategoryIds.length > 0 &&
        (!product?.category_id || !selectedCategoryIds.includes(product.category_id))
      )
        return false

      const subarea = count.expand?.subarea_id
      if (areaId !== '_all_') {
        if (subarea?.expand?.area_id?.id !== areaId) return false
      }
      if (subareaId !== '_all_' && subarea?.id !== subareaId) return false

      return true
    })
  }, [counts, searchQuery, startDate, endDate, userId, selectedCategoryIds, areaId, subareaId])

  // --- SUMMARY TAB DATA ---
  const isSpecificAreaAndSubarea = areaId !== '_all_' && subareaId !== '_all_'

  // Status ativo/inativo pelo id do produto (para linhas que só carregam o nome).
  const getProductActive = useCallback(
    (productId: string) => products.find((p) => p.id === productId)?.active ?? true,
    [products],
  )

  const summaryByProduct = useMemo(() => {
    const map = new Map<string, any>()
    products.forEach((p) => {
      if (
        selectedCategoryIds.length > 0 &&
        (!p.category_id || !selectedCategoryIds.includes(p.category_id))
      )
        return

      const specificCount = isSpecificAreaAndSubarea
        ? latestCountByProductAndSubarea.get(`${p.id}_${subareaId}`) || null
        : null

      map.set(p.id, {
        id: p.id,
        name: p.name,
        unit: p.unit,
        image: p.image,
        active: p.active,
        categoryId: p.category_id,
        category: p.expand?.category_id?.name || 'Desconhecido',
        // Preço unitário cadastrado (0/undefined = sem preço — exibido como "—")
        price: p.price ?? 0,
        stockValue: 0,
        total: 0,
        hasMatchingLevel: false,
        breakdown: [],
        currentStockInfo: currentStockByProduct.get(p.id),
        latestCount: isSpecificAreaAndSubarea
          ? specificCount
          : latestCountByProduct.get(p.id) || null,
      })
    })

    levels.forEach((l) => {
      const pid = l.product_id
      if (!map.has(pid)) return
      const subarea = l.expand?.subarea_id || subareas.find((s) => s.id === l.subarea_id)
      const aId = subarea?.area_id || (subarea as any)?.expand?.area_id?.id
      const areaObj = areas.find((a) => a.id === aId)

      const areaMatch = areaId === '_all_' || aId === areaId
      const subareaMatch = subareaId === '_all_' || l.subarea_id === subareaId

      if (areaMatch && subareaMatch) {
        const item = map.get(pid)!
        item.hasMatchingLevel = true
        item.breakdown.push({
          subarea: subarea?.name || 'Desconhecida',
          area: areaObj?.name || 'Desconhecida',
          quantity: l.quantity,
        })
      }
    })

    // FONTE ÚNICA DE VERDADE: o total por linha vem do mapa consolidado
    // currentStockByProduct (níveis + delta do ajuste mais recente − saídas
    // para evento). O breakdown por subárea continua com os níveis brutos;
    // o modal de distribuição exibe a parte do ajuste/saída separada, para
    // que a soma bata com o total desta linha.
    map.forEach((item) => {
      const info = currentStockByProduct.get(item.id)
      item.total = info ? info.total : 0
      item.adjustmentDelta = info ? info.adjustmentDelta : 0
      item.eventExitsTotal = info ? info.eventExitsTotal : 0
      item.breakdownTotal = item.breakdown.reduce((sum, b) => sum + b.quantity, 0)
    })

    let arr = Array.from(map.values())

    // Valor em estoque por linha (quantidade filtrada × preço unitário), na
    // MESMA fonte usada pelo card "Valor Total em Estoque" (summaryStockTotals),
    // garantindo que a soma das linhas bata com o total do topo.
    arr.forEach((i) => {
      i.stockValue = i.total * (i.price || 0)
    })

    if (areaId !== '_all_' || subareaId !== '_all_') {
      arr = arr.filter((i) => i.hasMatchingLevel)
    }

    if (searchQuery)
      arr = arr.filter((i) => i.name.toLowerCase().includes(searchQuery.toLowerCase()))

    arr.sort((a, b) => {
      let cmp = 0
      if (sortField === 'count') {
        const aDate = a.latestCount ? new Date(a.latestCount.created).getTime() : 0
        const bDate = b.latestCount ? new Date(b.latestCount.created).getTime() : 0
        cmp = aDate - bDate
      } else if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name)
      } else if (sortField === 'category') {
        cmp = a.category.localeCompare(b.category)
      } else if (sortField === 'value') {
        cmp = (a.stockValue || 0) - (b.stockValue || 0)
      } else {
        cmp = a.total - b.total
      }
      return sortDirection === 'asc' ? cmp : -cmp
    })

    return arr
  }, [
    levels,
    products,
    subareas,
    areas,
    adjustments,
    eventExitQtyByProduct,
    searchQuery,
    selectedCategoryIds,
    areaId,
    subareaId,
    sortField,
    sortDirection,
    latestCountByProduct,
    latestCountByProductAndSubarea,
    isSpecificAreaAndSubarea,
  ])

  const summaryStockTotals = useMemo(() => {
    let totalValue = 0
    let totalUnits = 0
    summaryByProduct.forEach((item) => {
      // Usa o mesmo valor calculado por linha (quantidade × preço), para que
      // a soma das linhas da tabela bata com o total exibido no topo.
      totalValue += item.stockValue || 0
      totalUnits += item.total
    })
    return { totalValue, totalUnits, productCount: summaryByProduct.length }
  }, [summaryByProduct])

  // --- SHOPPING LIST TAB DATA ---
  const shoppingList = useMemo(() => {
    const map = new Map<string, any>()
    products.forEach((p) => {
      if (!p.active) return
      if (
        selectedCategoryIds.length > 0 &&
        (!p.category_id || !selectedCategoryIds.includes(p.category_id))
      )
        return
      map.set(p.id, { product: p, total: 0 })
    })

    // FONTE ÚNICA DE VERDADE: necessidade de compra usa o estoque atual
    // consolidado (níveis + delta do ajuste mais recente − saídas para
    // evento) — nunca a soma bruta dos níveis.
    map.forEach((item, pid) => {
      const info = currentStockByProduct.get(pid)
      if (info) item.total = info.total
    })

    let list = Array.from(map.values())
      .filter((item) => {
        const minStock = item.product.min_stock || 0
        return minStock > 0 && item.total < minStock
      })
      .map((item) => ({
        ...item,
        need: (item.product.min_stock || 0) - item.total,
      }))

    if (areaId !== '_all_') {
      list = list.filter((item) => productLocations.get(item.product.id)?.areas.has(areaId))
    }
    if (subareaId !== '_all_') {
      list = list.filter((item) => productLocations.get(item.product.id)?.subareas.has(subareaId))
    }
    if (searchQuery) {
      list = list.filter((item) =>
        item.product.name.toLowerCase().includes(searchQuery.toLowerCase()),
      )
    }
    return list.sort((a, b) => b.need - a.need)
  }, [
    products,
    currentStockByProduct,
    productLocations,
    selectedCategoryIds,
    areaId,
    subareaId,
    searchQuery,
  ])

  // --- TRENDS TAB DATA ---
  const consumptionData = useMemo(() => {
    let validCounts = counts.filter((c) => {
      const product = c.expand?.product_id
      if (!product || !products.find((p) => p.id === product.id)?.active) return false

      if (startDate && endDate) {
        const date = safeDate(c.created)
        const start = startOfDay(safeDate(startDate))
        const end = endOfDay(safeDate(endDate))
        if (!isWithinInterval(date, { start, end })) return false
      } else if (startDate) {
        if (safeDate(c.created) < startOfDay(safeDate(startDate))) return false
      } else if (endDate) {
        if (safeDate(c.created) > endOfDay(safeDate(endDate))) return false
      }

      if (
        selectedCategoryIds.length > 0 &&
        (!product.category_id || !selectedCategoryIds.includes(product.category_id))
      )
        return false
      const subarea = c.expand?.subarea_id
      if (areaId !== '_all_' && subarea?.expand?.area_id?.id !== areaId) return false
      if (subareaId !== '_all_' && subarea?.id !== subareaId) return false
      if (searchQuery && !product.name.toLowerCase().includes(searchQuery.toLowerCase()))
        return false

      return true
    })

    const productConsumption = new Map<string, { product: any; consumed: number }>()
    const timeline = new Map<string, { display: string; ts: number; consumption: number }>()

    validCounts.forEach((c) => {
      if (c.previous_quantity > c.counted_quantity) {
        const consumed = c.previous_quantity - c.counted_quantity

        // Group by product
        const pid = c.product_id
        if (!productConsumption.has(pid)) {
          productConsumption.set(pid, { product: c.expand?.product_id, consumed: 0 })
        }
        productConsumption.get(pid)!.consumed += consumed

        // Group by date for chart
        const d = startOfDay(safeDate(c.created))
        const ts = d.getTime()
        const key = ts.toString()
        if (!timeline.has(key)) {
          timeline.set(key, { display: format(d, 'dd/MM'), ts, consumption: 0 })
        }
        timeline.get(key)!.consumption += consumed
      }
    })

    const list = Array.from(productConsumption.values()).sort((a, b) => b.consumed - a.consumed)
    const chartData = Array.from(timeline.values())
      .sort((a, b) => a.ts - b.ts)
      .map((t) => ({ date: t.display, consumption: t.consumption }))

    return { list, chartData }
  }, [counts, products, startDate, endDate, selectedCategoryIds, areaId, subareaId, searchQuery])

  const priceEvolutionData = useMemo(() => {
    const filteredProductIds = new Set(
      products
        .filter((p) => {
          if (priceSearchQuery && !p.name.toLowerCase().includes(priceSearchQuery.toLowerCase()))
            return false
          if (
            selectedCostCategories.length > 0 &&
            !selectedCostCategories.includes(p.cost_category || 'CMV')
          )
            return false
          return true
        })
        .map((p) => p.id),
    )

    const history = priceHistory.filter((h) => {
      if (!filteredProductIds.has(h.product_id)) return false
      const product = products.find((p) => p.id === h.product_id)
      if (!product) return false
      if (startDate && endDate) {
        const date = safeDate(h.created)
        if (
          !isWithinInterval(date, {
            start: startOfDay(safeDate(startDate)),
            end: endOfDay(safeDate(endDate)),
          })
        )
          return false
      } else if (startDate) {
        if (safeDate(h.created) < startOfDay(safeDate(startDate))) return false
      } else if (endDate) {
        if (safeDate(h.created) > endOfDay(safeDate(endDate))) return false
      }
      if (selectedPriceProducts.length > 0 && !selectedPriceProducts.includes(h.product_id))
        return false
      return true
    })

    const dateMap = new Map<
      string,
      { ts: number; display: string; [key: string]: string | number }
    >()
    history.forEach((h) => {
      const product = products.find((p) => p.id === h.product_id)
      if (!product) return
      const d = startOfDay(safeDate(h.created))
      const ts = d.getTime()
      const key = ts.toString()
      if (!dateMap.has(key)) {
        dateMap.set(key, { ts, display: format(d, 'dd/MM/yyyy') })
      }
      dateMap.get(key)![product.name] = h.price
    })

    const chartData = Array.from(dateMap.values()).sort((a, b) => a.ts - b.ts)
    const chartProducts = Array.from(new Set(history.map((h) => h.product_id)))
      .map((id) => products.find((p) => p.id === id))
      .filter(Boolean) as Product[]

    return { chartData, chartProducts }
  }, [
    priceHistory,
    products,
    startDate,
    endDate,
    selectedPriceProducts,
    priceSearchQuery,
    selectedCostCategories,
  ])
  // --- SPENDING BY PRODUCT (TRENDS TAB) ---
  const spendingByProduct = useMemo(() => {
    const validCounts = counts.filter((c) => {
      const product = c.expand?.product_id
      if (!product || !products.find((p) => p.id === product.id)?.active) return false

      if (startDate && endDate) {
        const date = safeDate(c.created)
        const start = startOfDay(safeDate(startDate))
        const end = endOfDay(safeDate(endDate))
        if (!isWithinInterval(date, { start, end })) return false
      } else if (startDate) {
        if (safeDate(c.created) < startOfDay(safeDate(startDate))) return false
      } else if (endDate) {
        if (safeDate(c.created) > endOfDay(safeDate(endDate))) return false
      }

      if (
        selectedCategoryIds.length > 0 &&
        (!product.category_id || !selectedCategoryIds.includes(product.category_id))
      )
        return false
      const subarea = c.expand?.subarea_id
      if (areaId !== '_all_' && subarea?.expand?.area_id?.id !== areaId) return false
      if (subareaId !== '_all_' && subarea?.id !== subareaId) return false
      if (searchQuery && !product.name.toLowerCase().includes(searchQuery.toLowerCase()))
        return false

      return true
    })

    const productMap = new Map<
      string,
      {
        product: any
        consumedQuantity: number
        consumedValue: number
      }
    >()

    validCounts.forEach((c) => {
      const product = c.expand?.product_id
      if (!product) return

      const consumed = Math.max(0, (c.previous_quantity ?? 0) - (c.counted_quantity ?? 0))
      if (consumed === 0) return

      const countDate = safeDate(c.created)

      const applicablePrice = (() => {
        const relevantHistory = priceHistory
          .filter((h) => h.product_id === product.id)
          .filter((h) => safeDate(h.created) <= countDate)
          .sort((a, b) => safeDate(b.created).getTime() - safeDate(a.created).getTime())

        return relevantHistory.length > 0 ? relevantHistory[0].price : (product.price ?? 0)
      })()

      if (!productMap.has(product.id)) {
        productMap.set(product.id, {
          product,
          consumedQuantity: 0,
          consumedValue: 0,
        })
      }
      const entry = productMap.get(product.id)!
      entry.consumedQuantity += consumed
      entry.consumedValue += consumed * applicablePrice
    })

    return Array.from(productMap.values())
      .map((entry) => ({
        ...entry,
        effectivePrice:
          entry.consumedQuantity > 0 ? entry.consumedValue / entry.consumedQuantity : 0,
      }))
      .sort((a, b) => b.consumedValue - a.consumedValue)
  }, [
    counts,
    products,
    priceHistory,
    startDate,
    endDate,
    selectedCategoryIds,
    areaId,
    subareaId,
    searchQuery,
  ])

  // --- EXPORT LOGIC ---
  const handleExport = () => {
    let data: any[] = []
    let title = 'Relatório'
    let headers: string[] = []

    if (activeTab === 'summary') {
      title = 'Estoque Atual'
      headers = isSpecificAreaAndSubarea
        ? [
            'Produto',
            'Categoria',
            'Unidade',
            'Quantidade',
            'Preço Unitário',
            'Valor em Estoque',
            'Última Contagem nesta Subárea',
          ]
        : [
            'Produto',
            'Categoria',
            'Unidade',
            'Quantidade',
            'Preço Unitário',
            'Valor em Estoque',
            'Última Contagem',
            'Responsável',
          ]
      data = summaryByProduct.map((row) => {
        const lc = row.latestCount
        const userName =
          lc?.expand?.user_id?.name || lc?.expand?.user_id?.email?.split('@')[0] || 'Usuário'

        // Mesmos valores exibidos na tela: preço cadastrado e quantidade
        // aplicada (com delta de ajuste) × preço. Sem preço cadastrado,
        // "—" (placeholder da tela) em vez de um R$ 0,00 enganoso.
        const priceCell = row.price ? formatCurrency(row.price) : '—'
        const stockValueCell = row.price ? formatCurrency(row.stockValue) : '—'

        if (isSpecificAreaAndSubarea) {
          return [
            row.name,
            row.category,
            row.unit,
            row.total,
            priceCell,
            stockValueCell,
            lc
              ? `Contado por ${userName} em ${format(safeDate(lc.created), "dd/MM/yyyy 'às' HH:mm")}`
              : 'Sem contagem nesta subárea',
          ]
        }

        return [
          row.name,
          row.category,
          row.unit,
          row.total,
          priceCell,
          stockValueCell,
          lc ? format(safeDate(lc.created), 'dd/MM/yyyy HH:mm') : 'Sem contagem',
          lc ? userName : '-',
        ]
      })

      // Linha de total: soma do valor em estoque das linhas exportadas —
      // a mesma soma do card "Valor Total em Estoque" do topo da tela.
      const totalRow: any[] = [
        'Total',
        '',
        '',
        '',
        '',
        formatCurrency(summaryStockTotals.totalValue),
      ]
      if (isSpecificAreaAndSubarea) totalRow.push('')
      else totalRow.push('', '')
      data.push(totalRow)
    } else if (activeTab === 'shopping') {
      title = 'Lista de Compras'
      headers = [
        'Produto',
        'Categoria',
        'Unidade',
        'Estoque Mínimo',
        'Estoque Atual',
        'Comprar_Produzir',
      ]
      data = shoppingList.map((row) => [
        row.product.name,
        getCategoryName(row.product.category_id),
        row.product.unit,
        row.product.min_stock || 0,
        row.total,
        row.need,
      ])
    } else if (activeTab === 'trends') {
      title = 'Tendências de Consumo'
      headers = ['Produto', 'Categoria', 'Unidade', 'Total Consumido']
      data = consumptionData.list.map((row) => [
        row.product.name,
        getCategoryName(row.product.category_id),
        row.product.unit,
        row.consumed,
      ])
    } else if (activeTab === 'history') {
      title = 'Histórico de Contagens'
      headers = ['Data/Hora', 'Produto', 'Local', 'Funcionário', 'Qtd Contada']
      data = filteredCounts.map((count) => [
        format(safeDate(count.created), 'dd/MM/yyyy HH:mm'),
        count.expand?.product_id?.name || 'Desconhecido',
        `${count.expand?.subarea_id?.expand?.area_id?.name || ''} - ${count.expand?.subarea_id?.name || ''}`,
        count.expand?.user_id?.name || count.expand?.user_id?.email || '',
        count.counted_quantity,
      ])
    }

    if (data.length === 0) {
      toast({
        title: 'Atenção',
        description: 'Não há dados para exportar com os filtros atuais.',
        variant: 'destructive',
      })
      return
    }

    if (exportFormat === 'csv') {
      const csvContent = [
        headers.map((h) => `"${h}"`).join(','),
        ...data.map((row) => row.map((cell: any) => `"${cell}"`).join(',')),
      ].join('\n')
      const blob = new Blob([new Uint8Array([0xef, 0xbb, 0xbf]), csvContent], {
        type: 'text/csv;charset=utf-8;',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.setAttribute(
        'download',
        `${title.toLowerCase().replace(/ /g, '_')}_${format(new Date(), 'yyyyMMdd_HHmm')}.csv`,
      )
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    } else if (exportFormat === 'pdf') {
      const printWindow = window.open('', '_blank')
      if (!printWindow) return

      const html = `
        <html>
          <head>
            <title>${title}</title>
            <style>
              body { font-family: sans-serif; padding: 20px; color: #18181b; }
              table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 14px; }
              th, td { border: 1px solid #e4e4e7; padding: 10px; text-align: left; }
              th { background-color: #f4f4f5; font-weight: 600; color: #3f3f46; }
              h1 { color: #065f46; font-size: 24px; margin-bottom: 8px; }
              p { color: #71717a; margin-top: 0; font-size: 14px; }
            </style>
          </head>
          <body>
            <h1>${title}</h1>
            <p>Gerado em: ${format(new Date(), 'dd/MM/yyyy HH:mm')}</p>
            <table>
              <thead>
                <tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr>
              </thead>
              <tbody>
                ${data.map((row) => `<tr>${row.map((cell: any) => `<td>${cell}</td>`).join('')}</tr>`).join('')}
              </tbody>
            </table>
            <script>window.onload = () => { window.print(); setTimeout(() => window.close(), 500); }</script>
          </body>
        </html>
      `
      printWindow.document.write(html)
      printWindow.document.close()
    } else if (exportFormat === 'doc') {
      const docHeaders = ['Produto', 'Categoria', 'Unidade', 'Quantidade Atual']
      const docData =
        activeTab === 'summary'
          ? summaryByProduct.map((row) => [row.name, row.category, row.unit, row.total])
          : activeTab === 'shopping'
            ? shoppingList.map((row) => [
                row.product.name,
                getCategoryName(row.product.category_id),
                row.product.unit,
                row.total,
              ])
            : activeTab === 'trends'
              ? consumptionData.list.map((row) => [
                  row.product.name,
                  getCategoryName(row.product.category_id),
                  row.product.unit,
                  row.consumed,
                ])
              : activeTab === 'history'
                ? filteredCounts.map((count) => [
                    count.expand?.product_id?.name || 'Desconhecido',
                    getCategoryName(count.expand?.product_id?.category_id || ''),
                    count.expand?.product_id?.unit || '',
                    count.counted_quantity,
                  ])
                : summaryByProduct.map((row) => [row.name, row.category, row.unit, row.total])

      const docTitle = 'Relatório de Estoque Atual'
      const exportDate = format(new Date(), "dd/MM/yyyy 'às' HH:mm")

      const docHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta charset="utf-8">
          <title>${docTitle}</title>
          <!--[if gte mso 9]>
          <xml>
            <w:WordDocument>
              <w:View>Print</w:View>
              <w:Zoom>100</w:Zoom>
              <w:DoNotPromptForConvert/>
              <w:DoNotShowInsertionsAndDeletions/>
            </w:WordDocument>
          </xml>
          <![endif]-->
          <style>
            @page { size: A4 landscape; margin: 2cm; }
            body { font-family: 'Calibri', sans-serif; font-size: 11pt; color: #000; }
            .doc-header { text-align: center; margin-bottom: 24px; border-bottom: 2px solid #065f46; padding-bottom: 12px; }
            .doc-header h1 { font-size: 20pt; color: #065f46; margin: 0 0 4px 0; }
            .doc-header p { font-size: 10pt; color: #555; margin: 2px 0; }
            table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 10pt; }
            th { border: 1px solid #333; padding: 8px 10px; text-align: left; background-color: #065f46; color: #fff; font-weight: bold; }
            td { border: 1px solid #999; padding: 6px 10px; text-align: left; }
            tr:nth-child(even) td { background-color: #f4f4f5; }
            .doc-footer { margin-top: 20px; font-size: 9pt; color: #888; text-align: center; }
          </style>
        </head>
        <body>
          <div class="doc-header">
            <h1>${docTitle}</h1>
            <p><strong>Data de Exportação:</strong> ${exportDate}</p>
          </div>
          <table>
            <thead>
              <tr>${docHeaders.map((h) => `<th>${h}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${docData.map((row) => `<tr>${row.map((cell: any) => `<td>${cell}</td>`).join('')}</tr>`).join('')}
            </tbody>
          </table>
          <div class="doc-footer">
            <p>Cena Risotteria — Sistema de Gestão de Estoque</p>
            <p>Total de registros: ${docData.length}</p>
          </div>
        </body>
      </html>`

      const blob = new Blob(['\ufeff', docHtml], { type: 'application/msword' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.setAttribute(
        'download',
        `relatorio_estoque_atual_${format(new Date(), 'yyyy-MM-dd')}.doc`,
      )
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    }
    setExportModalOpen(false)
  }

  const clearFilters = () => {
    setStartDate('')
    setEndDate('')
    setUserId('_all_')
    setSelectedCategoryIds([])
    setAreaId('_all_')
    setSubareaId('_all_')
    setSearchQuery('')
    setSortField('name')
    setSortDirection('asc')
    setActiveShortcut('')
  }

  if (loading || (countsLoading && counts.length === 0)) {
    return (
      <div className="flex h-[50vh] items-center justify-center w-full">
        <Loader2 className="w-8 h-8 animate-spin text-emerald-800" />
      </div>
    )
  }

  return (
    <div className="container max-w-6xl mx-auto px-4 py-6 w-full space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-2">
        <div>
          <h1 className="text-2xl font-bold font-serif text-emerald-900 tracking-tight">
            Relatórios
          </h1>
          <p className="text-sm text-zinc-500 mt-1">
            Analise saldos, histórico, necessidades de compras e consumo.
          </p>
        </div>
        <Button onClick={() => setExportModalOpen(true)} className="w-full md:w-auto">
          <Download className="w-4 h-4 mr-2" /> Exportar
        </Button>
      </div>

      {countsRangeRequested && countsRangeLoading && (
        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          Buscando contagens do histórico para o período selecionado (isso pode levar alguns
          segundos)...
        </div>
      )}

      {countsError && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 shadow-sm">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
            <div>
              <p className="font-semibold">Erro ao carregar contagens de estoque</p>
              <p className="text-xs mt-0.5">
                {countsError} Os dados de contagem podem estar incompletos nesta tela.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 border-red-300 text-red-800 hover:bg-red-100"
            onClick={reloadCounts}
          >
            Tentar novamente
          </Button>
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <div className="w-full overflow-x-auto pb-1 mb-6 -mx-4 px-4 sm:mx-0 sm:px-0">
          <TabsList className="flex w-max min-w-full md:grid md:grid-cols-9 h-auto p-1 gap-1">
            <TabsTrigger
              value="history"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <History className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Histórico</span>
            </TabsTrigger>
            <TabsTrigger
              value="summary"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <ListOrdered className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Estoque Atual</span>
            </TabsTrigger>
            <TabsTrigger
              value="shopping"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <ShoppingCart className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Lista de Compras</span>
            </TabsTrigger>
            <TabsTrigger
              value="trends"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <TrendingUp className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Tendências</span>
            </TabsTrigger>
            <TabsTrigger
              value="prices"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <DollarSign className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Preços</span>
            </TabsTrigger>
            <TabsTrigger
              value="cmv"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <Calculator className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>CMV</span>
            </TabsTrigger>
            <TabsTrigger
              value="financial"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <BarChart3 className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Análise Financeira</span>
            </TabsTrigger>
            <TabsTrigger
              value="adjustments"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <SlidersHorizontal className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Ajustes</span>
            </TabsTrigger>
            <TabsTrigger
              value="price-staleness"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <Clock className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Dias sem Ajuste</span>
            </TabsTrigger>
            <TabsTrigger
              value="stock-audit"
              className="flex items-center justify-center gap-2 py-2 px-3 text-xs sm:text-sm whitespace-nowrap"
            >
              <ShieldCheck className="hidden md:inline-block w-4 h-4 shrink-0" />
              <span>Auditoria de Estoque</span>
            </TabsTrigger>
          </TabsList>
        </div>

        <Card className="shadow-sm border-zinc-200 mb-6 bg-white">
          <CardContent className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-4 items-end">
              {(activeTab === 'history' ||
                activeTab === 'trends' ||
                activeTab === 'prices' ||
                activeTab === 'adjustments' ||
                activeTab === 'stock-audit') && (
                <div className="space-y-1.5 lg:col-span-2">
                  <Label>Período</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="date"
                      value={startDate}
                      onChange={(e) => {
                        setStartDate(e.target.value)
                        setActiveShortcut('')
                      }}
                      className="w-full text-sm"
                    />
                    <span className="text-zinc-400">até</span>
                    <Input
                      type="date"
                      value={endDate}
                      onChange={(e) => {
                        setEndDate(e.target.value)
                        setActiveShortcut('')
                      }}
                      className="w-full text-sm"
                    />
                  </div>
                </div>
              )}

              {activeTab === 'trends' && (
                <div className="space-y-1.5">
                  <Label>Atalhos</Label>
                  <Select
                    value={activeShortcut}
                    onValueChange={(val) => {
                      setActiveShortcut(val)
                      if (val === '1_week') {
                        setStartDate(format(subDays(new Date(), 7), 'yyyy-MM-dd'))
                        setEndDate(format(new Date(), 'yyyy-MM-dd'))
                      } else if (val === '30') {
                        setStartDate(format(subDays(new Date(), 30), 'yyyy-MM-dd'))
                        setEndDate(format(new Date(), 'yyyy-MM-dd'))
                      } else if (val === 'last_month') {
                        const start = startOfMonth(subMonths(new Date(), 1))
                        const end = endOfMonth(subMonths(new Date(), 1))
                        setStartDate(format(start, 'yyyy-MM-dd'))
                        setEndDate(format(end, 'yyyy-MM-dd'))
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Personalizado" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1_week">1 Semana</SelectItem>
                      <SelectItem value="30">Últimos 30 dias</SelectItem>
                      <SelectItem value="last_month">Mês Passado</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              {/* Multi-seleção de Categorias - Disponível em TODAS as abas */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label>Categorias</Label>
                  {selectedCategoryIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedCategoryIds([])}
                      className="text-xs text-zinc-400 hover:text-zinc-600 font-medium"
                    >
                      Limpar ({selectedCategoryIds.length})
                    </button>
                  )}
                </div>
                <Popover open={categoryPopoverOpen} onOpenChange={setCategoryPopoverOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={categoryPopoverOpen}
                      className="w-full justify-between font-normal bg-white h-10 px-3 border-input"
                    >
                      <span className="truncate text-sm text-left">
                        {selectedCategoryIds.length === 0 ? (
                          <span className="text-zinc-700 font-normal">Todas as categorias</span>
                        ) : selectedCategoryIds.length === 1 ? (
                          (() => {
                            const id = selectedCategoryIds[0]
                            const cat = categories.find((c) => c.id === id)
                            return cat?.name || id
                          })()
                        ) : (
                          <span className="font-medium text-emerald-800">
                            {selectedCategoryIds.length} selecionadas
                          </span>
                        )}
                      </span>
                      <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-80 p-0" align="start">
                    <div className="p-2 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/70">
                      <span className="text-xs font-semibold text-zinc-600 uppercase tracking-wide">
                        Filtrar por Categoria
                      </span>
                      <div className="flex items-center gap-1.5">
                        {selectedCategoryIds.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setSelectedCategoryIds([])}
                            className="text-xs text-emerald-700 hover:text-emerald-800 font-medium px-1.5 py-0.5 rounded hover:bg-emerald-50"
                          >
                            Limpar
                          </button>
                        ) : categories.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => setSelectedCategoryIds(categories.map((c) => c.id))}
                            className="text-xs text-emerald-700 hover:text-emerald-800 font-medium px-1.5 py-0.5 rounded hover:bg-emerald-50"
                          >
                            Marcar todas
                          </button>
                        ) : null}
                      </div>
                    </div>

                    <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => setSelectedCategoryIds([])}
                        className={`w-full flex items-center justify-between px-2.5 py-2 text-sm rounded-md transition-colors text-left ${
                          selectedCategoryIds.length === 0
                            ? 'bg-emerald-50 text-emerald-900 font-medium'
                            : 'text-zinc-700 hover:bg-zinc-100'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <Checkbox
                            checked={selectedCategoryIds.length === 0}
                            onCheckedChange={() => setSelectedCategoryIds([])}
                          />
                          <span>Todas as categorias</span>
                        </div>
                        {selectedCategoryIds.length === 0 && (
                          <Check className="w-4 h-4 text-emerald-600" />
                        )}
                      </button>

                      <div className="my-1 border-t border-zinc-100" />

                      {categories.map((c) => {
                        const isChecked = selectedCategoryIds.includes(c.id)
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setSelectedCategoryIds((prev) =>
                                prev.includes(c.id)
                                  ? prev.filter((id) => id !== c.id)
                                  : [...prev, c.id],
                              )
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-2 text-sm rounded-md transition-colors text-left ${
                              isChecked
                                ? 'bg-emerald-50/70 text-emerald-900 font-medium'
                                : 'text-zinc-700 hover:bg-zinc-100'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 pr-2">
                              <Checkbox
                                checked={isChecked}
                                onCheckedChange={() => {
                                  setSelectedCategoryIds((prev) =>
                                    prev.includes(c.id)
                                      ? prev.filter((id) => id !== c.id)
                                      : [...prev, c.id],
                                  )
                                }}
                              />
                              <span className="truncate">{c.name}</span>
                            </div>
                            {isChecked && <Check className="w-4 h-4 text-emerald-600 shrink-0" />}
                          </button>
                        )
                      })}
                    </div>

                    {selectedCategoryIds.length > 0 && (
                      <div className="p-2 border-t border-zinc-100 bg-zinc-50/50 flex items-center justify-between">
                        <span className="text-xs text-zinc-500">
                          {selectedCategoryIds.length} selecionada(s)
                        </span>
                        <Button
                          size="sm"
                          variant="default"
                          className="h-7 text-xs bg-emerald-700 hover:bg-emerald-800"
                          onClick={() => setCategoryPopoverOpen(false)}
                        >
                          Aplicar
                        </Button>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>
              </div>

              {activeTab === 'history' && (
                <div className="space-y-1.5">
                  <Label>Funcionário</Label>
                  <Select value={userId} onValueChange={setUserId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Todos" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="_all_">Todos</SelectItem>
                      {users.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.name || u.email}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {activeTab !== 'cmv' && activeTab !== 'financial' && (
                <>
                  <div className="space-y-1.5">
                    <Label>Área</Label>
                    <Select
                      value={areaId}
                      onValueChange={(val) => {
                        setAreaId(val)
                        setSubareaId('_all_')
                      }}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Todas" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="_all_">Todas</SelectItem>
                        {availableAreas.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            {a.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <Label>Subárea</Label>
                    <Select
                      value={subareaId}
                      onValueChange={setSubareaId}
                      disabled={areaId === '_all_'}
                    >
                      <SelectTrigger>
                        <SelectValue placeholder="Todas" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="_all_">Todas</SelectItem>
                        {availableSubareas.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}

              {activeTab === 'stock-audit' && (
                <div className="space-y-1.5">
                  <Label>Tipo de evento</Label>
                  <Select value={auditEventType} onValueChange={setAuditEventType}>
                    <SelectTrigger>
                      <SelectValue placeholder="Todos" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="_all_">Todos</SelectItem>
                      <SelectItem value="adjustment">Ajuste</SelectItem>
                      <SelectItem value="variation">Variação de contagem</SelectItem>
                      <SelectItem value="event_exit">Saída para evento</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            {/* Chips de categorias selecionadas */}
            {selectedCategoryIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-zinc-100">
                <span className="text-xs text-zinc-500 mr-1">Categorias filtradas:</span>
                {selectedCategoryIds.map((id) => {
                  const cat = categories.find((c) => c.id === id)
                  const name = cat?.name || id
                  return (
                    <Badge
                      key={id}
                      variant="secondary"
                      className="bg-emerald-50 text-emerald-800 border border-emerald-200/80 hover:bg-emerald-100/70 text-xs font-normal pl-2 pr-1 py-0.5 flex items-center gap-1"
                    >
                      <span className="max-w-[160px] truncate">{name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedCategoryIds((prev) => prev.filter((item) => item !== id))
                        }
                        className="rounded-full p-0.5 hover:bg-emerald-200/60 text-emerald-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </Badge>
                  )
                })}
                <button
                  type="button"
                  onClick={() => setSelectedCategoryIds([])}
                  className="text-xs text-zinc-400 hover:text-zinc-600 underline ml-1"
                >
                  Remover todas
                </button>
              </div>
            )}

            {activeTab !== 'cmv' && activeTab !== 'financial' && (
              <div className="flex items-center justify-between gap-4 border-t border-zinc-100 pt-4 mt-2">
                <div className="relative flex-1 max-w-sm">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
                  <Input
                    type="text"
                    placeholder="Buscar por produto..."
                    className="pl-9"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <Button variant="outline" size="sm" onClick={clearFilters}>
                  <FilterX className="h-4 w-4 mr-2" /> Limpar
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* HISTÓRICO TAB */}
        <TabsContent value="history" className="space-y-6">
          <div className="grid grid-cols-1 gap-4">
            <Card className="bg-white shadow-sm border-zinc-200">
              <CardContent className="p-6 flex items-center gap-4">
                <div className="bg-emerald-100 p-3 rounded-full text-emerald-700">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm font-medium text-zinc-500">Total de Registros (Período)</p>
                  <p className="text-3xl font-bold text-zinc-900">{filteredCounts.length}</p>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="bg-white rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
            <div className="hidden md:block overflow-x-auto">
              <Table>
                <TableHeader className="bg-zinc-50">
                  <TableRow>
                    <TableHead>Data/Hora</TableHead>
                    <TableHead>Produto</TableHead>
                    <TableHead>Local</TableHead>
                    <TableHead>Funcionário</TableHead>
                    <TableHead className="text-right">Quantidade Contada</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredCounts.map((count) => {
                    const product = count.expand?.product_id
                    const user = count.expand?.user_id
                    const subarea = count.expand?.subarea_id
                    const area = subarea?.expand?.area_id

                    return (
                      <TableRow key={count.id}>
                        <TableCell className="text-zinc-500 whitespace-nowrap">
                          {format(safeDate(count.created), 'dd/MM/yyyy HH:mm')}
                        </TableCell>
                        <TableCell className="font-medium text-zinc-900">
                          <div className="flex items-center gap-3">
                            {product?.image ? (
                              <div className="w-8 h-8 rounded border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0">
                                <img
                                  src={`${pb.baseUrl}/api/files/products/${product.id}/${product.image}?thumb=100x100`}
                                  alt={product.name}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            ) : (
                              <div className="w-8 h-8 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-center shrink-0">
                                <ImageIcon className="w-4 h-4 text-zinc-300" />
                              </div>
                            )}
                            <div>
                              <InactiveProductMark active={getProductActive(product?.id ?? '')}>
                                {product?.name}
                              </InactiveProductMark>
                              <span className="text-xs text-zinc-500 ml-1">({product?.unit})</span>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-zinc-600">
                          <div className="flex flex-col">
                            <span>{area?.name}</span>
                            <span className="text-xs text-zinc-400">{subarea?.name}</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-zinc-600">{user?.name || user?.email}</TableCell>
                        <TableCell className="text-right font-bold text-emerald-700">
                          {count.counted_quantity}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                  {filteredCounts.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="h-24 text-center text-zinc-500">
                        Nenhum registro encontrado com os filtros atuais.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-zinc-100">
              {filteredCounts.map((count) => {
                const product = count.expand?.product_id
                const user = count.expand?.user_id
                const subarea = count.expand?.subarea_id
                const area = subarea?.expand?.area_id

                return (
                  <div key={count.id} className="p-4 flex flex-col gap-3">
                    <div className="flex justify-between items-start">
                      <div className="flex gap-3 items-center">
                        {product?.image ? (
                          <div className="w-10 h-10 rounded border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0">
                            <img
                              src={`${pb.baseUrl}/api/files/products/${product.id}/${product.image}?thumb=100x100`}
                              alt={product.name}
                              className="w-full h-full object-cover"
                            />
                          </div>
                        ) : (
                          <div className="w-10 h-10 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-center shrink-0">
                            <ImageIcon className="w-5 h-5 text-zinc-300" />
                          </div>
                        )}
                        <div>
                          <h3 className="font-bold text-zinc-900">
                            <InactiveProductMark active={getProductActive(product?.id ?? '')}>
                              {product?.name}
                            </InactiveProductMark>
                          </h3>
                          <p className="text-xs text-zinc-500">
                            {area?.name} • {subarea?.name}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col text-right">
                        <span className="text-zinc-500 text-xs">Qtd. Contada</span>
                        <span className="font-bold text-emerald-700 text-lg">
                          {count.counted_quantity}
                        </span>
                      </div>
                    </div>
                    <div className="flex justify-between items-center text-xs text-zinc-500 mt-1">
                      <span className="flex items-center gap-1">
                        <CalendarIcon className="w-3.5 h-3.5" />{' '}
                        {format(safeDate(count.created), 'dd/MM/yyyy HH:mm')}
                      </span>
                      <span>
                        Por: <span className="font-medium">{user?.name || user?.email}</span>
                      </span>
                    </div>
                  </div>
                )
              })}
              {filteredCounts.length === 0 && (
                <div className="p-8 text-center text-zinc-500">Nenhum registro encontrado.</div>
              )}
            </div>
          </div>
        </TabsContent>

        {/* SUMMARY TAB */}
        <TabsContent value="summary" className="space-y-6">
          {/* SITUAÇÃO 1: SEM FILTRO DE ÁREA (Visão geral do estoque) - Alerta e painel de frescor de contagem */}
          {areaId === '_all_' && (
            <div className="space-y-4">
              {areasNeedingCount.length > 0 ? (
                <div className="p-4 rounded-xl border-2 border-red-200 bg-red-50/70 shadow-sm animate-in fade-in duration-300">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-red-100 text-red-700 shrink-0 mt-0.5">
                      <ShieldAlert className="w-6 h-6 text-red-600" />
                    </div>
                    <div className="flex-1 space-y-2">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <h3 className="text-base font-bold text-red-950 flex items-center gap-2">
                          <span>Alerta de Contagem de Estoque</span>
                          <Badge variant="destructive" className="text-xs font-semibold">
                            {areasNeedingCount.length}{' '}
                            {areasNeedingCount.length === 1 ? 'área pendente' : 'áreas pendentes'}
                          </Badge>
                        </h3>
                        <span className="text-xs text-red-700 font-medium">
                          Regra: contagem obrigatória a cada 7 dias
                        </span>
                      </div>
                      <p className="text-sm text-red-800">
                        As seguintes áreas do restaurante{' '}
                        <strong>NÃO foram contadas nos últimos 7 dias</strong> ou nunca receberam
                        contagem:
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                        {areasNeedingCount.map((item) => (
                          <div
                            key={item.area.id}
                            className="bg-white/90 border border-red-200 rounded-lg p-2.5 flex items-center justify-between text-xs"
                          >
                            <span className="font-semibold text-zinc-900">{item.area.name}</span>
                            <span className="inline-flex items-center gap-1 font-medium text-red-700 bg-red-100/70 px-2 py-0.5 rounded">
                              <Clock className="w-3 h-3 text-red-600" />
                              {item.lastDate
                                ? `Há ${item.daysSince} dias (${format(item.lastDate, 'dd/MM')})`
                                : 'Nunca contada'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/70 shadow-sm flex items-center gap-3">
                  <div className="p-2 rounded-lg bg-emerald-100 text-emerald-800 shrink-0">
                    <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-emerald-950">
                      Todas as áreas foram contadas em menos de 7 dias!
                    </h3>
                    <p className="text-xs text-emerald-800">
                      O estoque de todas as áreas cadastradas está com o frescor de contagem em dia.
                    </p>
                  </div>
                </div>
              )}

              {/* Card de Frescor de Contagem por Área */}
              <Card className="border-zinc-200 shadow-sm bg-white">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <CardTitle className="text-base font-serif flex items-center gap-2">
                      <Clock className="w-4 h-4 text-emerald-800" />
                      Frescor de Contagem por Área
                    </CardTitle>
                    <span className="text-xs text-zinc-500">
                      Meta: todas as áreas contadas em menos de 7 dias
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="pt-0">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {areaFreshnessStatus.map((item) => (
                      <div
                        key={item.area.id}
                        className={cn(
                          'p-3 rounded-lg border text-sm flex items-center justify-between transition-colors',
                          item.isFresh
                            ? 'border-emerald-200 bg-emerald-50/40 text-emerald-950'
                            : 'border-red-200 bg-red-50/40 text-red-950',
                        )}
                      >
                        <div className="flex flex-col">
                          <span className="font-semibold text-zinc-900">{item.area.name}</span>
                          <span className="text-xs text-zinc-500">
                            {item.lastDate
                              ? `Última: ${format(item.lastDate, 'dd/MM/yyyy HH:mm')}`
                              : 'Nenhuma contagem registrada'}
                          </span>
                        </div>
                        <Badge
                          variant="outline"
                          className={cn(
                            'text-xs font-semibold shrink-0 ml-2',
                            item.isFresh
                              ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                              : 'border-red-300 bg-red-100 text-red-700',
                          )}
                        >
                          {item.label}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Destaque contextual quando área + subárea estão selecionadas */}
          {isSpecificAreaAndSubarea && (
            <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/60 flex items-center justify-between flex-wrap gap-2 text-xs text-emerald-950">
              <span className="font-medium">
                Visualizando rastreabilidade de contagem em{' '}
                <strong>
                  {areas.find((a) => a.id === areaId)?.name} •{' '}
                  {subareas.find((s) => s.id === subareaId)?.name}
                </strong>
                . Abaixo você confere <strong>quem contou</strong> com{' '}
                <strong>dia e horário exatos</strong> de cada produto.
              </span>
              <Badge
                variant="outline"
                className="border-emerald-300 bg-emerald-100 text-emerald-800"
              >
                Área + Subárea Ativas
              </Badge>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-sm font-medium text-zinc-600">Ordenar por:</span>
              <Badge variant="secondary" className="text-xs">
                {sortField === 'count'
                  ? 'Ordem de contagem'
                  : sortField === 'name'
                    ? 'Alfabética'
                    : sortField === 'category'
                      ? 'Categoria'
                      : sortField === 'value'
                        ? 'Valor em estoque'
                        : 'Quantidade'}
              </Badge>
              <Select
                value={sortField}
                onValueChange={(v: 'count' | 'name' | 'category' | 'quantity' | 'value') =>
                  setSortField(v)
                }
              >
                <SelectTrigger className="w-[180px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="count">Ordem de contagem</SelectItem>
                  <SelectItem value="name">Alfabética</SelectItem>
                  <SelectItem value="category">Categoria</SelectItem>
                  <SelectItem value="quantity">Quantidade</SelectItem>
                  <SelectItem value="value">Valor em estoque</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                className={cn(
                  'gap-1.5 transition-opacity',
                  sortField !== 'quantity' && sortField !== 'value' && 'opacity-60',
                )}
              >
                {sortDirection === 'asc' ? (
                  <ArrowUp className="w-4 h-4" />
                ) : (
                  <ArrowDown className="w-4 h-4" />
                )}
                {sortDirection === 'asc' ? 'Crescente' : 'Decrescente'}
              </Button>
            </div>
            <span className="text-sm text-zinc-500">{summaryByProduct.length} produtos</span>
          </div>
          {/* Card de KPI: Totais do Estoque Atual (Reativo aos Filtros) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="border-zinc-200 bg-white shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  Valor Total em Estoque
                </CardTitle>
                <div className="p-2 bg-emerald-50 text-emerald-700 rounded-lg">
                  <DollarSign className="w-4 h-4" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-serif text-emerald-900">
                  {formatCurrency(summaryStockTotals.totalValue)}
                </div>
                <p className="text-xs text-zinc-500 mt-1">Baseado no preço unitário cadastrado</p>
              </CardContent>
            </Card>

            <Card className="border-zinc-200 bg-white shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  Unidades Físicas
                </CardTitle>
                <div className="p-2 bg-blue-50 text-blue-700 rounded-lg">
                  <Layers className="w-4 h-4" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-serif text-zinc-900">
                  {summaryStockTotals.totalUnits.toLocaleString('pt-BR', {
                    maximumFractionDigits: 2,
                  })}
                </div>
                <p className="text-xs text-zinc-500 mt-1">Soma dos volumes nas áreas filtradas</p>
              </CardContent>
            </Card>

            <Card className="border-zinc-200 bg-white shadow-sm">
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-xs font-semibold text-zinc-500 uppercase tracking-wider">
                  Total de Itens Filtrados
                </CardTitle>
                <div className="p-2 bg-purple-50 text-purple-700 rounded-lg">
                  <Package className="w-4 h-4" />
                </div>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold font-serif text-zinc-900">
                  {summaryStockTotals.productCount}{' '}
                  <span className="text-sm font-normal text-zinc-500">
                    {summaryStockTotals.productCount === 1 ? 'produto' : 'produtos'}
                  </span>
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  Produtos que atendem aos filtros atuais
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="bg-white rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-zinc-50">
                  <TableRow>
                    <TableHead>Produto</TableHead>
                    <TableHead>Categoria</TableHead>
                    <TableHead className="text-right">Quantidade Total</TableHead>
                    <TableHead className="text-right">Valor em Estoque</TableHead>
                    {/* SITUAÇÃO 2: Com área + subárea selecionadas, exibir quem fez a contagem com dia e horário */}
                    {isSpecificAreaAndSubarea ? (
                      <TableHead>Última Contagem nesta Subárea (Quem / Dia / Hora)</TableHead>
                    ) : (
                      <>
                        <TableHead>Última Contagem</TableHead>
                        <TableHead>Responsável</TableHead>
                      </>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {summaryByProduct.map((item: any) => {
                    const lc = item.latestCount
                    const userName =
                      lc?.expand?.user_id?.name ||
                      lc?.expand?.user_id?.email?.split('@')[0] ||
                      'Usuário'

                    return (
                      <TableRow
                        key={item.id}
                        className="cursor-pointer hover:bg-zinc-50"
                        onClick={() => setSelectedProduct(item)}
                      >
                        <TableCell className="font-medium text-zinc-900">
                          <div className="flex items-center gap-3">
                            {item.image ? (
                              <div className="w-8 h-8 rounded border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0">
                                <img
                                  src={`${pb.baseUrl}/api/files/products/${item.id}/${item.image}?thumb=100x100`}
                                  alt={item.name}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                            ) : (
                              <div className="w-8 h-8 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-center shrink-0">
                                <ImageIcon className="w-4 h-4 text-zinc-300" />
                              </div>
                            )}
                            <div>
                              <InactiveProductMark active={getProductActive(item.id)}>
                                {item.name}
                              </InactiveProductMark>
                              <span className="text-xs text-zinc-500 ml-1">({item.unit})</span>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-zinc-600">
                          <Badge variant="outline" className="text-xs">
                            {item.category}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-bold text-emerald-700">
                          {item.total}
                        </TableCell>
                        <TableCell className="text-right font-semibold text-emerald-900 whitespace-nowrap">
                          {item.price ? (
                            formatCurrency(item.stockValue)
                          ) : (
                            <span className="text-zinc-400" title="Produto sem preço cadastrado">
                              —
                            </span>
                          )}
                        </TableCell>

                        {/* SITUAÇÃO 2: Formatação exigida "Contado por Fabia em 12/06/2025 às 14:32" */}
                        {isSpecificAreaAndSubarea ? (
                          <TableCell className="text-zinc-700 text-sm">
                            {lc ? (
                              <span className="inline-flex items-center gap-1.5 flex-wrap">
                                <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                <span>
                                  Contado por <strong className="text-zinc-900">{userName}</strong>{' '}
                                  em {format(safeDate(lc.created), "dd/MM/yyyy 'às' HH:mm")}
                                </span>
                              </span>
                            ) : (
                              <span className="text-zinc-400">Sem contagem nesta subárea</span>
                            )}
                          </TableCell>
                        ) : (
                          <>
                            <TableCell className="text-zinc-600 whitespace-nowrap text-sm">
                              {lc ? (
                                format(safeDate(lc.created), 'dd/MM/yyyy HH:mm')
                              ) : (
                                <span className="text-zinc-400">Sem contagem</span>
                              )}
                            </TableCell>
                            <TableCell className="text-zinc-600 text-sm">
                              {lc ? userName : <span className="text-zinc-400">-</span>}
                            </TableCell>
                          </>
                        )}
                      </TableRow>
                    )
                  })}
                  {summaryByProduct.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={isSpecificAreaAndSubarea ? 5 : 6}
                        className="h-24 text-center text-zinc-500"
                      >
                        Nenhum produto encontrado.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </TabsContent>

        {/* SHOPPING LIST TAB */}
        <TabsContent value="shopping" className="space-y-6">
          <div className="bg-white rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-zinc-50">
                  <TableRow>
                    <TableHead>Produto</TableHead>
                    <TableHead>Categoria</TableHead>
                    <TableHead className="text-right">Estoque Mínimo</TableHead>
                    <TableHead className="text-right">Estoque Atual</TableHead>
                    <TableHead className="text-right text-red-600 font-bold">
                      Comprar / Produzir
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shoppingList.map((item: any) => (
                    <TableRow key={item.product.id}>
                      <TableCell className="font-medium text-zinc-900">
                        <div className="flex items-center gap-3">
                          {item.product.image ? (
                            <div className="w-8 h-8 rounded border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0">
                              <img
                                src={`${pb.baseUrl}/api/files/products/${item.product.id}/${item.product.image}?thumb=100x100`}
                                alt={item.product.name}
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ) : (
                            <div className="w-8 h-8 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-center shrink-0">
                              <ImageIcon className="w-4 h-4 text-zinc-300" />
                            </div>
                          )}
                          <div>
                            <InactiveProductMark active={item.product.active}>
                              {item.product.name}
                            </InactiveProductMark>
                            <span className="text-xs text-zinc-500 ml-1">
                              ({item.product.unit})
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {getCategoryName(item.product.category_id)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-zinc-600">
                        {item.product.min_stock || 0}{' '}
                        <span className="text-xs font-normal text-zinc-400">
                          {item.product.unit}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {item.total}{' '}
                        <span className="text-xs font-normal text-zinc-400">
                          {item.product.unit}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-bold text-red-600">
                        +{item.need}{' '}
                        <span className="text-xs font-normal opacity-80">{item.product.unit}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                  {shoppingList.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="h-24 text-center text-zinc-500">
                        Todos os produtos estão acima do estoque mínimo.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </TabsContent>

        {/* TRENDS TAB */}
        <TabsContent value="trends" className="space-y-6">
          <Card className="shadow-sm border-zinc-200 bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-lg font-serif">Consumo Total ao Longo do Tempo</CardTitle>
            </CardHeader>
            <CardContent>
              {consumptionData.chartData.length > 0 ? (
                <ChartContainer
                  config={{ consumption: { label: 'Consumo', color: 'hsl(var(--primary))' } }}
                  className="h-[250px] w-full"
                >
                  <BarChart data={consumptionData.chartData}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="date" tickLine={false} tickMargin={10} axisLine={false} />
                    <YAxis tickLine={false} axisLine={false} width={40} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    <Bar
                      dataKey="consumption"
                      fill="var(--color-consumption)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={50}
                    />
                  </BarChart>
                </ChartContainer>
              ) : (
                <div className="h-[250px] flex items-center justify-center text-zinc-500 text-sm">
                  Nenhum dado de consumo para o período e filtros selecionados.
                </div>
              )}
            </CardContent>
          </Card>

          <div className="bg-white rounded-lg border border-zinc-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader className="bg-zinc-50">
                  <TableRow>
                    <TableHead>Produto</TableHead>
                    <TableHead>Categoria</TableHead>
                    <TableHead className="text-right">Total Consumido</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {consumptionData.list.map((item: any) => (
                    <TableRow key={item.product.id}>
                      <TableCell className="font-medium text-zinc-900">
                        <div className="flex items-center gap-3">
                          {item.product.image ? (
                            <div className="w-8 h-8 rounded border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0">
                              <img
                                src={`${pb.baseUrl}/api/files/products/${item.product.id}/${item.product.image}?thumb=100x100`}
                                alt={item.product.name}
                                className="w-full h-full object-cover"
                              />
                            </div>
                          ) : (
                            <div className="w-8 h-8 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-center shrink-0">
                              <ImageIcon className="w-4 h-4 text-zinc-300" />
                            </div>
                          )}
                          <div>
                            <InactiveProductMark active={item.product.active}>
                              {item.product.name}
                            </InactiveProductMark>
                            <span className="text-xs text-zinc-500 ml-1">
                              ({item.product.unit})
                            </span>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-xs">
                          {getCategoryName(item.product.category_id)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-bold text-emerald-700">
                        {item.consumed}{' '}
                        <span className="text-xs font-normal text-zinc-500">
                          {item.product.unit}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                  {consumptionData.list.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={3} className="h-24 text-center text-zinc-500">
                        Nenhum consumo registrado.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* SPENDING BY PRODUCT BLOCK */}
          <Card className="shadow-sm border-zinc-200 bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-lg font-serif flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-emerald-700" />
                Valor Consumido por Produto
              </CardTitle>
            </CardHeader>
            <CardContent>
              {spendingByProduct.length > 0 ? (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader className="bg-zinc-50">
                      <TableRow>
                        <TableHead>Produto</TableHead>
                        <TableHead>Categoria</TableHead>
                        <TableHead className="text-right">Qtd. Consumida</TableHead>
                        <TableHead className="text-right">Preço Efetivo</TableHead>
                        <TableHead className="text-right">Valor Consumido</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {spendingByProduct.map((item) => (
                        <TableRow key={item.product.id}>
                          <TableCell className="font-medium text-zinc-900">
                            <div className="flex items-center gap-3">
                              {item.product.image ? (
                                <div className="w-8 h-8 rounded border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0">
                                  <img
                                    src={`${pb.baseUrl}/api/files/products/${item.product.id}/${item.product.image}?thumb=100x100`}
                                    alt={item.product.name}
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                              ) : (
                                <div className="w-8 h-8 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-center shrink-0">
                                  <ImageIcon className="w-4 h-4 text-zinc-300" />
                                </div>
                              )}
                              <div>
                                <InactiveProductMark active={item.product.active}>
                                  {item.product.name}
                                </InactiveProductMark>
                                <span className="text-xs text-zinc-500 ml-1">
                                  ({item.product.unit})
                                </span>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-xs">
                              {getCategoryName(item.product.category_id)}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right font-medium text-zinc-700">
                            {item.consumedQuantity}{' '}
                            <span className="text-xs font-normal text-zinc-400">
                              {item.product.unit}
                            </span>
                          </TableCell>
                          <TableCell className="text-right text-zinc-700">
                            {formatCurrency(item.effectivePrice)}
                          </TableCell>
                          <TableCell className="text-right font-bold text-emerald-700">
                            {formatCurrency(item.consumedValue)}
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-zinc-50 border-t-2 border-zinc-200">
                        <TableCell colSpan={4} className="font-bold text-zinc-900 text-right">
                          Total Geral
                        </TableCell>
                        <TableCell className="text-right font-bold text-emerald-800 text-base">
                          {formatCurrency(
                            spendingByProduct.reduce((sum, item) => sum + item.consumedValue, 0),
                          )}
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="h-32 flex items-center justify-center text-zinc-500 text-sm">
                  Nenhum consumo registrado no período selecionado.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* PRICES TAB */}
        <TabsContent value="prices" className="space-y-6">
          <Card className="shadow-sm border-zinc-200 bg-white">
            <CardHeader className="pb-2">
              <CardTitle className="text-lg font-serif">Relatório Evolutivo de Preços</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="mb-4 space-y-3">
                <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
                  <div className="flex-1 space-y-1.5">
                    <Label>Buscar produto</Label>
                    <div className="relative">
                      <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" />
                      <Input
                        type="text"
                        placeholder="Buscar por nome do produto..."
                        className="pl-9"
                        value={priceSearchQuery}
                        onChange={(e) => setPriceSearchQuery(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Categoria de custo</Label>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          variant="outline"
                          role="combobox"
                          className="w-full sm:w-[280px] justify-between font-normal"
                        >
                          <span className="flex items-center gap-2 truncate">
                            <Layers className="h-4 w-4 shrink-0 text-zinc-400" />
                            {selectedCostCategories.length === 0
                              ? 'Todas as categorias'
                              : selectedCostCategories.length === 1
                                ? selectedCostCategories[0]
                                : `${selectedCostCategories.length} categorias`}
                          </span>
                          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-[280px] p-0" align="start">
                        <div className="p-1">
                          <button
                            type="button"
                            onClick={() => setSelectedCostCategories([])}
                            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm cursor-pointer hover:bg-zinc-100"
                          >
                            <Checkbox checked={selectedCostCategories.length === 0} />
                            Todas as categorias
                          </button>
                          {COST_CATEGORIES.map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => {
                                setSelectedCostCategories((prev) =>
                                  prev.includes(cat)
                                    ? prev.filter((c) => c !== cat)
                                    : [...prev, cat],
                                )
                              }}
                              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-sm cursor-pointer hover:bg-zinc-100"
                            >
                              <Checkbox checked={selectedCostCategories.includes(cat)} />
                              {cat}
                            </button>
                          ))}
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>

                <div>
                  <Label className="mb-2 block">Selecionar Produtos</Label>
                  <div className="max-h-40 overflow-y-auto border border-zinc-200 rounded-md p-3 space-y-2 bg-zinc-50/50">
                    {(() => {
                      const filteredProducts = products.filter((p) => {
                        if (
                          priceSearchQuery &&
                          !p.name.toLowerCase().includes(priceSearchQuery.toLowerCase())
                        )
                          return false
                        if (
                          selectedCostCategories.length > 0 &&
                          !selectedCostCategories.includes(p.cost_category || 'CMV')
                        )
                          return false
                        if (
                          selectedCategoryIds.length > 0 &&
                          (!p.category_id || !selectedCategoryIds.includes(p.category_id))
                        )
                          return false
                        return true
                      })
                      if (filteredProducts.length === 0) {
                        return (
                          <p className="text-sm text-zinc-500 text-center py-2">
                            Nenhum produto encontrado com os filtros atuais.
                          </p>
                        )
                      }
                      return filteredProducts.map((p) => (
                        <label
                          key={p.id}
                          className="flex items-center gap-2 text-sm cursor-pointer hover:text-emerald-700"
                        >
                          <Checkbox
                            checked={selectedPriceProducts.includes(p.id)}
                            onCheckedChange={(checked) => {
                              if (checked === true) {
                                setSelectedPriceProducts((prev) => [...prev, p.id])
                              } else {
                                setSelectedPriceProducts((prev) => prev.filter((id) => id !== p.id))
                              }
                            }}
                          />
                          <span
                            className={cn(
                              'flex-1',
                              p.active === false && 'text-zinc-600 line-through',
                            )}
                          >
                            {p.name}
                            {p.active === false && (
                              <span className="ml-1.5 text-[10px] uppercase text-zinc-500">
                                (inativo)
                              </span>
                            )}
                          </span>
                        </label>
                      ))
                    })()}
                  </div>
                  {selectedPriceProducts.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mt-2 text-xs text-zinc-500"
                      onClick={() => setSelectedPriceProducts([])}
                    >
                      Limpar seleção
                    </Button>
                  )}
                </div>
              </div>

              {priceEvolutionData.chartData.length > 0 ? (
                <ChartContainer
                  config={Object.fromEntries(
                    priceEvolutionData.chartProducts.map((p, i) => [
                      p.name,
                      { label: p.name, color: `hsl(${(i * 60) % 360}, 70%, 50%)` },
                    ]),
                  )}
                  className="h-[300px] w-full"
                >
                  <LineChart data={priceEvolutionData.chartData}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis dataKey="display" tickLine={false} tickMargin={10} axisLine={false} />
                    <YAxis tickLine={false} axisLine={false} width={60} />
                    <ChartTooltip content={<ChartTooltipContent />} />
                    {priceEvolutionData.chartProducts.map((p, i) => (
                      <Line
                        key={p.id}
                        type="monotone"
                        dataKey={p.name}
                        stroke={`hsl(${(i * 60) % 360}, 70%, 50%)`}
                        strokeWidth={2}
                        dot={{ r: 4 }}
                      />
                    ))}
                  </LineChart>
                </ChartContainer>
              ) : (
                <div className="h-[300px] flex items-center justify-center text-zinc-500 text-sm">
                  Selecione produtos e um período para visualizar a evolução de preços.
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="cmv">
          <CmvReport
            selectedCategoryIds={selectedCategoryIds}
            categories={categories}
            onPeriodChange={handleCountsPeriodChange}
          />
        </TabsContent>

        <TabsContent value="financial">
          <FinancialDashboard
            selectedCategoryIds={selectedCategoryIds}
            onPeriodChange={handleCountsPeriodChange}
          />
        </TabsContent>

        <TabsContent value="adjustments">
          <AdjustmentsReport startDate={startDate} endDate={endDate} />
        </TabsContent>

        <TabsContent value="price-staleness">
          <PriceStalenessReport
            products={products}
            priceHistory={priceHistory}
            priceHistoryLoading={priceHistoryLoading}
            categories={categories}
            selectedCategoryIds={selectedCategoryIds}
          />
        </TabsContent>

        <TabsContent value="stock-audit">
          <StockAuditReport
            startDate={startDate}
            endDate={endDate}
            searchQuery={searchQuery}
            areaId={areaId}
            subareaId={subareaId}
            eventType={auditEventType}
          />
        </TabsContent>
      </Tabs>

      {/* PRODUCT BREAKDOWN MODAL */}
      <Dialog open={!!selectedProduct} onOpenChange={(open) => !open && setSelectedProduct(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-3">
              {selectedProduct?.image ? (
                <div className="w-10 h-10 rounded border border-zinc-200 overflow-hidden bg-zinc-50 shrink-0">
                  <img
                    src={`${pb.baseUrl}/api/files/products/${selectedProduct.id}/${selectedProduct.image}?thumb=100x100`}
                    alt={selectedProduct.name}
                    className="w-full h-full object-cover"
                  />
                </div>
              ) : (
                <div className="w-10 h-10 rounded border border-zinc-200 bg-zinc-50 flex items-center justify-center shrink-0">
                  <ImageIcon className="w-5 h-5 text-zinc-300" />
                </div>
              )}
              <InactiveProductMark active={getProductActive(selectedProduct?.id ?? '')}>
                {selectedProduct?.name ?? 'Produto removido'}
              </InactiveProductMark>
            </DialogTitle>
            <DialogDescription>Distribuição de estoque por subárea</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {selectedProduct?.breakdown?.length === 0 && !selectedProduct?.currentStockInfo ? (
              <p className="text-sm text-zinc-500 text-center py-4">
                Este produto não possui estoque visível com os filtros atuais.
              </p>
            ) : (
              <>
                <div className="rounded-md border border-zinc-200 overflow-hidden">
                  <Table>
                    <TableHeader className="bg-zinc-50">
                      <TableRow>
                        <TableHead>Local</TableHead>
                        <TableHead className="text-right">Quantidade</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedProduct?.breakdown.map((b: any, i: number) => (
                        <TableRow key={i}>
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="font-medium text-zinc-900">{b.area}</span>
                              <span className="text-xs text-zinc-500">{b.subarea}</span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            {b.quantity}{' '}
                            <span className="text-xs text-zinc-500 font-normal">
                              {selectedProduct?.unit}
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}

                      {/* O ajuste é por PRODUTO (retificação da contagem), não de
                          uma subárea: aparece como linha própria para que a soma
                          bata com o total do Estoque Atual. */}
                      {!!selectedProduct?.adjustmentDelta && (
                        <TableRow className="bg-amber-50/60">
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="font-medium text-amber-800 inline-flex items-center gap-1.5">
                                <SlidersHorizontal className="w-3.5 h-3.5" />
                                Ajuste de contagem
                              </span>
                              <span className="text-xs text-amber-700">
                                {selectedProduct.currentStockInfo?.latestAdjustment
                                  ? `Retificação de ${format(
                                      safeDate(
                                        selectedProduct.currentStockInfo.latestAdjustment.created,
                                      ),
                                      'dd/MM/yyyy HH:mm',
                                    )}`
                                  : 'Retificação do total contado'}
                                {' · '}
                                {selectedProduct.currentStockInfo?.latestAdjustment
                                  ?.original_quantity != null
                                  ? `${selectedProduct.currentStockInfo.latestAdjustment.original_quantity} → ${selectedProduct.currentStockInfo.latestAdjustment.new_quantity}`
                                  : ''}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-medium text-amber-800">
                            {selectedProduct.adjustmentDelta > 0 ? '+' : ''}
                            {selectedProduct.adjustmentDelta}{' '}
                            <span className="text-xs font-normal">{selectedProduct?.unit}</span>
                          </TableCell>
                        </TableRow>
                      )}

                      {/* Saída para evento também é retroativa (não pertence a
                          uma subárea): linha própria, sempre negativa. */}
                      {!!selectedProduct?.eventExitsTotal && (
                        <TableRow className="bg-rose-50/60">
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="font-medium text-rose-800 inline-flex items-center gap-1.5">
                                <Package className="w-3.5 h-3.5" />
                                Saída para evento
                              </span>
                              <span className="text-xs text-rose-700">
                                Retirada retroativa do total contado
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-medium text-rose-800">
                            −{selectedProduct.eventExitsTotal}{' '}
                            <span className="text-xs font-normal">{selectedProduct?.unit}</span>
                          </TableCell>
                        </TableRow>
                      )}

                      {/* TOTAL: igual ao Estoque Atual da linha do produto */}
                      <TableRow className="bg-zinc-100/80 font-semibold">
                        <TableCell>Total (Estoque Atual)</TableCell>
                        <TableCell className="text-right font-bold text-emerald-700">
                          {selectedProduct?.total}{' '}
                          <span className="text-xs font-normal text-zinc-500">
                            {selectedProduct?.unit}
                          </span>
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>
                {selectedProduct?.breakdownTotal !== selectedProduct?.total && (
                  <p className="text-xs text-zinc-500">
                    Níveis gravados somam {selectedProduct?.breakdownTotal}; o restante vem do
                    ajuste de contagem e das saídas para evento, listados acima.
                  </p>
                )}
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* EXPORT MODAL */}
      <Dialog open={exportModalOpen} onOpenChange={setExportModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Exportar Relatório</DialogTitle>
            <DialogDescription>
              Exporta os dados atualmente visíveis na aba ativa (respeitando os filtros aplicados).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-1.5">
              <Label>Formato</Label>
              <Select
                value={exportFormat}
                onValueChange={(val: 'csv' | 'pdf') => setExportFormat(val)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione o formato" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pdf">PDF (Impressão)</SelectItem>
                  <SelectItem value="csv">Excel / CSV</SelectItem>
                  <SelectItem value="doc">Word (.doc)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setExportModalOpen(false)}>
              Cancelar
            </Button>
            <Button onClick={handleExport}>
              <Download className="w-4 h-4 mr-2" /> Exportar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
