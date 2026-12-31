import { useEffect, useState } from "react";
import { getCollection, getErrorMessage, syncTableOccupancy, updateDoc, updateOrderStatus } from "../utils/cloud";

const STATUS = {
  pending: { label: "待接单", color: "#856404", bg: "#fff3cd" },
  accepted: { label: "已接单", color: "#004085", bg: "#cce5ff" },
  making: { label: "制作中", color: "#c75b2a", bg: "#ffe5cc" },
  completed: { label: "已完成", color: "#155724", bg: "#d4edda" }
};
const money = value => `¥${Number(value || 0).toFixed(2)}`;
const dateTime = value => value ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "—";
const orderCode = value => value ? String(value).slice(-10).toUpperCase() : "—";

export default function Orders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [keyword, setKeyword] = useState("");

  const load = async () => {
    setLoading(true);
    setMessage("");
    try {
      // Do not block the order list on occupancy repair. A large historical
      // order set can make that maintenance call exceed the gateway timeout.
      const latestOrders = await getCollection("orders", {}, { field: "createTime", dir: "desc" });
      setOrders(latestOrders);
      setLoading(false);
      syncTableOccupancy().catch(error => {
        console.warn("[Orders] table occupancy sync skipped:", error);
      });
      return;
    } catch (e) {
      console.error(e);
      setMessage("订单读取失败：" + getErrorMessage(e));
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const doUpdate = async (id, status) => {
    const data = { orderStatus: status };
    if (status === "completed") data.paymentStatus = "paid";
    setLoading(true);
    setMessage("");
    try {
      await updateOrderStatus(id, status);
      const order = orders.find(o => o._id === id);
      const tableName = order?.tableName || order?.tableNo || order?.table;
      if (tableName) {
        const tables = await getCollection("tables", { name: tableName }, null, 1);
        if (tables.length > 0) {
          if (["accepted", "making"].includes(status)) {
            await updateDoc("tables", tables[0]._id, {
              status: "occupied",
              currentOrderId: id,
              currentReservationId: "",
              reservedName: "",
              reservedTime: ""
            });
          }
          if (status === "completed") {
            await updateDoc("tables", tables[0]._id, { status: "available", currentOrderId: "" });
          }
        }
      }
      await load();
    } catch (e) {
      setMessage("操作失败：" + getErrorMessage(e));
      setLoading(false);
    }
  };

  if (loading) return <div style={{ textAlign: "center", padding: 40, color: "#999" }}>加载中...</div>;
  const statusOptions = [
    { key: "all", label: "全部" },
    { key: "pending", label: "待接单" },
    { key: "accepted", label: "已接单" },
    { key: "making", label: "制作中" },
    { key: "completed", label: "已完成" }
  ];
  const visibleOrders = orders.filter(order => {
    const q = keyword.trim().toLowerCase();
    const text = [order._id, order.memberName, order.phone, order.tableName, order.tableNo, order.table].join(" ").toLowerCase();
    return (statusFilter === "all" || order.orderStatus === statusFilter) && (paymentFilter === "all" || (order.paymentStatus || "unpaid") === paymentFilter) && (!q || text.includes(q));
  });

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
        <h2 style={{ fontSize: 24, fontWeight: 800 }}>订单管理</h2>
        <button onClick={load} style={{ background: "transparent", border: "1.5px solid #ccc", borderRadius: 8, padding: "6px 16px", fontSize: 13, color: "#666", cursor: "pointer" }}>刷新</button>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        {statusOptions.map(item => (
          <button
            key={item.key}
            onClick={() => setStatusFilter(item.key)}
            style={{
              border: "1.5px solid #1a1a1a",
              borderRadius: 999,
              padding: "8px 14px",
              background: statusFilter === item.key ? "#1a1a1a" : "#fff",
              color: statusFilter === item.key ? "#e8b4be" : "#1a1a1a",
              fontWeight: 900
            }}
          >
            {item.label}
          </button>
        ))}
      </div>
      <input value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="搜索订单号、会员、手机号或桌位" style={{ width: "100%", boxSizing: "border-box", padding: 11, border: "1px solid #ddd", borderRadius: 10, marginBottom: 14 }} />
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14, color: "#888", fontSize: 13 }}>
        <span>支付状态</span>
        {[{ key: "all", label: "全部" }, { key: "paid", label: "已支付" }, { key: "unpaid", label: "未支付" }].map(item => (
          <button key={item.key} onClick={() => setPaymentFilter(item.key)} style={{ border: "1px solid #d9b9c2", borderRadius: 999, padding: "6px 12px", background: paymentFilter === item.key ? "#e8b4be" : "#fff", fontWeight: 800 }}>{item.label}</button>
        ))}
      </div>
      {message && <div style={{ background: "#fff", borderRadius: 12, padding: 12, marginBottom: 12, color: message.includes("失败") ? "#c0392b" : "#666", fontSize: 13 }}>{message}</div>}
      {visibleOrders.length === 0 && <div style={{ textAlign: "center", padding: 40, color: "#bbb" }}>暂无订单</div>}
      {visibleOrders.map(o => {
        const s = STATUS[o.orderStatus] || { label: o.orderStatus, color: "#666", bg: "#f0f0f0" };
        const tableName = o.tableName || o.tableNo || o.table || "-";
        const total = o.totalPrice ?? o.total ?? o.amount ?? 0;
        return (
          <div key={o._id} style={{ background: "#fff", borderRadius: 14, padding: 20, marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <span style={{ fontSize: 13, color: "#999", fontWeight: 700 }}>订单 #{orderCode(o._id)}</span>
              <span style={{ fontSize: 13, fontWeight: 700, color: s.color, background: s.bg, padding: "4px 10px", borderRadius: 6 }}>{s.label}</span>
            </div>
            <div style={{ fontSize: 14, color: "#666", marginBottom: 6 }}>桌位：{tableName} · 下单时间：{dateTime(o.createTime)}</div>
            <div style={{ fontSize: 13, color: o.paymentStatus === "paid" ? "#155724" : "#856404", marginBottom: 10 }}>支付：{o.paymentStatus === "paid" ? "已支付" : "未支付"}</div>
            {o.isMember && <div style={{ fontSize: 13, color: "#9c4f68", marginBottom: 10 }}>会员: {o.memberName || o.memberId || o.openid || "会员订单"}</div>}
            {o.originalTotal && Number(o.discount) < 10 && <div style={{ fontSize: 13, color: "#9c4f68", marginBottom: 10 }}>原价 ¥{o.originalTotal} · {o.discount} 折</div>}
            {(o.items || []).map((i, idx) => (
              <div key={idx} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", fontSize: 15 }}>
                <span>{i.category ? `${i.category} · ` : ""}{i.name || "未命名商品"} × {i.quantity || 0}{i.isMemberPrice ? " · 等级价" : ""}{i.discount && i.discount < 10 ? ` · ${i.discount}折` : ""}</span><span>{money(i.finalPrice || (i.price || 0) * (i.quantity || 0))}</span>
              </div>
            ))}
            <div style={{ textAlign: "right", fontSize: 18, fontWeight: 800, paddingTop: 8, marginTop: 8, borderTop: "2px solid #e8b4be" }}>合计 {money(total)}</div>
            {o.orderStatus !== "completed" && (
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                {o.orderStatus === "pending" && <button onClick={() => doUpdate(o._id, "accepted")} style={{ flex: 1, padding: 12, border: "none", borderRadius: 10, background: "#1a1a1a", color: "#e8b4be", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>接单</button>}
                {o.orderStatus === "accepted" && <button onClick={() => doUpdate(o._id, "making")} style={{ flex: 1, padding: 12, border: "none", borderRadius: 10, background: "#c75b2a", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>开始制作</button>}
                {o.orderStatus === "making" && <button onClick={() => doUpdate(o._id, "completed")} style={{ flex: 1, padding: 12, border: "none", borderRadius: 10, background: "#155724", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>完成订单</button>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
