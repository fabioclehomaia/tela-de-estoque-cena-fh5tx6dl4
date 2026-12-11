// Backfill: o cadastro do produto (products.price) passa a refletir o PREÇO
// UNITÁRIO DA ÚLTIMA COMPRA vinculada (regra "Última compra" escolhida pelo
// usuário), no lugar da média ponderada de todo o histórico que vigorava antes.
//
// Regras:
// - Ordena as compras de cada produto por `date` (data da compra) desc, e em
//   caso de empate pelo `created` mais recente.
// - Ignora compras com preço 0 (price = 0 não é um preço praticado).
// - Compras avulsas (sem product_id) não têm efeito: só produtos COM compra
//   vinculada são tocados; produtos sem compra ficam intocados.
// - Idempotente: rodar de novo não muda nada (o valor já é o da última compra).
// - No-op em base vazia (sem registros não há nada a atualizar).
//
// Reescrita em SQL puro: um único UPDATE correlacionado, sem loop registro a
// registro — seguro para qualquer volume e para re-execução.
migrate(
  (app) => {
    const result = app
      .db()
      .newQuery(
        `
      UPDATE products
      SET price = (
        SELECT c.price
        FROM compras c
        WHERE c.product_id = products.id
          AND c.price IS NOT NULL
          AND c.price != 0
        ORDER BY c.date DESC, c.created DESC
        LIMIT 1
      )
      WHERE (
        SELECT c2.price
        FROM compras c2
        WHERE c2.product_id = products.id
          AND c2.price IS NOT NULL
          AND c2.price != 0
        ORDER BY c2.date DESC, c2.created DESC
        LIMIT 1
      ) IS NOT NULL
        AND products.price IS NOT (
          SELECT c3.price
          FROM compras c3
          WHERE c3.product_id = products.id
            AND c3.price IS NOT NULL
            AND c3.price != 0
          ORDER BY c3.date DESC, c3.created DESC
          LIMIT 1
        )
    `,
      )
      .execute()

    console.log('0039_backfill_last_purchase_price: produtos atualizados =', result)
  },
  (app) => {
    // Revert não é possível sem guardar os preços antigos — a média ponderada
    // anterior não pode ser recalculada de forma confiável. Intencionalmente
    // vazio: o backfill só realinha o cadastro à última compra real.
  },
)
