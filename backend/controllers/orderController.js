const pool = require('../config/db');

// -- GET /api/orders?status=RECUE,EN_PREPARATION ---------------
exports.getOrders = async (req, res) => {
  try {
    const { status } = req.query;
    const user = req.user;

    let sql = `
      SELECT c.*,
             t.table_number AS table_numero,
             u.first_name, u.last_name
      FROM commandes c
      LEFT JOIN tables_restaurant t ON c.table_id = t.id
      LEFT JOIN users u ON c.user_id = u.id
      WHERE 1=1
    `;
    const params = [];

    if (status) {
      const statuses = status.split(',').map(s => s.trim());
      sql += ` AND c.status IN (${statuses.map(() => '?').join(',')})`;
      params.push(...statuses);
    }

    if (user.role === 'client' || user.role === 'CLIENT') {
      sql += ' AND c.user_id = ?';
      params.push(user.id);
    }

    sql += ' ORDER BY c.opened_at DESC';

    const [orders] = await pool.query(sql, params);

    if (orders.length) {
      const ids = orders.map(o => o.id);
      const [items] = await pool.query(
        `SELECT oi.*, p.name AS plat_nom, p.prep_time_minutes
         FROM order_items oi
         JOIN plats p ON oi.plat_id = p.id
         WHERE oi.commande_id IN (?)`,
        [ids]
      );
      const map = {};
      items.forEach(i => {
        if (!map[i.commande_id]) map[i.commande_id] = [];
        map[i.commande_id].push(i);
      });
      orders.forEach(o => { o.items = map[o.id] || []; });
    }

    return res.json(orders);
  } catch (err) {
    console.error('getOrders:', err);
    return res.status(500).json({ message: 'Erreur serveur' });
  }
};

// -- PATCH /api/orders/:id/status ------------------------------
exports.updateOrderStatus = async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  const ALLOWED = ['EN_PREPARATION', 'PRETE', 'EN_COURS_DE_SERVICE', 'SERVIE', 'CLOTUREE', 'ANNULEE'];
  if (!ALLOWED.includes(status)) {
    return res.status(400).json({ message: `Statut invalide. Valeurs : ${ALLOWED.join(', ')}` });
  }

  try {
    const [rows] = await pool.execute('SELECT id, status FROM commandes WHERE id = ?', [id]);
    if (!rows.length) return res.status(404).json({ message: 'Commande introuvable' });
    if (['CLOTUREE', 'ANNULEE'].includes(rows[0].status)) {
      return res.status(409).json({ message: 'Commande déjà terminée ou annulée' });
    }

    await pool.execute('UPDATE commandes SET status = ?, updated_at = NOW() WHERE id = ?', [status, id]);

    if (req.io) {
      req.io.to('cuisine').emit('order_status_update', { orderId: id, status });
      req.io.to('salle').emit('order_status_update', { orderId: id, status });
      req.io.to(`order:${id}`).emit('order_status_update', { orderId: id, status });

      if (status === 'PRETE') {
        req.io.to('salle').emit('order_ready', { orderId: id });
      }
    }

    return res.json({ message: `Commande passee a ${status}`, orderId: id, status });
  } catch (err) {
    console.error('updateOrderStatus:', err);
    return res.status(500).json({ message: 'Erreur serveur' });
  }
};

// -- GET /api/orders/:id ---------------------------------------
exports.getOrderById = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT c.*, t.table_number AS table_numero, u.first_name, u.last_name
       FROM commandes c
       LEFT JOIN tables_restaurant t ON c.table_id = t.id
       LEFT JOIN users u ON c.user_id = u.id
       WHERE c.id = ?`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ message: 'Commande introuvable' });
    const order = rows[0];

    const role = String(req.user.role || '').toLowerCase();
    const isStaff = ['serveur', 'cuisinier', 'admin'].includes(role);
    if (!isStaff && order.user_id !== req.user.id) {
      return res.status(404).json({ message: 'Commande introuvable' });
    }

    const [items] = await pool.query(
      `SELECT oi.*, p.name AS plat_nom, p.prep_time_minutes
       FROM order_items oi JOIN plats p ON oi.plat_id = p.id
       WHERE oi.commande_id = ?`,
      [order.id]
    );
    order.items = items;
    return res.json(order);
  } catch (err) {
    console.error('getOrderById:', err);
    return res.status(500).json({ message: 'Erreur serveur' });
  }
};

// -- POST /api/orders ------------------------------------------
exports.createOrder = async (req, res) => {
  const { table_id, notes, items } = req.body;

  // 1. Validation stricte des entrées
   // table_id vide = commande en livraison (pseudo-table numéro 0)
  const isDelivery = table_id === null || table_id === undefined || table_id === '';
  const tableId    = isDelivery ? null : Number(table_id);
  if ((!isDelivery && (!Number.isInteger(tableId) || tableId < 1)) ||
      !Array.isArray(items) || items.length === 0 || items.length > 50) {
    return res.status(400).json({ message: 'table_id et items sont requis' });
  }
  const lignes = [];
  for (const it of items) {
    const platId   = Number(it?.plat_id);
    const quantity = Number(it?.quantity);
    if (!Number.isInteger(platId) || platId < 1 ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return res.status(400).json({ message: 'Ligne de commande invalide' });
    }
    lignes.push({ plat_id: platId, quantity });
  }
  const cleanNotes = (typeof notes === 'string' && notes.trim()) ? notes.trim().slice(0, 300) : null;

  const conn = await pool.getConnection();
  let commandeId, orderNumber, tableNumero = null, total = 0;
  try {
    await conn.beginTransaction();

    // 2. La table existe et est active
    const [tables] = isDelivery
      ? await conn.execute('SELECT id, table_number FROM tables_restaurant WHERE table_number = 0 AND is_active = 1 LIMIT 1')
      : await conn.execute('SELECT id, table_number FROM tables_restaurant WHERE id = ? AND is_active = 1', [tableId]);
    if (!tables.length) {
      await conn.rollback();
      return res.status(404).json({ message: isDelivery ? 'Livraison indisponible' : 'Table inconnue' });
    }
    const resolvedTableId = tables[0].id;
    tableNumero = tables[0].table_number;

    // 3. Prix lus en base, uniquement pour des plats actifs
    const platIds = [...new Set(lignes.map(l => l.plat_id))];
    const [plats] = await conn.query(
      'SELECT id, price FROM plats WHERE id IN (?) AND is_active = 1', [platIds]
    );
    const priceMap = new Map(plats.map(p => [Number(p.id), Number(p.price)]));
    if (priceMap.size !== platIds.length) {
      await conn.rollback();
      return res.status(400).json({ message: 'Un plat est indisponible' });
    }

    // 4. Total calculé UNE seule fois, côté serveur
    const lignesAvecPrix = lignes.map(l => {
      const unit_price = priceMap.get(l.plat_id);
      const item_total = unit_price * l.quantity;
      total += item_total;
      return { ...l, unit_price, item_total };
    });

    // 5. Insertion de la commande et de ses lignes
    const [result] = await conn.execute(
      `INSERT INTO commandes (user_id, table_id, notes, subtotal, total_amount, order_number, status, payment_status, opened_at)
       VALUES (?, ?, ?, ?, ?, 'TEMP', 'RECUE', 'EN_ATTENTE', NOW())`,
      [req.user.id, resolvedTableId, cleanNotes, total, total]
    );
    commandeId = result.insertId;

    for (const l of lignesAvecPrix) {
      await conn.execute(
        'INSERT INTO order_items (commande_id, plat_id, quantity, unit_price, item_total) VALUES (?, ?, ?, ?, ?)',
        [commandeId, l.plat_id, l.quantity, l.unit_price, l.item_total]
      );
    }

    orderNumber = `KP-${String(commandeId).padStart(4, '0')}`;
    await conn.execute('UPDATE commandes SET order_number = ? WHERE id = ?', [orderNumber, commandeId]);

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    console.error('createOrder:', err);
    return res.status(500).json({ message: 'Erreur serveur' });
  } finally {
    conn.release();
  }

  // 6. Temps réel : seulement APRÈS la validation de la transaction
  try {
    if (req.io) {
      const [itemRows] = await pool.query(
        `SELECT oi.quantity, oi.unit_price, oi.item_total,
                p.name AS plat_nom, p.prep_time_minutes
         FROM order_items oi
         JOIN plats p ON oi.plat_id = p.id
         WHERE oi.commande_id = ?`,
        [commandeId]
      );
      req.io.to('cuisine').emit('new_order', {
        commande_id:  commandeId,
        order_number: orderNumber,
        table_numero: tableNumero,
        client:       { id: req.user.id, prenom: req.user.first_name },
        notes:        cleanNotes,
        total:        total,
        items:        itemRows,
        created_at:   new Date().toISOString(),
      });
    }
  } catch (e) {
    console.error('createOrder (socket):', e);
  }

  return res.status(201).json({ commande_id: commandeId, order_number: orderNumber, total_amount: total });
};

// -- DELETE /api/orders/:id ------------------------------------
exports.deleteOrder = async (req, res) => {
  try {
    await pool.execute("UPDATE commandes SET status = 'ANNULEE' WHERE id = ?", [req.params.id]);

    if (req.io) {
      req.io.to('cuisine').emit('order_status_update', { orderId: req.params.id, status: 'ANNULEE' });
      req.io.to('salle').emit('order_status_update',   { orderId: req.params.id, status: 'ANNULEE' });
      req.io.to(`order:${req.params.id}`).emit('order_status_update', { orderId: req.params.id, status: 'ANNULEE' });
    }

    return res.json({ message: 'Commande annulee' });
  } catch (err) {
    return res.status(500).json({ message: 'Erreur serveur' });
  }
};