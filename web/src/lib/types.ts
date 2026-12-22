export type LocalRole = 'owner' | 'manager' | 'waiter' | 'cook' | 'customer';
export type RestaurantStatus = 'draft' | 'pending_review' | 'active' | 'suspended' | 'closed';
export type ServiceType = 'dine_in' | 'takeaway' | 'delivery';
export type OrderStatus = 'received' | 'preparing' | 'ready' | 'served' | 'closed' | 'cancelled';
export type PaymentStatus = 'pending' | 'succeeded' | 'cancelled';
export type PaymentMethod = 'cash' | 'mobile_money_manual';
export type PublicPaymentStatus = 'unpaid' | 'pending' | 'paid';

export interface ApiErrorBody {
  error: string;
  message?: string;
  requestId?: string;
  details?: unknown;
}

export interface User {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  platformRole: string;
}

export interface AuthSessionResponse {
  user: User;
  accessToken: string;
  expiresIn: number;
}

export interface RestaurantTheme {
  primaryColor?: string;
  accentColor?: string;
}

export interface RestaurantPublic {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  currency: string;
  offersDineIn: boolean;
  offersTakeaway: boolean;
  offersDelivery: boolean;
  status: RestaurantStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

// Réponse brute GET /api/v1/r/:slug (snake_case côté API)
export interface RestaurantPublicApi {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  currency: string;
  offers_dine_in: boolean;
  offers_takeaway: boolean;
  offers_delivery: boolean;
  status: RestaurantStatus;
  version: number;
  created_at: string;
  updated_at: string;
}

export function toRestaurantPublic(raw: RestaurantPublicApi): RestaurantPublic {
  return {
    id: raw.id,
    slug: raw.slug,
    name: raw.name,
    city: raw.city,
    address: raw.address,
    currency: raw.currency,
    offersDineIn: raw.offers_dine_in,
    offersTakeaway: raw.offers_takeaway,
    offersDelivery: raw.offers_delivery,
    status: raw.status,
    version: raw.version,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

export interface RestaurantDirectoryItem {
  slug: string;
  name: string;
  city: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  logoKey: string | null;
  theme: RestaurantTheme | null;
  offersDineIn: boolean;
  offersTakeaway: boolean;
  offersDelivery: boolean;
}

export interface RestaurantMineItem {
  id: string;
  slug: string;
  name: string;
  city: string | null;
  status: RestaurantStatus;
  offers_dine_in: boolean;
  offers_takeaway: boolean;
  offers_delivery: boolean;
  role: LocalRole;
}

export interface RestaurantMe {
  slug: string;
  name: string;
  city: string | null;
  theme: RestaurantTheme | null;
  offersDineIn: boolean;
  offersTakeaway: boolean;
  offersDelivery: boolean;
  status: RestaurantStatus;
}

export interface RestaurantMeResponse {
  restaurant: RestaurantMe;
  role: LocalRole | null;
}

export interface MenuDish {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceXaf: number;
  imageKey: string | null;
  imageUrl: string | null;
  prepMinutes: number | null;
}

export interface MenuCategory {
  id: string;
  name: string;
  sortOrder: number;
  dishes: MenuDish[];
}

export interface MenuResponse {
  menu: MenuCategory[];
}

export interface CartLine {
  dishId: string;
  name: string;
  priceXaf: number;
  quantity: number;
}

export interface OrderItem {
  dishId: string;
  name: string;
  quantity: number;
  unitPriceXaf: number;
  lineTotalXaf: number;
}

export interface TrackedOrder {
  number: string;
  status: OrderStatus;
  serviceType: ServiceType;
  totalXaf: number;
  paymentStatus: PublicPaymentStatus;
  items: OrderItem[];
  createdAt: string;
}

export interface CreatedOrder {
  id: string;
  number: string;
  status: OrderStatus;
  serviceType: ServiceType;
  totalXaf: number;
  trackToken: string;
  items: OrderItem[];
}

export interface OrderSummary {
  id: string;
  number: string;
  status: OrderStatus;
  serviceType: ServiceType;
  totalXaf: number;
  tableId?: string | null;
  tableNumber?: number | null;
  guestName: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt?: string;
  version?: number;
  items: OrderItem[] | BoardOrderItem[];
  contactPhone?: string | null;
  deliveryAddress?: string | null;
}

export interface BoardOrderItem {
  name: string;
  quantity: number;
}

export interface BoardOrder {
  id: string;
  number: string;
  status: OrderStatus;
  serviceType: ServiceType;
  tableNumber: number | null;
  guestName: string | null;
  notes: string | null;
  createdAt: string;
  items: BoardOrderItem[];
  contactPhone?: string | null;
  deliveryAddress?: string | null;
  totalXaf?: number;
}

export interface Payment {
  id: string;
  orderId: string;
  method: PaymentMethod;
  amountXaf: number;
  status: PaymentStatus;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface TablePublic {
  number: number;
  capacity: number;
}

export interface DiningTable {
  id: string;
  number: number;
  capacity: number;
  isActive: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  qrToken?: string;
  qrPath?: string;
}

export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Dish {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceXaf: number;
  imageKey: string | null;
  imageUrl: string | null;
  prepMinutes: number | null;
  isAvailable: boolean;
  isPublished: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Member {
  id: string;
  firstName: string;
  lastName: string;
  role: LocalRole;
  isActive: boolean;
}

export interface InvitationCreated {
  id: string;
  code: string;
  role: 'manager' | 'waiter' | 'cook';
  expiresAt: string;
}

export interface PlatformRestaurant {
  slug: string;
  name: string;
  city: string | null;
  status: RestaurantStatus;
  createdAt: string;
  owner: { firstName: string; lastName: string; email: string | null; phone: string | null } | null;
}

export interface StatsResponse {
  ordersCount: number;
  revenuePaidXaf: number;
  ordersTotalXaf: number;
  averageOrderXaf: number;
  byStatus: Record<OrderStatus, number>;
  byServiceType: Record<ServiceType, number>;
  byDay: Array<{ date: string; orders: number; revenuePaidXaf: number }>;
  topDishes: Array<{ name: string; quantity: number; totalXaf: number }>;
}

export interface Paginated<T> {
  items: T[];
  total: number;
}
