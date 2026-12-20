import pb from '@/lib/pocketbase/client'
import { toDateOnly, dateToYmd } from '@/lib/pure-date'

export interface Faturamento {
  id: string
  period_start: string
  period_end: string
  value: number
  created: string
  updated: string
}

/**
 * Datas do faturamento são DATA PURA de calendário (sem hora/fuso): o
 * `yyyy-MM-dd` que o usuário digita é o que volta. O PocketBase guarda o campo
 * date como timestamp UTC; para o dia não deslocar (06/12 virando 07/12 ao
 * reexibir, com o navegador em UTC−3), o valor sai já ancorado em UTC
 * (yyyy-MM-dd 00:00:00.000Z) na gravação e volta normalizado para `yyyy-MM-dd`
 * na leitura — o CMV e a tela de edição comparam dia exato, sem conversão de fuso.
 */
const toUtcMidnight = (ymd: string): string => `${ymd} 00:00:00.000Z`

export const getFaturamentos = async (): Promise<Faturamento[]> => {
  const rows = await pb.collection('faturamento').getFullList<Faturamento>({
    sort: '-period_start',
  })
  return rows.map((f) => ({
    ...f,
    period_start: f.period_start ? toDateOnly(f.period_start) : f.period_start,
    period_end: f.period_end ? toDateOnly(f.period_end) : f.period_end,
  }))
}

export const createFaturamento = (
  data: Pick<Faturamento, 'period_start' | 'period_end' | 'value'>,
) =>
  pb.collection('faturamento').create<Faturamento>({
    ...data,
    period_start: toUtcMidnight(toDateOnly(data.period_start)),
    period_end: toUtcMidnight(toDateOnly(data.period_end)),
  })

export const updateFaturamento = (
  id: string,
  data: Partial<Pick<Faturamento, 'period_start' | 'period_end' | 'value'>>,
) => {
  const payload: Record<string, unknown> = { ...data }
  if (data.period_start !== undefined)
    payload.period_start = toUtcMidnight(toDateOnly(data.period_start))
  if (data.period_end !== undefined) payload.period_end = toUtcMidnight(toDateOnly(data.period_end))
  return pb.collection('faturamento').update<Faturamento>(id, payload)
}

export const deleteFaturamento = (id: string) => pb.collection('faturamento').delete(id)

export { dateToYmd }
