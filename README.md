# Dual-Venue Hospitality Full-Stack Platform (AA Poker Bar & UNO Bar)

[English](README.md) | [简体中文](README.zh-CN.md)

> **Privacy & Sanitization Statement**: All WeChat AppIDs, CloudBase environment IDs, merchant payment keys, and live admin URLs have been scrubbed and replaced with placeholders. This repository showcases **50 real, sanitized production source files, cloud functions, React/Vite admin components, and 13 automated regression test suites** across two commercial hospitality venues.

### Production UI & Admin Console Showcase (Sanitized)

| AA Poker Bar — Menu & Dual-End Voucher Guard | AA Poker Bar — 4-Ledger Wallet & First-Topup Bonus |
|---|---|
| ![Menu & Voucher Guard](docs/screenshots/01-miniprogram-menu-voucher-guard.png) | ![4-Ledger Wallet](docs/screenshots/02-miniprogram-4ledgers-first-topup.png) |

| AA Poker Bar — Admin Orders & Thermal Printer Dispatch | AA Poker Bar — 4-Ledger Audit & 91/91 QA Matrix |
|---|---|
| ![Admin & Printer](docs/screenshots/03-admin-orders-printer-dispatch.png) | ![Audit & QA](docs/screenshots/04-admin-4ledger-audit-and-qa.png) |

| UNO Bar — Mini-Program Table QR, Wine Storage & React/Vite Admin Console |
|---|
| ![UNO Bar Full-Stack](docs/screenshots/05-uno-bar-miniprogram-and-admin.png) |

---

## 1. End-to-End Architecture (One-Person Full-Stack Delivery)

Both venues were architected, coded, tested, and deployed end-to-end by a single full-stack engineer covering **WeChat Mini-Program Frontend (WXML/WXSS/JS)**, **Serverless CloudBase Node.js Cloud Functions**, **Independent HTTP Payment Settlement Service (SCF Web)**, **React 18 + Vite Web Admin Consoles**, **Thermal Receipt Printer Webhooks**, and **Automated Regression Test Harnesses**.

```mermaid
flowchart LR
    MP["WeChat Mini-Program (19–20 Pages)"] --> CF["CloudBase Cloud Functions (bookingApi / ordersApi / adminServer)"]
    MP --> PAY["WeChat Pay + SCF Web Settlement Service (Idempotent Callback)"]
    CF --> DB[("NoSQL Collections + 4 Isolated Asset Ledgers")]
    PAY --> DB
    CF --> PRT["Thermal Receipt Printer Dispatch (printOrder)"]
    ADM["React 18 + Vite Admin Console"] --> CF
```

---

## 2. Core Engineering Highlights

### 2.1 Venue A — AA Poker Bar (`aa-poker-bar/`, 38 Real Sanitized Files)
- **Four Strictly Isolated Asset Ledgers** (zero cross-contamination):
  - `balance_ledger`: Stored-value cash balance
  - `coin_ledger`: AP point deductions
  - `point_ledger`: Drink-rank / loyalty points
  - `member_points_ledger`: Lottery draw points (`1,000` pts/draw) + multi-draw progress engine (`lottery-service.js`)
- **Dual-End Voucher Deduction & Category Exclusion Guard** (`bookingApi/voucher-rules.js` + `pages/menu/menu.js`):
  - Explicitly blocks 3 non-redeemable categories (`3-Hour All-You-Can-Drink`, `Cleaning Fee`, `SHISHA Set`) on both client UI and server-side Cloud Function while keeping cash purchase enabled.
  - Enforces fractional deduction (`< ¥39` deducts `0.5` voucher, `≥ ¥39` deducts `1.0` voucher, minimum `1` voucher per checkout, vouchers cannot redeem vouchers).
- **Idempotent First-Topup Bonus Engine** (`bookingApi/recharge-rules.js` + `payCallback/index.js`):
  - Grants tiered bonus balance + loyalty points strictly on a user's **first settled/confirmed recharge** (`¥200 → +¥10 & 20k pts`, `¥500 → +¥50 & 60k pts`, `¥1,000 → +¥150 & 160k pts`, `¥3,000 → +¥600 & 600k pts`), preventing double-crediting under concurrent WeChat Pay callbacks.
- **MVP Redemption Mall & Thermal Printer Dispatch** (`mvp-service.js` + `printOrder/index.js`):
  - Deducts `1 MVP` atomically for `30,000` drink points or `1` lottery chance and triggers immediate bar-counter thermal ticket printing.
- **13 Real Automated Regression Test Suites** (`aa-poker-bar/tests/*.test.js`):
  - Covers `payment-transaction-compat`, `voucher-deduction`, `voucher-integration`, `voucher-menu-ui`, `lottery-integration`, `progress-lottery`, `mvp-service`, `mvp-print`, `receipt-payment`, `bestseller-category`, `category-management`, and `wechat-template`.

### 2.2 Venue B — UNO Bar (`uno-bar/`, 12 Real Sanitized Files)
- **19-Page WeChat Mini-Program + React 18 / Vite Admin Dashboard** (`uno-bar/admin-react/src/App.jsx`, `cloud.js`):
  - Zone-aware Table QR ordering (`High-Bar`, `Outdoor`, `Booth`), real-time cart sync (`utils/cart.js`, `cloud-order.js`), and bottle wine storage ledger (`wine_storage` collection).
- **12-Digit Expiring Member Binding Protocol** (`member_bindings`):
  - Generates single-use 12-digit codes with a 10-minute TTL to bind offline POS VIP balances to WeChat OpenIDs without exposing customer phone numbers.
- **91/91 Automated Regression Tests Passing** (`node --test`).

---

## 3. Repository Directory Map (50 Sanitized Files)

```text
hospitality-miniprogram-platform/
├── aa-poker-bar/
│   ├── cloudfunctions/
│   │   ├── bookingApi/     # voucher-rules, recharge-rules, wallet-rules, asset-rules, mvp-service, lottery-service...
│   │   ├── adminServer/    # member-points-rules.js
│   │   ├── createWxPay/    # WeChat Pay prepay order creator
│   │   ├── payCallback/    # Idempotent payment callback handler
│   │   └── printOrder/     # Thermal printer order dispatcher
│   ├── miniprogram/        # pages (menu, booking, mvp-mall, orders, wine-storage), floating-dock, utils
│   ├── tests/              # 13 real automated regression test files + cloud-harness.js
│   └── docs/DATABASE_SCHEMA.md
├── uno-bar/
│   ├── cloudfunctions/     # ordersApi/index.js, adminServer/index.js
│   ├── admin-react/        # React 18 + Vite Admin (App.jsx, cloud.js, index.css)
│   ├── miniprogram/        # pages (table, cart, wine-storage) + utils (cart, cloud-order, table-store)
│   └── docs/cloud-database.md
└── docs/screenshots/       # 5 Retina UI & Architecture showcase PNGs
```
