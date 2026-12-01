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
app.use("/api/webhooks", webhookRoutes);
app.use("/api/admin", affiliateVideoAdminRoutes);
app.use("/api/affiliate", affiliateRoutes);
app.use(notFound);
app.use(errorHandler);

async function startAffiliateServer() {
  await connectDB();
  await initializeAffiliateIndexes();
  startOrderReservationJob();
  startAffiliateSettlementJob();

  const port = Number(process.env.AFFILIATE_PORT || 5001);
  app.listen(port, () => {
    console.log(`Affiliate API running in ${process.env.NODE_ENV} mode on port ${port}`);
  });
}

if (require.main === module) {
  startAffiliateServer().catch((error) => {
    console.error("Affiliate API startup failed:", error);
    process.exitCode = 1;
  });
}

module.exports = { app, startAffiliateServer };
