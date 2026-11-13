require('dotenv').config();

const express    = require('express');
const cors       = require('cors');
const helmet     = require('helmet');
const rateLimit  = require('express-rate-limit');
const http       = require('http');
const path       = require('path');
const { Server } = require('socket.io');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET manquant ou trop court (32 caracteres minimum)');
}

require('dotenv').config();

// ── Routes ─────────────────────────────────────────────────────
const authRoutes         = require('./routes/authRoutes');
const dishRoutes         = require('./routes/dishRoutes');
const orderRoutes        = require('./routes/orderRoutes');
const tableRoutes        = require('./routes/tableRoutes');
const userRoutes         = require('./routes/userRoutes');
const statsRoutes        = require('./routes/statsRoutes');
const reviewRoutes       = require('./routes/reviewRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const paymentRoutes      = require('./routes/paymentRoutes');

const { initSocket } = require('./socket/socketHandlers');

// ── App & Serveur HTTP ─────────────────────────────────────────
const app    = express();
const server = http.createServer(app);

// ── CORS : localhost, réseaux privés et origines listées dans CORS_ORIGINS ──
const PRIVATE_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;
const extraOrigins   = (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const corsOrigin = (origin, cb) =>
  cb(null, !origin || PRIVATE_ORIGIN.test(origin) || extraOrigins.includes(origin));

// ── Socket.io ──────────────────────────────────────────────────
const io = new Server(server, {
  cors: { origin: corsOrigin, methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] },
});

// ── Middlewares globaux ────────────────────────────────────────
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: '100kb' }));

// Anti brute-force sur la connexion et l'inscription
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false,
  message: { message: 'Trop de tentatives, réessayez dans quelques minutes.' },
});
app.use('/api/auth/login',    authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use((req, _res, next) => { req.io = io; next(); });

// ── Routes ─────────────────────────────────────────────────────
app.use('/api/auth',          authRoutes);
app.use('/api/dishes',        dishRoutes);
app.use('/api/orders',        orderRoutes);
app.use('/api/tables',        tableRoutes);
app.use('/api/users',         userRoutes);
app.use('/api/stats',         statsRoutes);
app.use('/api/reviews',       reviewRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/payments',      paymentRoutes);

// ── Health check ───────────────────────────────────────────────
app.get('/health', (_req, res) =>
  res.json({ ok: true, version: '1.0.0', ts: new Date() })
);

// ── 404 handler ────────────────────────────────────────────────
app.use((_req, res) => res.status(404).json({ message: 'Route introuvable' }));

// ── Initialisation Socket.io ───────────────────────────────────
initSocket(io);

// ── Démarrage ─────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;

// ✅ FIX RÉSEAU : écoute sur toutes les interfaces (0.0.0.0)
// Toutes les machines du réseau peuvent maintenant atteindre le backend
server.listen(PORT, '0.0.0.0', () => {
  const ip = process.env.SERVER_IP || 'localhost';
  console.log(`\nKitchenPulse backend → http://localhost:${PORT}`);
  console.log(`KitchenPulse réseau  → http://${ip}:${PORT}`);
  console.log('Routes actives : auth, dishes, orders, tables, users, stats, reviews, notifications, payments\n');
});
