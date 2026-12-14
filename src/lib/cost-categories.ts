/**
 * Tipos de categoria de despesa (campo `cost_category` de `compras` e
 * `products`). Fonte única para o filtro "Tipo de Despesa" da aba CMV
 * (CmvReport) e para o Painel Financeiro (FinancialDashboard).
 */
export const COST_CATEGORIES = [
  'CMV',
  'Manutenção predial',
  'Utensílios',
  'Alimentação de funcionários',
  'Limpeza',
  'Descartáveis',
  'Decoração',
  'Operacional',
  'Eventos',
] as const

export type CostCategoryType = (typeof COST_CATEGORIES)[number]
