-- B. Supprimer le trigger fautif
DROP TRIGGER IF EXISTS trg_commande_total_after_item_insert;

-- C. Recalculer les totaux existants à partir des lignes
UPDATE commandes c
JOIN (SELECT commande_id, SUM(item_total) AS s FROM order_items GROUP BY commande_id) l
  ON l.commande_id = c.id
SET c.subtotal = l.s,
    c.total_amount = l.s + c.tax_amount - c.discount_amount;