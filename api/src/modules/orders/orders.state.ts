import type { LocalRole } from '../../shared/tenant';

// Machine à états des commandes : fonctions pures (aucune entrée/sortie, aucun accès base).
export const ORDER_STATUSES = ['received', 'preparing', 'ready', 'served', 'closed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface OrderTransition {
  from: OrderStatus;
  to: OrderStatus;
  roles: readonly LocalRole[];
}

// received → preparing et preparing → ready : cuisine (cook, manager, owner)
// ready → served et served → closed : service (waiter, manager, owner)
// received/preparing → cancelled : manager, owner
// Toute autre transition est invalide ; closed et cancelled sont terminaux (immuables).
export const ORDER_TRANSITIONS: readonly OrderTransition[] = [
  { from: 'received', to: 'preparing', roles: ['cook', 'manager', 'owner'] },
  { from: 'preparing', to: 'ready', roles: ['cook', 'manager', 'owner'] },
  { from: 'ready', to: 'served', roles: ['waiter', 'manager', 'owner'] },
  { from: 'served', to: 'closed', roles: ['waiter', 'manager', 'owner'] },
  { from: 'received', to: 'cancelled', roles: ['manager', 'owner'] },
  { from: 'preparing', to: 'cancelled', roles: ['manager', 'owner'] },
];

export function getTransition(from: OrderStatus, to: OrderStatus): OrderTransition | undefined {
  return ORDER_TRANSITIONS.find(transition => transition.from === from && transition.to === to);
}

export function isTerminalStatus(status: OrderStatus): boolean {
  return status === 'closed' || status === 'cancelled';
}

export type TransitionEvaluation = 'ok' | 'invalid_transition' | 'forbidden';

// Ordre de décision : transition inexistante = invalid_transition, quel que soit le rôle ;
// transition existante mais rôle non autorisé = forbidden.
export function evaluateTransition(from: OrderStatus, to: OrderStatus, role: LocalRole): TransitionEvaluation {
  const transition = getTransition(from, to);
  if (!transition) return 'invalid_transition';
  return transition.roles.includes(role) ? 'ok' : 'forbidden';
}

export function canTransition(from: OrderStatus, to: OrderStatus, role: LocalRole): boolean {
  return evaluateTransition(from, to, role) === 'ok';
}
