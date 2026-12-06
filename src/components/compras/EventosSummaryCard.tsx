import { Card, CardContent } from '@/components/ui/card'
import { PartyPopper } from 'lucide-react'
import { EventPurchasesSummary } from '@/lib/eventos-purchases'

const formatCurrency = (v: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v)

const formatQtd = (n: number) =>
  n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 4 })

/**
 * Resumo da categoria Eventos exibido na aba Compras quando o filtro de
 * categoria está em "Eventos": total gasto no período filtrado + quantidade
 * e valor por produto.
 */
export function EventosSummaryCard({ summary }: { summary: EventPurchasesSummary }) {
  return (
    <Card className="border-emerald-200 bg-emerald-50/50 shadow-sm">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center gap-2">
          <PartyPopper className="w-4 h-4 text-emerald-700" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-emerald-900">
            Resumo Eventos (período filtrado)
          </h3>
        </div>

        <div className="flex flex-wrap gap-4 text-sm">
          <div>
            <span className="text-xs text-zinc-500 block">Total gasto</span>
            <span className="font-bold text-emerald-800 text-base">
              {formatCurrency(summary.totalAmount)}
            </span>
          </div>
          <div>
            <span className="text-xs text-zinc-500 block">Lançamentos</span>
            <span className="font-bold text-zinc-900 text-base">{summary.totalLines}</span>
          </div>
        </div>

        {summary.rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-emerald-200 text-left text-xs text-zinc-500">
                  <th className="py-1.5 pr-4 font-medium">Produto</th>
                  <th className="py-1.5 pr-4 font-medium text-right">Quantidade</th>
                  <th className="py-1.5 font-medium text-right">Valor (R$)</th>
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((row) => (
                  <tr key={row.productId} className="border-b border-emerald-100/60 last:border-0">
                    <td className="py-1.5 pr-4 font-medium text-zinc-900">
                      {row.name} <span className="text-xs text-zinc-400">({row.unit})</span>
                    </td>
                    <td className="py-1.5 pr-4 text-right text-zinc-700">
                      {formatQtd(row.quantity)}
                    </td>
                    <td className="py-1.5 text-right text-zinc-700">
                      {formatCurrency(row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
