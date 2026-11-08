const router     = require('express').Router();
const crypto     = require('node:crypto');
const pool       = require('../config/db');
const auth       = require('../middleware/verifyToken');
const verifyRole = require('../middleware/verifyRole');

// POST /api/payments : demande de paiement, créée EN ATTENTE
router.post('/', auth, async (req, res) => {
  const { commande_id, method } = req.body;      // le montant n'est PLUS lu depuis le navigateur
  const commandeId = Number(commande_id);
  const validMethods = ['MTN_MOMO', 'ORANGE_MONEY', 'CARTE_BANCAIRE', 'CAISSE', 'QR_LOCAL', 'SPLIT_BILL'];
  if (!Number.isInteger(commandeId) || commandeId < 1 || !validMethods.includes(method)) {
    return res.status(400).json({ message: 'commande_id et method valides requis' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [orders] = await conn.execute(
      'SELECT id, total_amount, payment_status, status FROM commandes WHERE id = ? AND user_id = ? FOR UPDATE',
      [commandeId, req.user.id]
    );
    if (!orders.length) {
      await conn.rollback();
      return res.status(404).json({ message: 'Commande introuvable' });
    }
    if (orders[0].payment_status === 'PAYE') {
      await conn.rollback();
      return res.status(409).json({ message: 'Commande déjà payée' });
    }

    if (orders[0].status === 'ANNULEE') {
      await conn.rollback();
      return res.status(409).json({ message: 'Commande annulée' });
    }

    // Une demande déjà en attente est renvoyée telle quelle (pas de doublon)
    const [pending] = await conn.execute(
      "SELECT id, reference, amount FROM paiements WHERE commande_id = ? AND status = 'PENDING'",
      [commandeId]
    );
    if (pending.length) {
      await conn.rollback();
      return res.status(200).json({
        id: pending[0].id, reference: pending[0].reference, status: 'PENDING',
        amount: Number(pending[0].amount), message: 'Demande de paiement déjà en attente',
      });
    }

    const reference = `KP-PAY-${crypto.randomUUID()}`;
    const amount    = Number(orders[0].total_amount);          // montant lu en base
    const [result]  = await conn.execute(
      `INSERT INTO paiements (commande_id, method, amount, currency, reference, status)
       VALUES (?, ?, ?, 'XAF', ?, 'PENDING')`,
      [commandeId, method, amount, reference]
    );
    await conn.commit();

    return res.status(202).json({
      id: result.insertId, reference, status: 'PENDING', amount,
      message: 'Demande de paiement enregistrée, en attente de confirmation',
    });
  } catch (err) {
    await conn.rollback();
    console.error('payments POST:', err);
    return res.status(500).json({ message: 'Erreur serveur' });
  } finally {
    conn.release();
  }
});

// PATCH /api/payments/:id/confirm : encaissement validé par le personnel
router.patch('/:id/confirm', auth, verifyRole('serveur', 'admin'), async (req, res) => {
  const paymentId = Number(req.params.id);
  if (!Number.isInteger(paymentId) || paymentId < 1) {
    return res.status(400).json({ message: 'Identifiant invalide' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      `SELECT p.id, p.commande_id, p.amount, p.status, c.total_amount
       FROM paiements p JOIN commandes c ON c.id = p.commande_id
       WHERE p.id = ? FOR UPDATE`,
      [paymentId]
    );
    if (!rows.length) { await conn.rollback(); return res.status(404).json({ message: 'Paiement introuvable' }); }
    const p = rows[0];
    if (p.status !== 'PENDING') { await conn.rollback(); return res.status(409).json({ message: 'Paiement déjà traité' }); }
    if (Number(p.amount) !== Number(p.total_amount)) {
      await conn.rollback();
      return res.status(409).json({ message: 'Le montant ne correspond plus au total de la commande' });
    }

    await conn.execute("UPDATE paiements SET status = 'SUCCESS', paid_at = NOW() WHERE id = ?", [paymentId]);
    // La commande n'est clôturée que si elle a déjà été servie
    await conn.execute(
      `UPDATE commandes
       SET payment_status = 'PAYE',
           status = IF(status = 'SERVIE', 'CLOTUREE', status),
           updated_at = NOW()
       WHERE id = ?`,
      [p.commande_id]
    );
    await conn.commit();

    if (req.io) req.io.to(`order:${p.commande_id}`).emit('payment_update', { commande_id: p.commande_id, status: 'SUCCESS' });
    return res.json({ id: paymentId, status: 'SUCCESS' });
  } catch (err) {
    await conn.rollback();
    console.error('payments confirm:', err);
    return res.status(500).json({ message: 'Erreur serveur' });
  } finally {
    conn.release();
  }
});

// GET /api/payments/:commandeId — statut paiement
router.get('/:commandeId', auth, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT p.id, p.method, p.amount, p.status, p.reference, p.paid_at
       FROM paiements p
       JOIN commandes c ON p.commande_id = c.id
       WHERE p.commande_id = ? AND c.user_id = ?
       ORDER BY p.created_at DESC LIMIT 1`,
      [req.params.commandeId, req.user.id]
    );
    res.json(rows[0] || null);
  } catch {
    res.status(500).json({ message: 'Erreur serveur' });
  }
});

module.exports = router;