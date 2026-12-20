/**
 * Datas PURAS de calendário (faturamento, período, compra): o que o usuário
 * digita como 06/12 tem que ser gravado, lido, comparado e reexibido como
 * 06/12 — sem deslocar um dia por fuso (o navegador aqui roda em UTC−3 e o
 * PocketBase grava/lê timestamps em UTC com sufixo Z).
 *
 * Regra única do projeto: a data nunca vira `new Date('yyyy-MM-dd')` nem
 * `toISOString()` — o primeiro interpreta a string como meia-noite UTC e o
 * segundo, formatado de volta em fuso local, devolve o dia anterior. A data viaja
 * como string `yyyy-MM-dd` e só é comparada por seus marcadores de dia UTC.
 */

const MS_IN_DAY = 86_400_000

/** Marcador de meia-noite UTC do dia `yyyy-MM-dd`. */
export const dayStartMarker = (ymd: string): Date => {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

/** Marcador de 23:59:59.999 UTC do dia `yyyy-MM-dd` (fim inclusivo do dia). */
export const dayEndMarker = (ymd: string): Date => {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + MS_IN_DAY - 1)
}

/** Parte data de qualquer valor de data vindo do banco ('yyyy-MM-dd ...' | ISO) como `yyyy-MM-dd` puro. */
export const toDateOnly = (value: string): string => String(value).split(' ')[0].split('T')[0]

/** Converte um Date (marco de dia UTC, ex. de um input type=date) de volta para `yyyy-MM-dd`. */
export const dateToYmd = (d: Date): string => {
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Hoje, como `yyyy-MM-dd` puro (dia de parede, independente do fuso do servidor). */
export const todayYmd = (): string => {
  const now = new Date()
  return dateToYmd(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())))
}

/** O dia `yyyy-MM-dd` cai dentro do intervalo [startYmd, endYmd] (inclusivo, calendário puro)? */
export const isYmdInRange = (ymd: string, startYmd: string, endYmd: string): boolean =>
  ymd >= startYmd && ymd <= endYmd
