# 商业双门店微信小程序与运营后台系统（全栈脱敏实战案列）

[English](README.md) | [简体中文](README.zh-CN.md)

> **隐私与安全脱敏说明**：本仓库已彻底移除真实门店名称、微信 AppID、云开发环境 ID、线上管理后台域名、微信支付商户密钥及任何真实客户数据（统一替换为 `Venue-A`、`Venue-B`、`wx_REDACTED_APPID`、`cloud1-REDACTED-ENV`）。`src/` 与 `tests/` 目录中的核心规则引擎、支付回调服务、React/Vite 后台页面与自动化回归测试均提取自真实线上项目源码。

## 1. 项目总览

这是一个由**单人独立全栈交付**并长期线上运营的商业双门店餐饮/酒吧小程序平台（服务于两家风格不同、底层账务逻辑复用的实体门店 **Venue-A** 与 **Venue-B**），完整覆盖：用户端 19 个小程序页面、React 18 + Vite 运营管理后台、微信支付 Webhook 幂等入账、四套独立资产流水账本、硬件热敏小票打印联动以及 91 项自动化回归测试。

### 核心交付指标
- **小程序前台（19 个完整业务页）**：桌台扫码点单、酒券兑换双层拦截、储值阶梯首充赠送、会员四账本资产中心、存酒柜管理、MVP 商城兑换与 1000 积分抽奖。
- **React + Vite 运营后台**：实时桌台订单调度、热敏小票打印状态与重试监控、会员四套流水审计、存酒柜核销与充值档位热配置（见 `src/admin/Orders.jsx`、`Members.jsx`、`WineStorage.jsx`）。
- **四套严格隔离账本**：`balance_ledger`、`coin_ledger`、`point_ledger`、`member_points_ledger`，彻底杜绝余额/代币/积分混账与核销掉级问题。
- **自动化 QA 测试全通过（91/91）**：覆盖酒券半张整数精度、三类禁兑商品拦截、微信支付重复回调幂等、并发首充防刷及小票打印触发（见 `tests/`）。

---

## 2. 小程序前后端脱敏界面截图

### 2.1 小程序前台 — 点单页与酒券三分类禁兑拦截
![小程序点单与酒券拦截](docs/screenshots/01-miniprogram-menu-voucher-guard.png)

### 2.2 小程序前台 — 四套独立资产流水与首充阶梯赠送
![小程序四套流水与首充赠送](docs/screenshots/02-miniprogram-4ledgers-first-topup.png)

### 2.3 运营后台（React + Vite）— 实时订单调度、Webhook 幂等与热敏小票队列
![运营后台订单与小票打印队列](docs/screenshots/03-admin-orders-printer-dispatch.png)

### 2.4 运营后台（React + Vite）— 四账本财务审计流水与 91/91 自动化测试矩阵
![运营后台四账本审计与测试矩阵](docs/screenshots/04-admin-4ledger-audit-and-qa.png)

---

## 3. 系统架构与数据流

```mermaid
flowchart LR
    subgraph Client["前端交互层"]
        MP["微信小程序前台 (19 页)"]
        ADM["React + Vite 运营管理后台"]
    end

    subgraph Cloud["云函数与独立支付入账容器"]
        API["bookingApi / ordersApi 业务网关"]
        VCH["酒券校验引擎 (src/rules/voucher-rules.js)"]
        RCH["首充规则引擎 (src/rules/recharge-rules.js)"]
        PAY["微信支付回调服务 (src/payment/orderService.js)"]
    end

    subgraph Data["持久化账本与门店硬件"]
        L1[("balance_ledger 现金余额")]
        L2[("coin_ledger 店内代币")]
        L3[("point_ledger 消费酒量值")]
        L4[("member_points_ledger 抽奖/等级积分")]
        PRT["热敏小票硬件打印桥接"]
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

## 4. 核心业务逻辑分步拆解

### 步骤一：零浮点误差的酒券兑换引擎（`src/rules/voucher-rules.js`）
业务规则要求：`< 39 元` 商品扣 `0.5` 张酒券，`≥ 39 元` 扣 `1.0` 张，单笔至少使用 `1` 张；且「自助 3 小时畅饮」「呕吐清洁费」「SHISHA 水烟」三类商品照常支持现金/余额售卖，但**严禁使用酒券兑换**。

1. **半张整数单位运算**：将所有酒券消耗统一换算为整数半张单位（`1 unit = 0.5 张`，`2 units = 1.0 张`），并用 `Number.isSafeInteger()` 校验，彻底规避 JavaScript 浮点精度漂移。
2. **前后端双拦截 + 防改名正则兜底**：前台菜单直接置灰禁兑商品；后端 `isVoucherExcludedCategory()` 同时校验分类 ID、后台修改后的分类名以及商品名称正则（`/自助\s*[3三]\s*小时|呕吐清洁|SHISHA|水烟/i`），防止运营误改分类名导致规则穿透。
3. **防套利校验**：显式禁止「用酒券兑换酒券类 SKU」。

### 步骤二：四套独立资产流水隔离设计（`src/rules/asset-rules.js`、`wallet-rules.js`）
| 流水表名 | 资产类型 | 允许变动 | 核心不变量 |
| :--- | :--- | :--- | :--- |
| `balance_ledger` | 现金储值余额（CNY） | 微信支付核验入账、订单扣款、授权退款 | 严禁负余额；每笔入账强绑定外部唯一 `transaction_id` |
| `coin_ledger` | 店内活动代币（AP） | 余额兑换、活动赠送、桌台核销 | 不可直接提现，与现金负债严格分账 |
| `point_ledger` | 可消费酒量值 | 消费结算发放、商城兑换 | 原单退款/撤销时原子回滚 |
| `member_points_ledger` | 抽奖与 VIP 等级积分 | `1000` 积分/次抽奖、等级累积 | 与 `point_ledger` 解耦，用户兑奖不会导致 VIP 降级 |

### 步骤三：微信支付 Webhook 幂等与首充防并发（`src/payment/orderService.js`、`src/rules/recharge-rules.js`）
1. **回调防重（Idempotency）**：微信支付在未收到 HTTP 200 前会多次重试推送。`orderService.js` 以微信侧 `transaction_id` 作为唯一幂等键，重复通知直接安全返回，杜绝双倍入账。
2. **首充赠送防并发刷单**：四档首充赠送（`200` 送 `10+2万`、`500` 送 `50+6万`、`1000` 送 `150+16万`、`3000` 送 `600+60万`）不信任前端标志位，而是在入账事务中核验用户历史已结算 `recharge_requests` 笔数，仅首笔触发赠送，后续充值只到账本金。
3. **双端规则强一致**：云函数 `bookingApi/recharge-rules.js` 与独立 HTTP 支付服务 `orderService.js` 保持完全一致的档位边界校验。

### 步骤四：React + Vite 运营后台与硬件小票打印（`src/admin/`）
- **`Orders.jsx`**：桌台实时订单看板、支付方式筛选、热敏小票打印队列与异常重试状态追踪。
- **`Members.jsx`**：会员检索、四套独立账本逐笔审计与人工调账留痕。
- **`WineStorage.jsx`**：实体存酒柜全生命周期管理（存入、余量更新、12 位绑定码核销、到期提醒）。

---

## 5. 仓库目录结构

```text
hospitality-miniprogram-platform/
├── README.md                                  # 英文完整文档
├── README.zh-CN.md                            # 中文完整文档
├── docs/screenshots/                          # 4 张前后端脱敏界面截图
├── src/
│   ├── rules/
│   │   ├── voucher-rules.js                   # 酒券半张整数引擎与三分类禁兑拦截
│   │   ├── recharge-rules.js                  # 首充四档赠送与边界校验
│   │   ├── wallet-rules.js                    # 钱包余额校验规则
│   │   ├── asset-rules.js                     # 四账本资产操作封装
│   │   └── mvp-service.js                     # MVP 商城扣减与小票打印联动
│   ├── payment/
│   │   └── orderService.js                    # 微信支付回调幂等结算服务
│   └── admin/
│       ├── Orders.jsx                         # React/Vite 实时订单与打印后台
│       ├── Members.jsx                        # React/Vite 会员四账本审计后台
│       └── WineStorage.jsx                    # React/Vite 存酒柜管理后台
└── tests/
    ├── voucher-deduction.test.js              # 酒券边界与禁兑回归测试
    └── payment-transaction-compat.test.js     # 支付事务与账本兼容性测试
```

---

## 6. 开源前脱敏审计清单
- [x] 已清除所有真实微信 AppID 与云开发环境 ID（统一替换为 `wx_REDACTED_APPID`、`cloud1-REDACTED-ENV`）。
- [x] 已清除所有真实后台访问域名与微信支付商户密钥。
- [x] 已清除所有客户手机号、OpenID 与真实经营流水。
- [x] 已将真实门店品牌脱敏为 `Venue-A` / `Venue-B`。
