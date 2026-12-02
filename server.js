const express = require("express");
const dotenv = require("dotenv");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const connectDB = require("./config/db");
const { startMlmPayoutJob } = require("./jobs/mlmPayoutJob");
const { initializeMlmIndexes } = require("./services/mlmBootstrapService");
const {
  initializeAffiliateIndexes,
} = require("./services/affiliateBootstrapService");
const { startOrderReservationJob } = require("./jobs/orderReservationJob");
const {
  startAffiliateSettlementJob,
} = require("./jobs/affiliateSettlementJob");
const { apiLimiter } = require("./middleware/rateLimitMiddleware");
const morgan = require("morgan");

dotenv.config();

const app = express();

// Trust Nginx reverse proxy
app.set("trust proxy", 1);

// CORS configuration
const allowedOrigins = new Set([
  "http://localhost:3001",
  "http://localhost:3002",
  "http://localhost:5002",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:3002",
  "http://127.0.0.1:5002",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
  "https://ayuvapro.com",
  "https://www.ayuvapro.com",
  "https://admin.ayuvapro.com",
  "https://mlm.ayuvapro.com",
  "https://affiliated.ayuvapro.com",
  ...(process.env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
]);

app.use(
  cors({
    origin: function (origin, callback) {
      // allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);
      if (!allowedOrigins.has(origin)) {
        var msg =
          "The CORS policy for this site does not " +
          "allow access from the specified Origin.";
        return callback(new Error(msg), false);
      }
      return callback(null, true);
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
app.use(express.static("public"));
app.use(express.static("uploads"));
app.use(morgan("dev"));

// Apply rate limiting to all API routes
app.use("/api/", apiLimiter);

// Serve static uploads folder
app.use("/uploads", express.static("uploads"));

app.get("/", (req, res) => {
  res.send("API is running...");
});

const productRoutes = require("./routes/productRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const userRoutes = require("./routes/userRoutes");
const orderRoutes = require("./routes/orderRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const cartRoutes = require("./routes/cartRoutes");
const wishlistRoutes = require("./routes/wishlistRoutes");
const bannerRoutes = require("./routes/bannerRoutes");
const offerRoutes = require("./routes/offerRoutes");
const adminRoutes = require("./routes/adminRoutes");
const stockRoutes = require("./routes/stockRoutes");
const uploadRoutes = require("./routes/uploadRoutes");
const returnRoutes = require("./routes/returnRoutes");
const shippingRoutes = require("./routes/shippingRoutes");
const webhookRoutes = require("./routes/webhookRoutes");
const contactRoutes = require("./routes/contactRoutes");
const newsletterRoutes = require("./routes/newsletterRoutes");
const mlmRoutes = require("./routes/mlmRoutes");
const affiliateRoutes = require("./routes/affiliateRoutes");
const affiliateVideoAdminRoutes = require("./routes/affiliateVideoAdminRoutes");
const { notFound, errorHandler } = require("./middleware/errorMiddleware");

// ...

app.use("/api/products", productRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/users", userRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payment", paymentRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/wishlist", wishlistRoutes);
app.use("/api/banners", bannerRoutes);
app.use("/api/offers", offerRoutes);
app.use("/api/admin", affiliateVideoAdminRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/admin/stock", stockRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api/returns", returnRoutes);
app.use("/api/shipping", shippingRoutes);
app.use("/api/webhooks", webhookRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/newsletter", newsletterRoutes);
app.use("/api/mlm", mlmRoutes);
app.use("/api/affiliate", affiliateRoutes);

// Error Handling (must be after routes)
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    console.log('Starting Main API Server...');
    
    console.log('Connecting to MongoDB...');
    await connectDB();
    console.log('MongoDB connected!');

    // Start listening first
    app.listen(PORT, '0.0.0.0', () =>
      console.log(
        `Server running in ${process.env.NODE_ENV} mode on port ${PORT}`,
      ),
    );

    // Initialize indexes in the background
    console.log('Initializing MLM indexes...');
    await initializeMlmIndexes();
    console.log('MLM indexes initialized!');
    
    console.log('Initializing Affiliate indexes...');
    await initializeAffiliateIndexes();
    console.log('Affiliate indexes initialized!');
    
    console.log('Starting background jobs...');
    startOrderReservationJob();
    startAffiliateSettlementJob();
    
    const payoutCronEnabled =
      process.env.MLM_PAYOUT_CRON_ENABLED === "true" ||
      (process.env.MLM_PAYOUT_CRON_ENABLED !== "false" &&
        process.env.NODE_ENV === "production");
    if (payoutCronEnabled) startMlmPayoutJob();
    console.log('All services initialized!');
  } catch (error) {
    console.error('Server startup error:', error.message);
    process.exitCode = 1;
  }
}

startServer();
