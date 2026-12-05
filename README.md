# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## Customer QR sessions

The QR menu uses a same-origin Node endpoint and the existing Supabase database. The browser receives a persistent HTTP-only cookie scoped to the table QR. Only its SHA-256 hash is stored in Supabase. Production cookies use HTTPS and the `Secure` attribute. Name and mobile number are self-reported because this check-in has no OTP. Entering the same phone number from another browser never restores someone else's table history.

### Setup

1. Apply `supabase/customer-sessions.sql` in the project's Supabase SQL Editor. Confirm that the deployed order RPC is named `place_customer_order` and has the four named arguments used by customer checkout. The migration checks for that signature and rolls back if it cannot find it. It removes browser access to legacy checkout, so deploy the migration and updated application together. Existing orders remain readable.
2. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as before. Set `SUPABASE_SERVICE_ROLE_KEY` on the server only. For local development the key can be stored in the ignored `.env.local` file. Never use a `VITE_` prefix for the service-role key.
3. Use `npm run dev` on localhost. For deployment, run `npm run build` and `npm start` behind an HTTPS reverse proxy. Set `CUSTOMER_APP_ORIGIN` to the external origin, for example `https://orders.example.com`. Serve both the app and `/api/customer-session` on this origin. `HOST` and `PORT` default to `127.0.0.1:4173`. If deploying on static hosting, route the same-origin session endpoint to a Node deployment instead of serving only the static build.

Checking in creates a table session. Loading the QR menu restores it from the server and shows all orders for that session. Successful orders are linked to the session and its customer and table details. The original checkout RPC continues to calculate prices and write order items. The session remains open through normal refreshes, browser restarts, and payment. To complete it, an authenticated restaurant member opens **Orders**, clicks **Confirm payment received**, and confirms the full table total after collecting payment. The app records that confirmation and the customer can then log out. This action records staff confirmation of an external payment.

Credentials expire after 365 days without renewal. Restoring a session renews its validity. Expired or cleared credentials require a fresh check-in, and earlier orders stay recorded. Log out explicitly to revoke the verified credential immediately.

## Table orders and billing

Apply `supabase/customer-sessions.sql` if it is not already installed, then run `supabase/table-billing.sql` as the project database owner. Run the whole billing migration in one SQL Editor query. It adds the bill tables, permissions and Realtime publication entries in a transaction. Deploy the updated app with it. Keep serving the existing Node session endpoint for customers who choose to check in.

Open `/billing` using the same sign-in as Orders. Restaurant membership controls access. QR customers must check in with their name and phone number before entering the menu. An existing valid session is restored automatically. Historical orders without a saved name are shown as Guest.

Orders shows each table's active order count and value. Staff can mark ready orders as served. Bills can include one or multiple ready or served orders from a single table, with each order listed separately. Cancelled orders are excluded, and an order reserved on a saved bill cannot be billed again or cancelled. The bill keeps its original amounts and item descriptions. Payments recorded in the old session system are excluded from new billing and are kept in their original records.

Cashiers record Cash, UPI, or Card payments after receiving payment separately. The portal's daily figures are for bills paid through the portal, using India time. Select 80 mm paper in the browser's print dialog for a thermal receipt, or choose Save as PDF.
