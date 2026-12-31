const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function harness(redemption, responses = [{ errorcode: 0 }]) {
  const rows = new Map();
  rows.set(`mvp_redemptions/${redemption.id}`, redemption);
  const printed = [];
  const db = {
    collection(name) {
      return {
        where(filter) {
          return {
            limit() { return this; },
            async get() {
              const data = [...rows.entries()]
                .filter(([key, value]) => key.startsWith(`${name}/`) && Object.entries(filter || {}).every(([field, expected]) => value[field] === expected))
                .map(([, value]) => value);
              return { data };
            },
          };
        },
        doc(id) {
          const key = `${name}/${id}`;
          return {
            async get() {
              if (!rows.has(key)) throw new Error("document does not exist");
              return { data: rows.get(key) };
            },
            async set({ data }) { rows.set(key, data); },
            async update({ data }) { rows.set(key, { ...rows.get(key), ...data }); },
          };
        },
      };
    },
    async runTransaction(work) { return work(db); },
  };
  let responseIndex = 0;
  const https = {
    request(_options, callback) {
      const response = {
        statusCode: 200,
        setEncoding() {},
        on(event, handler) { if (event === "data") this.onData = handler; if (event === "end") this.onEnd = handler; },
      };
      const request = {
        on() {},
        write(body) { printed.push(new URLSearchParams(body).get("content")); },
        end() {
          const payload = responses[Math.min(responseIndex++, responses.length - 1)];
          setImmediate(() => { callback(response); response.onData?.(JSON.stringify(payload)); response.onEnd?.(); });
        },
      };
      return request;
    },
  };
  const context = {
    exports: {},
    Buffer,
    process: { env: { SPYUN_APPID: "app", SPYUN_APPSECRET: "secret", SPYUN_PRINTER_SN: "sn" } },
    URLSearchParams,
    require(name) {
      if (name === "wx-server-sdk") return { init() {}, DYNAMIC_CURRENT_ENV: "dynamic", database: () => db };
      if (name === "https") return https;
      return require(name);
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../cloudfunctions/printOrder/index.js"), "utf8"), context);
  return { main: context.exports.main, rows, printed };
}

test("completed MVP physical redemption prints the required receipt once", async () => {
  const redemption = { id: "mvp_redeem_1", status: "completed", userName: "Tequila", phoneLast4: "1234", tableName: "吧一", productName: "AP × Zippo打火机", cost: 8, kind: "physical", drinkPoints: 0, createdAt: 1760000000000 };
  const app = harness(redemption);
  const first = await app.main({ mvpRedemptionId: redemption.id });
  const second = await app.main({ mvpRedemptionId: redemption.id });
  assert.equal(first.ok, true);
  assert.equal(second.replayed, true);
  assert.equal(app.printed.length, 1);
  assert.match(app.printed[0], /MVP商城兑换/);
  assert.match(app.printed[0], /实物到店领取/);
  assert.match(app.printed[0], /消耗：8 MVP值/);
  assert.equal(app.rows.get(`print_jobs/mvp_${redemption.id}`).status, "printed");
});

test("completed MVP drink redemption receipt shows account credit", async () => {
  const redemption = { id: "mvp_redeem_2", status: "completed", userName: "客人", phone: "13800138000", tableName: "吧二", productName: "30000酒量值", cost: 1, kind: "drink", drinkPoints: 30000, createdAt: 1760000000000 };
  const app = harness(redemption);
  const result = await app.main({ mvpRedemptionId: redemption.id });
  assert.equal(result.ok, true);
  assert.match(app.printed[0], /酒量值已入客户账户/);
  assert.match(app.printed[0], /到账酒量值：30000/);
  assert.match(app.printed[0], /手机号后四位：8000/);
});

test("MVP抽奖机会小票显示到账1次且重复打印不重出", async () => {
  const redemption = { id: "mvp_draw_1", status: "completed", productName: "一次抽奖机会", cost: 1, kind: "draw", drawPoints: 1000, createdAt: Date.now() };
  const app = harness(redemption);
  assert.equal((await app.main({ mvpRedemptionId: redemption.id })).ok, true);
  assert.equal((await app.main({ mvpRedemptionId: redemption.id })).replayed, true);
  assert.equal(app.printed.length, 1);
  assert.match(app.printed[0], /到账抽奖机会：1次（1000抽奖积分）/);
  assert.doesNotMatch(app.printed[0], /实物到店领取/);
});
test("incomplete or missing MVP redemption is never printed", async () => {
  const app = harness({ id: "mvp_redeem_3", status: "pending" });
  assert.equal((await app.main({ mvpRedemptionId: "mvp_redeem_3" })).skipped, true);
  assert.match((await app.main({ mvpRedemptionId: "missing" })).error, /不存在/);
  assert.equal(app.printed.length, 0);
});

test("print failure stays retryable without changing completed redemption", async () => {
  const redemption = { id: "mvp_redeem_4", status: "completed", productName: "AP × Zippo打火机", cost: 8, kind: "physical", createdAt: Date.now() };
  const app = harness(redemption, [{ errorcode: 1, errormsg: "打印机忙" }, { errorcode: 0 }]);
  const failed = await app.main({ mvpRedemptionId: redemption.id });
  const retried = await app.main({ mvpRedemptionId: redemption.id });
  assert.equal(failed.ok, false);
  assert.equal(retried.ok, true);
  assert.equal(app.rows.get(`mvp_redemptions/${redemption.id}`).status, "completed");
  assert.equal(app.printed.length, 2);
});

test("issued physical lottery prize prints once and retries, non-physical prize skips", async () => {
  const physical = { id: "benefit_claim_physical", status: "issued", userName: "客人", phone: "13800138000", tableName: "吧三", prize: { type: "physical", name: "桌游压牌器", amount: 2 }, createdAt: 1760000000000 };
  const app = harness({ id: "mvp_unused", status: "completed" });
  app.rows.set(`member_benefit_claims/${physical.id}`, physical);
  const first = await app.main({ memberBenefitClaimId: physical.id });
  const second = await app.main({ memberBenefitClaimId: physical.id });
  assert.equal(first.ok, true);
  assert.equal(second.replayed, true);
  assert.equal(app.printed.length, 1);
  assert.match(app.printed[0], /抽奖实物中奖/);
  assert.match(app.printed[0], /桌游压牌器 x2/);

  const digital = { id: "benefit_claim_ap", status: "issued", prize: { type: "ap", name: "8 AP值" } };
  app.rows.set(`member_benefit_claims/${digital.id}`, digital);
  const skipped = await app.main({ memberBenefitClaimId: digital.id });
  assert.equal(skipped.ok, true);
  assert.equal(skipped.skipped, true);
  assert.equal(app.printed.length, 1);
});

test("voucher and snack redemptions use an idempotent print job and retry failures", async () => {
  const app = harness({ id: "mvp_unused", status: "completed" }, [{ errorcode: 1, errormsg: "打印机忙" }, { errorcode: 0 }]);
  app.rows.set("voucher_redemptions/redeem_voucher", { id: "redeem_voucher", status: "待领取", userName: "客人", phoneLast4: "1234", productName: "39元饮品", productPrice: 39, usedVoucherCount: 1, createdAt: Date.now() });
  const failed = await app.main({ redemptionId: "redeem_voucher" });
  const retried = await app.main({ redemptionId: "redeem_voucher" });
  const replayed = await app.main({ redemptionId: "redeem_voucher" });
  assert.equal(failed.ok, false);
  assert.equal(retried.ok, true);
  assert.equal(replayed.replayed, true);
  assert.equal(app.printed.length, 2);
  assert.equal(app.rows.get("print_jobs/redeem_redeem_voucher").status, "printed");

  app.rows.set("snack_gift_redemptions/redeem_snack", { id: "redeem_snack", status: "已领取", userName: "客人", productName: "小吃礼包", quantity: 1, createdAt: Date.now() });
  assert.equal((await app.main({ redemptionId: "redeem_snack" })).ok, true);
});

test("failed or cancelled redemption is not printed", async () => {
  const app = harness({ id: "mvp_unused", status: "completed" });
  app.rows.set("voucher_redemptions/redeem_cancelled", { id: "redeem_cancelled", status: "已取消", createdAt: Date.now() });
  const result = await app.main({ redemptionId: "redeem_cancelled" });
  assert.equal(result.skipped, true);
  assert.equal(app.printed.length, 0);
});
