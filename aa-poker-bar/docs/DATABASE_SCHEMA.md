# 狗哥小程序云数据库初始化说明

适用 AppID：`wx_REDACTED_VENUE_A`。执行一次 `initDB` 会创建以下集合；重复执行不会重复插入相同商品。

| 集合 | 用途 | 主要字段 |
| --- | --- | --- |
| `admins` | 商家后台权限 | `openid`, `role`, `enabled`, `createdAt` |
| `goods` | 菜单商品 | `id`, `name`, `category`, `price`, `image`, `enabled`, `sort` |
| `orders` | 顾客订单 | `orderNo`, `openid`, `items`, `totalAmount`, `status`, `createdAt`, `paidAt` |
| `users` | 微信用户资料 | `openid`, `nickname`, `avatarUrl`, `createdAt`, `updatedAt` |
| `members` | 会员及酒量值余额 | `openid`, `level`, `growthValue`, `wineValue`, `updatedAt` |
| `payments` | 支付流水 | `orderNo`, `transactionId`, `amount`, `status`, `createdAt` |
| `recharge_requests` | 微信余额充值订单（固定档位；支付成功后赠送配置金额和抽奖积分） | `openid`, `tierId`, `amount`, `bonusBalance`, `bonusPoints`, `status`, `createdAt` |
| `recharge_config` | 固定充值档位和赠送余额/积分配置 | `id`, `tiers[].amount`, `tiers[].bonusBalance`, `tiers[].bonusPoints`, `updatedAt` |
| `point_ledger` | 酒量值流水（历史集合名保留） | `openid`, `change`, `balance`, `reason`, `orderNo`, `createdAt` |
| `member_points_ledger` | 抽奖积分流水（老板赠送、抽奖扣减、失败退回） | `openid`, `type`, `points`, `status`, `reason`, `source`, `claimId`, `sourceOrderId`, `createdAt` |
| `point_redemptions` | 酒量值兑换 | `openid`, `wineValue`, `item`, `status`, `createdAt` |
| `game_tasks` | 店内活动任务 | `openid`, `taskId`, `status`, `createdAt` |
| `operation_logs` | 后台操作日志 | `openid`, `action`, `target`, `createdAt` |
| `point_packages` | 酒量值套餐 | `id`, `name`, `amount`, `points`, `enabled`, `note` |
| `wine_storage` | 顾客实体存酒（老板维护、顾客只读） | `id`, `openid`, `userName`, `wineName`, `quantity`, `unit`, `note`, `enabled`, `updatedAt` |
| `wine_vouchers` | 酒券（支付成功自动发放，会员兑换后核销） | `id`, `openid`, `sourceOrderId`, `faceValue`, `status`, `redeemedProductId`, `usedAt`, `createdAt` |
| `voucher_redemptions` | 酒券兑换记录 | `id`, `voucherId`, `openid`, `productId`, `productName`, `productPrice`, `status`, `createdAt` |
| `snack_gift_redemptions` | 小吃券兑换记录 | `id`, `requestId`, `giftId`, `openid`, `productId`, `productName`, `quantity`, `status`, `createdAt`, `updatedAt` |
| `wine_ledger` | 酒量值流水兼容集合 | `openid`, `change`, `balance`, `reason`, `createdAt` |
| `ranking_snapshots` | 月度取值榜/存值榜 | `month`, `type`, `openid`, `value`, `rank`, `createdAt` |
| `member_benefit_config` | 积分抽奖福利配置（每1000积分1次） | `id`, `enabled`, `prizes`, `updatedAt` |
| `member_benefit_claims` | 每日会员福利领取记录 | `id`, `openid`, `dateKey`, `prize`, `status`, `createdAt` |
| `coin_ledger` | AP值资产流水（后台赠送或福利发放；1 AP值抵 1 元；保留旧集合名兼容） | `id`, `openid`, `change`, `balanceType`, `reason`, `source`, `claimId`, `createdAt` |
| `drink_coupons` | 福利饮品券 | `id`, `openid`, `name`, `quantity`, `status`, `expiresAt`, `claimId` |
| `wallet_locks` | 顾客余额/AP值并发结算锁 | `openid`, `updatedAt` |

初始化会导入菜单商品和一个酒量值套餐；水烟只从前台和后台商品列表隐藏，不删除云端商品记录；其他集合只创建，不伪造用户、订单、支付或管理员数据。首次创建 `recharge_config` 时写入固定档位默认赠送：200/28元/2万积分、500/88元/6万积分、1000/258元/16万积分、3000/1000元/60万积分。重复执行不会覆盖老板后来保存的赠送设置。AP值使用原 `coin_ledger` 资产流水按现存数值 1:1 解释为 AP值，旧数据不删除。旧环境真实数据不能从本地代码恢复，如需迁移必须先从旧云环境导出并校验。
