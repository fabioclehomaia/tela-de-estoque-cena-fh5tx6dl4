/**
 * Categoria de compras "Eventos" (fica fora do CMV e da média ponderada) e
 * coleção de saídas de estoque para evento (retirada simples, sem devolução).
 * A createRule segue a filosofia da 0035: apenas "@request.auth.id != ''" —
 * NÃO reintroduzir comparações @request.body.* nela.
 */
migrate(
  (app) => {
    const compras = app.findCollectionByNameOrId('compras')
    const costField = compras.fields.getByName('cost_category')
    if (costField && !costField.values.includes('Eventos')) {
      costField.values = [...costField.values, 'Eventos']
      app.save(compras)
    }

    const collection = new Collection({
      name: 'event_stock_exits',
      type: 'base',
      listRule: "@request.auth.id != ''",
      viewRule: "@request.auth.id != ''",
      createRule: "@request.auth.id != ''",
      updateRule: null,
      deleteRule: null,
      fields: [
        { name: 'event_name', type: 'text', required: true, max: 200 },
        { name: 'event_date', type: 'date', required: true },
        {
          name: 'product',
          type: 'relation',
          required: true,
          collectionId: app.findCollectionByNameOrId('products').id,
          maxSelect: 1,
        },
        { name: 'quantity', type: 'number', required: true, onlyInt: false },
        // Preço unitário do produto NO MOMENTO da saída (snapshot).
        { name: 'unit_price', type: 'number', required: false, onlyInt: false },
        { name: 'total_value', type: 'number', required: false, onlyInt: false },
        {
          name: 'created_by',
          type: 'relation',
          required: false,
          collectionId: '_pb_users_auth_',
          maxSelect: 1,
        },
        { name: 'created', type: 'autodate', onCreate: true, onUpdate: false },
      ],
      indexes: [
        'CREATE INDEX idx_event_stock_exits_product ON event_stock_exits (product)',
        'CREATE INDEX idx_event_stock_exits_date ON event_stock_exits (event_date)',
      ],
    })
    app.save(collection)
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('event_stock_exits')
    app.delete(collection)

    const compras = app.findCollectionByNameOrId('compras')
    const costField = compras.fields.getByName('cost_category')
    if (costField && costField.values.includes('Eventos')) {
      costField.values = costField.values.filter((v) => v !== 'Eventos')
      app.save(compras)
    }
  },
)
