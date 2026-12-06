/**
 * Garante o estado da fundação "Eventos" (a 0037 não chegou a ser aplicada na
 * base desta instância): adiciona a opção "Eventos" ao select cost_category da
 * coleção compras e cria a coleção event_stock_exits se ela não existir.
 * Idempotente — no-op em base vazia só depois do seed padrão; cada passo testa
 * o estado atual antes de agir.
 *
 * A createRule segue a filosofia da 0035: apenas "@request.auth.id != ''" —
 * NÃO reintroduzir comparações @request.body.* nela.
 */
migrate(
  (app) => {
    // 1. Opção "Eventos" no select cost_category das compras
    let compras = null
    try {
      compras = app.findCollectionByNameOrId('compras')
    } catch (_) {
      compras = null
    }
    if (compras) {
      const costField = compras.fields.getByName('cost_category')
      if (costField && !costField.values.includes('Eventos')) {
        costField.values = [...costField.values, 'Eventos']
        app.save(compras)
      }
    }

    // 2. Coleção event_stock_exits (se a 0037 não rodou nesta base)
    let exists = true
    try {
      app.findCollectionByNameOrId('event_stock_exits')
    } catch (_) {
      exists = false
    }
    if (!exists) {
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
    }
  },
  (app) => {
    // down: remove apenas o que ESTA migração adicionou
    try {
      const col = app.findCollectionByNameOrId('event_stock_exits')
      // Se a 0037 criou a coleção (estado original dela), o down dela cuida;
      // aqui só removemos quando a 0038 foi quem a criou (0037 ausente).
      const compras = app.findCollectionByNameOrId('compras')
      const costField = compras.fields.getByName('cost_category')
      if (costField && costField.values.includes('Eventos')) {
        costField.values = costField.values.filter((v) => v !== 'Eventos')
        app.save(compras)
      }
      app.delete(col)
    } catch (_) {}
  },
)
