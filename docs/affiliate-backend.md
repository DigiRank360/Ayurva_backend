# Standalone Affiliate API

The Affiliate dashboard and Affiliate admin endpoints can use a dedicated API process that does not start or import MLM routes, models, indexes, or jobs. It uses the existing MongoDB connection and Affiliate collections; package checkout also uses the existing retail product, order, and payment services.

From `Ayurva_backend`, start the API with:

```sh
npm run dev:affiliate
```

The production command is `npm run start:affiliate`. It listens on port `5001` by default; set `AFFILIATE_PORT` to override it. Set `VITE_AFFILIATE_API_URL` to the deployed Affiliate API base URL ending in `/api` in the admin and storefront apps. The separate Affiliate dashboard uses `VITE_API_URL` for its Affiliate API.

The e-commerce/admin API uses `PORT` from the backend `.env` (currently `5002`); its local frontend default is `http://localhost:5002/api`. Affiliate API requests from the storefront and admin are routed to port `5001`, while other e-commerce/admin requests stay on the main API.

Configure `AFFILIATE_CORS_ALLOWED_ORIGINS` as a comma-separated list of deployed Affiliate, admin, and storefront origins. The standalone process uses the backend's existing database, JWT, Razorpay, email, and upload configuration; it does not read or require MLM-specific configuration.

Package checkout records consent for the active affiliate agreement, terms of service, and privacy notice versions. Consent requests must use the corresponding active policy version; activation requires the latest consent for each version to be granted.

Admins can create package drafts with their own package code, name, duration, MRP, offer price, and active products. Reusing a code creates a new version of that tier; activating it replaces the currently active version for that code. Configure an approved commission rule for each code before attributed sales.

Each product line requires a quantity and a package-specific unit price. The sum of unit prices multiplied by quantities must exactly equal the offer price; it need not equal the product catalogue total. Unit prices use whole paise, so some totals cannot be represented for certain combinations of quantities. These unit prices are recorded in order snapshots. Partial product refunds remain disabled; the existing refund process permits full-order refunds only.

The original `server.js` remains available for the existing combined API deployment and admin integrations. Run only one API process per port.
