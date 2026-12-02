const dotenv = require("dotenv");

dotenv.config();

const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const morgan = require("morgan");
const connectDB = require("./config/db");
const { initializeAffiliateIndexes } = require("./services/affiliateBootstrapService");
const { startOrderReservationJob } = require("./jobs/orderReservationJob");
const { startAffiliateSettlementJob } = require("./jobs/affiliateSettlementJob");
const { apiLimiter } = require("./middleware/rateLimitMiddleware");
const affiliateRoutes = require("./routes/affiliateRoutes");
const affiliateVideoAdminRoutes = require("./routes/affiliateVideoAdminRoutes");
const webhookRoutes = require("./routes/webhookRoutes");
const { notFound, errorHandler } = require("./middleware/errorMiddleware");

const app = express();
const allowedOrigins = new Set([
  "http://localhost:3001",
  "http://127.0.0.1:3001",
  "http://localhost:3002",
  "http://127.0.0.1:3002",
  "http://localhost:5002",
  "http://127.0.0.1:5002",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
  "https://ayuvapro.com",
  "https://www.ayuvapro.com",
  "https://admin.ayuvapro.com",
  "https://affiliated.ayuvapro.com",
  ...(process.env.AFFILIATE_CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
]);

app.set("trust proxy", 1);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(new Error("The CORS policy does not allow this origin."), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
  }),
);
app.use(
  "/api/webhooks/razorpay",
  express.raw({ type: "application/json", limit: "1mb" }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(morgan("dev"));
app.use("/api/", apiLimiter);

app.get("/", (req, res) => {
  res.send("Affiliate API is running.");
});

// Debug endpoint
const { protect } = require("./middleware/authMiddleware");
app.get("/api/debug/me", protect, (req, res) => {
  res.json({
    user: {
      id: req.user._id,
      name: req.user.name,
      email: req.user.email,
      phone: req.user.phone,
    },
    message: "This is your authenticated user info"
  });
});

app.use("/api/webhooks", webhookRoutes);
app.use("/api/admin", affiliateVideoAdminRoutes);
app.use("/api/affiliate", affiliateRoutes);
app.use(notFound);
app.use(errorHandler);

async function startAffiliateServer() {
  try {
    console.log('Starting Affiliate API...');
    
    console.log('Connecting to MongoDB...');
    await connectDB();
    console.log('MongoDB connected!');

    const port = Number(process.env.AFFILIATE_PORT || 5001);
    
    // Start listening first
    app.listen(port, '0.0.0.0', () => {
      console.log(`Affiliate API running in ${process.env.NODE_ENV} mode on port ${port}`);
    });

    // Initialize indexes and jobs in the background (non-blocking)
    console.log('Initializing affiliate indexes...');
    await initializeAffiliateIndexes();
    console.log('Affiliate indexes initialized!');
    
    console.log('Starting background jobs...');
    startOrderReservationJob();
    startAffiliateSettlementJob();
    console.log('Background jobs started!');
  } catch (error) {
    console.error('Affiliate server startup error:', error.message);
    throw error;
  }
}

if (require.main === module) {
  startAffiliateServer().catch((error) => {
    console.error("Affiliate API startup failed:", error);
    process.exitCode = 1;
  });
}

module.exports = { app, startAffiliateServer };
