# Commercial Dual-Venue Hospitality Mini-Program Platform (Sanitized Full-Stack Case Study)

[English](README.md) | [简体中文](README.zh-CN.md)

> **Sanitization & Privacy Notice**: All real venue brand names, WeChat AppIDs, CloudBase environment IDs, live admin domains, merchant keys, and customer identifiers have been redacted (`Venue-A`, `Venue-B`, `wx_REDACTED_APPID`, `cloud1-REDACTED-ENV`). The architecture, domain rules, React/Vite admin components, and regression tests in `src/` and `tests/` are extracted directly from the production codebase.

## 1. Project Overview

A production **one-person full-stack commercial hospitality platform** built and operated for two active physical venues (**Venue-A** and **Venue-B**). The system unifies customer-facing ordering, table booking, wine locker tracking, tiered membership, WeChat Pay webhook settlement, four isolated financial/loyalty ledgers, thermal hardware receipt printing, and a React/Vite operations portal.

### Delivery Highlights
- **19-Page WeChat Mini-Program Frontend**: Menu ordering, voucher redemption guard, table/seat booking, wallet top-up, wine storage lockers, MVP rewards mall, and member lottery.
- **React 18 + Vite Operations Admin Portal**: Real-time order dispatch, thermal printer queue monitoring, member 4-ledger audit logs, wine storage management, and dynamic recharge/product configuration (`src/admin/Orders.jsx`, `Members.jsx`, `WineStorage.jsx`).
- **4 Strictly Isolated Ledgers**: `balance_ledger`, `coin_ledger`, `point_ledger`, and `member_points_ledger` — eliminating accounting drift and protecting VIP status when spendable points are redeemed.
- **91/91 Automated Tests Passing**: Covers half-unit voucher math, excluded categories, WeChat Pay webhook idempotency, concurrent first-top-up races, and thermal print triggers (`tests/`).

---

## 2. Sanitized Frontend & Backend Screenshots

### 2.1 Mini-Program Frontend — Menu & Dual-Layer Voucher Redemption Guard
![Mini-Program Menu and Voucher Guard](docs/screenshots/01-miniprogram-menu-voucher-guard.png)

### 2.2 Mini-Program Frontend — 4 Isolated Ledgers & First-Top-Up Tiered Bonus
![Mini-Program 4 Ledgers and First Top-Up](docs/screenshots/02-miniprogram-4ledgers-first-topup.png)

### 2.3 Operations Backend (React + Vite) — Live Order Dispatch & Thermal Printer Bridge
![Admin Orders and Printer Bridge](docs/screenshots/03-admin-orders-printer-dispatch.png)

### 2.4 Operations Backend (React + Vite) — 4-Ledger Financial Audit & 91/91 QA Matrix
![Admin 4-Ledger Audit and QA](docs/screenshots/04-admin-4ledger-audit-and-qa.png)

---

## 3. System Architecture & Data Flow

```mermaid
flowchart LR
    subgraph Client["Customer & Staff Surfaces"]
        MP["WeChat Mini-Program (19 Pages)"]
        ADM["React + Vite Operations Portal"]
    end

    subgraph Cloud["Cloud Functions & Settlement HTTP Service"]
        API["bookingApi / ordersApi"]
        VCH["Voucher Guard (src/rules/voucher-rules.js)"]
        RCH["First-Top-Up Rules (src/rules/recharge-rules.js)"]
        PAY["WeChat Pay Webhook Service (src/payment/orderService.js)"]
    end

    subgraph Data["Transactional Persistence & Venue Hardware"]
        L1[("balance_ledger")]
        L2[("coin_ledger")]
        L3[("point_ledger")]
        L4[("member_points_ledger")]
        PRT["Thermal Receipt Printer Bridge"]
    end

    MP --> API
    ADM --> API
    API --> VCH
    API --> RCH
    PAY --> RCH
    PAY --> L1
    API --> L1 & L2 & L3 & L4
    API --> PRT
```

---

## 4. Step-by-Step Core Logic Implementation

### Step 1: Zero-Drift Voucher Redemption Guard (`src/rules/voucher-rules.js`)
Hospitality vouchers allow half-voucher redemptions (`< ¥39 = 0.5 voucher`, `≥ ¥39 = 1.0 voucher`) with a strict minimum of `1.0` voucher per order and **three excluded categories** (`3h All-You-Can-Drink`, `Cleaning Fee`, `Shisha Set`) that remain purchasable by cash/balance but are blocked from voucher redemption.

1. **Integer Half-Unit Arithmetic**: Rather than summing floating-point `0.5` values (which introduces JS IEEE-754 drift), every item is converted into integer half-units (`1 unit = 0.5 voucher`, `2 units = 1.0 voucher`) and validated with `Number.isSafeInteger()`.
2. **Dual-Layer Category & Regex Interception**: Even if an operator renames a category in the admin panel, `isVoucherExcludedCategory()` checks both the category ID, the display name, and a fallback regex pattern (`/自助\s*[3三]\s*小时|呕吐清洁|SHISHA|水烟/i`) on both frontend and backend.
3. **Anti-Arbitrage**: Voucher SKUs themselves are blocked from being purchased with vouchers.

### Step 2: 4-Ledger Financial & Loyalty Isolation (`src/rules/asset-rules.js`, `wallet-rules.js`)
| Ledger Collection | Asset Class | Allowed Operations | Core Invariant |
| :--- | :--- | :--- | :--- |
| `balance_ledger` | Prepaid Cash Wallet (CNY) | Verified WeChat Pay top-up, order debit, authorized refund | Strictly non-negative; tied to unique external `transaction_id` |
| `coin_ledger` | In-Venue Tokens (AP) | Promotional grant, balance conversion, venue consumption | Non-cashable; isolated from cash liabilities |
| `point_ledger` | Spendable Drink Points | Earned on settled spend, redeemed in catalog | Rolled back atomically on order void/refund |
| `member_points_ledger` | Lottery & VIP Qualification | `1,000` pts/draw, monotonic tier tracking | Decoupled from `point_ledger` so redemptions never downgrade VIP rank |

### Step 3: Idempotent WeChat Pay Webhook & First-Top-Up Anti-Abuse (`src/payment/orderService.js`, `src/rules/recharge-rules.js`)
1. **Webhook Deduplication**: WeChat Pay retries callbacks until HTTP 200 is acknowledged. `orderService.js` locks on the provider transaction ID so repeated callbacks return idempotently without double-crediting.
2. **Race-Safe First-Top-Up Bonus**: Tiered bonuses (`¥200 -> +¥10 & 20k pts`, `¥500 -> +¥50 & 60k pts`, `¥1,000 -> +¥150 & 160k pts`, `¥3,000 -> +¥600 & 600k pts`) are granted **only** when the user has zero prior settled `recharge_requests` records — immune to concurrent double-click race conditions.
3. **Rule Parity**: Both the Mini-Program cloud function (`bookingApi/recharge-rules.js`) and the standalone HTTP WeChat Pay settlement container (`orderService.js`) share identical tier normalization bounds.

### Step 4: Operations Portal & Hardware Receipt Bridge (`src/admin/`)
- **`Orders.jsx`**: Live table order dispatch, payment method filters, and thermal receipt printer retry visibility.
- **`Members.jsx`**: Member lookup, 4-ledger balance/history audit trail, and manual adjustment logging.
- **`WineStorage.jsx`**: Bottle locker lifecycle (`STORED -> PARTIAL -> EMPTY / EXPIRED`) with customer binding codes.

---

## 5. Repository Structure

```text
hospitality-miniprogram-platform/
├── README.md                                  # English documentation
├── README.zh-CN.md                            # Chinese documentation
├── docs/screenshots/                          # 4 sanitized Frontend & Backend UI screenshots
├── src/
│   ├── rules/
│   │   ├── voucher-rules.js                   # Half-unit voucher math & 3-category guard
│   │   ├── recharge-rules.js                  # Tiered first-top-up normalization
│   │   ├── wallet-rules.js                    # Wallet balance validation
│   │   ├── asset-rules.js                     # Multi-asset ledger helpers
│   │   └── mvp-service.js                     # MVP mall & thermal print trigger
│   ├── payment/
│   │   └── orderService.js                    # Idempotent WeChat Pay settlement service
│   └── admin/
│       ├── Orders.jsx                         # React/Vite live order & printer dispatch UI
│       ├── Members.jsx                        # React/Vite member 4-ledger audit UI
│       └── WineStorage.jsx                    # React/Vite wine locker management UI
└── tests/
    ├── voucher-deduction.test.js              # Voucher edge-case regression suite
    └── payment-transaction-compat.test.js     # Payment & ledger compatibility tests
```

---

## 6. Sanitization Checklist Verified Before Publication
- [x] Zero real WeChat AppIDs or CloudBase environment IDs (`wx_REDACTED_APPID`, `cloud1-REDACTED-ENV`).
- [x] Zero live admin endpoints or merchant API keys.
- [x] Zero customer phone numbers, OpenIDs, or production transaction logs.
- [x] Venue brand names replaced with `Venue-A` / `Venue-B`.
