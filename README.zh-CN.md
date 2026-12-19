# 双门店全栈商业小程序与 React 管理后台（AA Poker Bar & UNO Bar）

[English](README.md) | [简体中文](README.zh-CN.md)

> **隐私与脱敏声明**：所有微信 AppID、云开发环境 ID、商户支付密钥与真实管理后台域名均已彻底脱敏替换。本仓库公开 **50 个真实脱敏生产源码、云函数、React/Vite 管理后台组件与 13 套自动化回归测试套件**，以及 5 张高清脱敏界面与架构图。

### 小程序前台与 React 管理后台展示（已脱敏）

| AA Poker Bar — 点单与前后端酒券禁兑双拦截 | AA Poker Bar — 四套独立资产流水与首充赠送 |
|---|---|
| ![点单与酒券双拦截](docs/screenshots/01-miniprogram-menu-voucher-guard.png) | ![四套资产流水与首充](docs/screenshots/02-miniprogram-4ledgers-first-topup.png) |

| AA Poker Bar — 后台订单监控与小票打印机派单 | AA Poker Bar — 四账本核账审计与 91/91 自动化 QA |
|---|---|
| ![后台订单与打印机](docs/screenshots/03-admin-orders-printer-dispatch.png) | ![四账本审计与 QA](docs/screenshots/04-admin-4ledger-audit-and-qa.png) |

| UNO Bar — 桌码扫码点单、存酒台账与 React/Vite 管理后台 |
|---|
| ![UNO Bar 全栈系统](docs/screenshots/05-uno-bar-miniprogram-and-admin.png) |

---

## 1. 一人全栈交付架构

两套商业门店系统均由单人端到端完成：**微信小程序前端（19–20 个页面）**、**CloudBase Node.js 云函数集群**、**微信支付幂等回调与独立 HTTP 结算服务**、**React 18 + Vite Web 管理后台**、**吧台热敏小票打印机联调**以及**自动化回归测试套件**。

```mermaid
flowchart LR
    MP["微信小程序前台（19–20 页）"] --> CF["CloudBase 云函数（bookingApi / ordersApi / adminServer）"]
    MP --> PAY["微信支付 + 幂等回调结算服务"]
    CF --> DB[("NoSQL 集合 + 四套严格隔离资产流水")]
    PAY --> DB
    CF --> PRT["吧台热敏小票打印派单（printOrder）"]
    ADM["React 18 + Vite Web 管理后台"] --> CF
```

---

## 2. 核心业务逻辑与工程实现步骤

### 2.1 门店一：AA Poker Bar（`aa-poker-bar/`，38 个真实脱敏源码与测试文件）
- **四套严格隔离的资产流水（杜绝串账）**：
  - `balance_ledger`（现金储值余额）、`coin_ledger`（AP 抵扣币）、`point_ledger`（酒量值）、`member_points_ledger`（抽奖积分，1,000 分/次 + 多连抽进度条 `lottery-service.js`）。
- **酒券禁兑三分类前后端双拦截（`bookingApi/voucher-rules.js` + `pages/menu/menu.js`）**：
  - 「自助 3 小时畅饮」「呕吐清洁费」「SHISHA 一套」正常售卖但前后端双重拦截禁兑酒券；其余商品 `<39` 元扣 `0.5` 张、`≥39` 元扣 `1` 张，单次至少扣 `1` 张，酒券不可兑酒券。
- **首充阶梯赠送幂等结算（`bookingApi/recharge-rules.js` + `payCallback/index.js`）**：
  - 严格限定仅用户首笔已确认/已支付的充值单赠送（充 200 送 10+2 万酒量值、充 500 送 50+6 万、充 1000 送 150+16 万、充 3000 送 600+60 万），并发回调幂等防重复入账。
- **MVP 商城核销 + 热敏小票自动打印（`mvp-service.js` + `printOrder/index.js`）**：
  - 原子扣减 `1 MVP` 兑换 30,000 酒量值或 1 次抽奖机会，扣减成功后立即触发吧台小票打印。
- **13 套真实自动化回归测试（`aa-poker-bar/tests/*.test.js`）**：
  - 完整覆盖支付事务兼容、酒券扣减与 UI、连抽进度、MVP 核销与打印、畅销分类排序、小票支付与微信模板消息。

### 2.2 门店二：UNO Bar（`uno-bar/`，12 个真实脱敏源码文件）
- **19 页小程序 + React 18 / Vite 运营后台**（`uno-bar/admin-react/src/App.jsx`、`cloud.js`）：
  - 支持卡座/高吧/外摆分区桌码自动带入点单、购物车云端同步、存酒余量与到期提醒（`wine_storage`）。
- **12 位限时会员绑定码安全协议（`member_bindings`）**：
  - 生成 10 分钟过期的单次 12 位绑定码，在不暴露客户手机号的前提下安全打通线下 POS 会员与微信 OpenID。
- **91/91 全量自动化测试通过**（`node --test`）。
