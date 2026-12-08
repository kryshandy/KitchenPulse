-- 006 : un seul paiement en attente et un seul paiement réussi par commande
CREATE UNIQUE INDEX payments_one_pending_per_order_idx
  ON payments (restaurant_id, order_id) WHERE status = 'pending';
CREATE UNIQUE INDEX payments_one_succeeded_per_order_idx
  ON payments (restaurant_id, order_id) WHERE status = 'succeeded';
