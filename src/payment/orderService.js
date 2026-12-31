const cloud = require('wx-server-sdk');
const crypto = require('crypto');

cloud.init({ env: 'cloud1-REDACTED-ENV' });
const db = cloud.database();
const $ = db.command;
// 与 bookingApi/recharge-rules.js 保持一致：已支付或已确认的充值都算“已充值过”。该服务独立部署，不能引用别的云函数目录。
async function hasPriorSuccessfulRecharge(database, openid, excludeId = '') {
    for (const status of ['已支付', '已确认']) {
        const result = await database.collection('recharge_requests').where({ openid, status }).limit(20).get();
        if ((result.data || []).some(row => row.id !== excludeId)) return true;
    }
    return false;
}
const walletLockId = openid => `wallet_${crypto.createHash('sha256').update(openid).digest('hex')}`;
async function touchWalletLock(transaction, openid, now) {
    const ref = transaction.collection('wallet_locks').doc(walletLockId(openid));
    try { await ref.update({ data: { updatedAt: now } }); }
    catch (_) { await ref.set({ data: { openid, updatedAt: now } }); }
}
// Payment callbacks can overlap (for example, a retry from the client and the
// WeChat notification). Retry only CloudBase's transient transaction lock.
async function runTransactionWithRetry(work, attempts = 4) {
    let lastError;
    for (let index = 0; index < attempts; index += 1) {
        try {
            return await db.runTransaction(work);
        } catch (error) {
            lastError = error;
            const message = String(error && (error.message || error.errMsg) || '');
            if (!/TransactionBusy|TRANSACTION_BUSY|501001/i.test(message) || index === attempts - 1) throw error;
            await new Promise(resolve => setTimeout(resolve, 150 * (index + 1)));
        }
    }
    throw lastError;
}

function chinaDayRange(timestamp) {
    const offset = 8 * 60 * 60 * 1000;
    const shifted = new Date(timestamp + offset);
    const key = `${shifted.getUTCFullYear()}${String(shifted.getUTCMonth() + 1).padStart(2, '0')}${String(shifted.getUTCDate()).padStart(2, '0')}`;
    const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - offset;
    return { key, start, end: start + 86400000 };
}

async function grantDrinkPoints(order, paidAt) {
    if (!order.openid) return;
    const points = Math.floor(Math.max(0, Number(order.total || 0)) * 260);
    if (!points) return;
    const id = `spend_drink_${order.id}`;
    try { await db.collection('point_ledger').doc(id).get(); }
    catch (_) { await db.collection('point_ledger').doc(id).set({ data: { id, userId: order.openid, openid: order.openid, userName: order.userName || '到店顾客', type: 'gift', points, status: '已确认', reason: '消费赠送酒量值（每1元260酒量值）', createdAt: paidAt, confirmedAt: paidAt, source: 'spend_drink_points', sourceOrderId: order.id } }); }
}

async function grantWineVouchers(order, paidAt) {
    const items = Array.isArray(order.items) ? order.items : [];
    const count = items.reduce((sum, item) => sum + (item.productType === 'voucher' || item.id === 'wine-voucher-78' || item.category === '酒券' || /酒券/.test(item.name || '') ? Math.max(1, Number(item.count) || 1) : 0), 0);
    if (!order.openid || !count) return;
    for (let index = 1; index <= count; index += 1) {
        const voucher = { id: `voucher_${order.id}_${index}`, openid: order.openid, sourceOrderId: order.id, sequence: index, batchValue: 78, faceValue: 78, totalUnits: 2, usedUnits: 0, voucherType: 'wine', status: 'available', createdAt: paidAt, updatedAt: paidAt };
        try { await db.collection('wine_vouchers').doc(voucher.id).get(); }
        catch (_) { await db.collection('wine_vouchers').doc(voucher.id).set({ data: voucher }); }
    }
}
async function queuePrint(orderId) {
    try {
        const result = await cloud.callFunction({ name: 'printOrder', data: { orderId } });
        const payload = result && result.result ? result.result : result;
        if (!payload || payload.ok !== true) console.warn('[printOrder] rejected:', payload && payload.error || 'unknown error');
        return payload;
    } catch (error) {
        // Printing must not make a successful payment callback fail or be retried.
        console.warn('[printOrder] invoke failed:', error.message || error);
        return { ok: false, error: error.message || '打印调用失败' };
    }
}

class OrderService {
    async preparePayment(orderId, openid) {
        if (!orderId || !openid) throw new Error('订单信息无效');
        const result = await db.collection('orders').where({ id: String(orderId), openid }).limit(1).get();
        const order = result.data && result.data[0];
        if (order) {
            if (!['待支付', '待微信补款'].includes(order.status)) throw new Error('订单状态不可支付');
            const total = Math.round(Number(order.status === '待微信补款' ? order.wechatDue : order.total) * 100);
            if (!Number.isInteger(total) || total <= 0) throw new Error('订单金额无效');
            return { description: 'Venue-A 店内点单', out_trade_no: order.id, amount: { total, currency: 'CNY' }, payer: { openid } };
        }
        const rechargeResult = await db.collection('recharge_requests').where({ id: String(orderId), openid }).limit(1).get();
        const recharge = rechargeResult.data && rechargeResult.data[0];
        if (!recharge) throw new Error('订单不存在或无权支付');
        if (recharge.status !== '待支付') throw new Error('充值单状态不可支付');
        const total = Math.round(Number(recharge.amount) * 100);
        if (!Number.isInteger(total) || total <= 0) throw new Error('订单金额无效');
        return { description: 'Venue-A 会员余额充值', out_trade_no: recharge.id, amount: { total, currency: 'CNY' }, payer: { openid } };
    }

    async handlerUnified(params) {
        const result = await db.collection('orders').where({ id: params.out_trade_no, openid: params.payer?.openid || '' }).limit(1).get();
        const order = result.data && result.data[0];
        if (order) {
            const due = order.status === '待微信补款' ? Number(order.wechatDue) : Number(order.total);
            if (!['待支付', '待微信补款'].includes(order.status) || Math.round(due * 100) !== Number(params.amount?.total)) throw new Error('订单下单校验失败');
            return true;
        }
        const rechargeResult = await db.collection('recharge_requests').where({ id: String(params.out_trade_no || ''), openid: params.payer?.openid || '' }).limit(1).get();
        const recharge = rechargeResult.data && rechargeResult.data[0];
        if (!recharge || recharge.status !== '待支付' || Math.round(Number(recharge.amount) * 100) !== Number(params.amount?.total)) throw new Error('充值下单校验失败');
        return true;
    }

    async handlerUnifiedTrigger(params) {
        if (!params || params.trade_state !== 'SUCCESS' || !params.out_trade_no) return true;
        const result = await db.collection('orders').where({ id: String(params.out_trade_no) }).limit(1).get();
        const found = result.data && result.data[0];
        if (!found) return this.settleRecharge(params);
        // Keep identifying a split order after it has been paid so duplicate callbacks
        // are validated against the WeChat remainder, not the original order total.
        const splitPayment = found.paymentMethod === 'ap_split';
        const expectedCents = Math.round(Number(splitPayment ? found.wechatDue : found.total) * 100);
        if (expectedCents !== Number(params.amount?.total)) throw new Error('支付金额不一致');
        if (params.payer?.openid && found.openid !== params.payer.openid) throw new Error('支付用户不一致');
        const paidAt = Date.now();
        let actualPaidAt = Number(found.paidAt || paidAt);
        await runTransactionWithRetry(async transaction => {
            const snapshot = await transaction.collection('orders').doc(found._id).get();
            const order = snapshot.data;
            if (order.status === '已支付') { actualPaidAt = Number(order.paidAt || actualPaidAt); return; }
            // 取消是终态：支付回调可能晚到，但不能让已取消订单复活并产生可履约订单。
            if (order.status !== '待支付' && !(order.status === '待微信补款' && order.paymentMethod === 'ap_split')) throw new Error('订单状态异常');
            await transaction.collection('orders').doc(found._id).update({ data: { status: '已支付', paidAt, updatedAt: paidAt, transactionId: params.transaction_id || '', paymentMethod: splitPayment ? 'ap_split' : 'wechat', wechatPaid: Number((expectedCents / 100).toFixed(2)), cancelledAt: null } });
            actualPaidAt = paidAt;
        });
        const paidOrder = { ...found, status: '已支付', paymentMethod: splitPayment ? 'ap_split' : 'wechat', wechatPaid: Number((expectedCents / 100).toFixed(2)), paidAt: actualPaidAt };
        await grantDrinkPoints(paidOrder, actualPaidAt);
        await grantWineVouchers(paidOrder, actualPaidAt);
        await queuePrint(paidOrder.id);
        return true;
    }

    async settleRecharge(params) {
        const result = await db.collection('recharge_requests').where({ id: String(params.out_trade_no) }).limit(1).get();
        const found = result.data && result.data[0];
        if (!found) throw new Error('支付订单不存在');
        const amount = Number(found.amount);
        if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== Number(params.amount?.total)) throw new Error('充值金额不一致');
        if (params.payer?.openid && found.openid !== params.payer.openid) throw new Error('充值用户不一致');
        const paidAt = Date.now();
        await runTransactionWithRetry(async transaction => {
            await touchWalletLock(transaction, found.openid, paidAt);
            const requestRef = transaction.collection('recharge_requests').doc(found._id);
            const snapshot = await requestRef.get();
            const request = snapshot.data;
            if (request.status !== '已支付' && request.status !== '待支付') throw new Error('充值单状态异常');
            // 仅第一笔支付成功的充值赠送余额和酒量值；回调重试沿用首次判定结果。
            let firstRecharge = request.firstRecharge;
            if (request.status === '待支付') {
                firstRecharge = !(await hasPriorSuccessfulRecharge(db, request.openid, request.id));
                const patch = { status: '已支付', paidAt, updatedAt: paidAt, transactionId: params.transaction_id || '', paymentMethod: 'wechat', firstRecharge };
                if (!firstRecharge) { patch.bonusBalance = 0; patch.bonusPoints = 0; patch.gift = 0; request.bonusBalance = 0; request.bonusPoints = 0; request.gift = 0; }
                await requestRef.update({ data: patch });
            } else if (firstRecharge === false) { request.bonusBalance = 0; request.bonusPoints = 0; request.gift = 0; }
            const ledgerId = `online_recharge_${request.id}`;
            const ledgerRef = transaction.collection('balance_ledger').doc(ledgerId);
            try { await ledgerRef.get(); }
            catch (_) {
                await ledgerRef.set({ data: { id: ledgerId, openid: request.openid, type: 'recharge', amount: Number(request.amount), gift: 0, change: Number(request.amount), reason: `在线充值 ¥${Number(request.amount).toFixed(2)}`, status: '已确认', source: 'online_recharge', rechargeId: request.id, transactionId: params.transaction_id || '', createdAt: Number(request.paidAt || paidAt) } });
            }
            const bonusBalance = Math.max(0, Number(request.bonusBalance ?? request.gift ?? 0));
            if (bonusBalance > 0) {
                const bonusId = `recharge_bonus_balance_${request.id}`;
                const bonusRef = transaction.collection('balance_ledger').doc(bonusId);
                try { await bonusRef.get(); }
                catch (_) { await bonusRef.set({ data: { id: bonusId, openid: request.openid, type: 'recharge_gift', amount: bonusBalance, gift: bonusBalance, change: bonusBalance, reason: `充值赠送余额 ¥${bonusBalance.toFixed(2)}`, status: '已确认', source: 'recharge_bonus', rechargeId: request.id, createdAt: Number(request.paidAt || paidAt) } }); }
            }
            const bonusPoints = Math.max(0, Math.floor(Number(request.bonusPoints || 0)));
            if (bonusPoints > 0) {
                const pointsId = `recharge_bonus_points_${request.id}`;
                // Historical rewards in the old lottery ledger must not be issued again on callback retries.
                const legacyReward = await transaction.collection('member_points_ledger').doc(pointsId).get().catch(() => null);
                if (legacyReward && legacyReward.data) return;
                const pointsRef = transaction.collection('point_ledger').doc(pointsId);
                try { await pointsRef.get(); }
                catch (_) { await pointsRef.set({ data: { id: pointsId, openid: request.openid, userId: request.openid, type: 'gift', points: bonusPoints, status: '已确认', reason: `充值赠送酒量值 ${bonusPoints}`, source: 'recharge_bonus', rechargeId: request.id, createdAt: Number(request.paidAt || paidAt), confirmedAt: Number(request.paidAt || paidAt), updatedAt: Number(request.paidAt || paidAt) } }); }
            }
        });
        return true;
    }

    async handlerRefund() { return true; }
    async handlerRefundTrigger() { return true; }
    async handlerTransfer() { return false; }
    async handlerTransferTrigger() { return false; }
}

module.exports = OrderService;
