import { useEffect, useMemo, useState } from "react";
import { addDoc, consumeWine, getCollection, getErrorMessage } from "../utils/cloud";

const field = {
  padding: 10,
  border: "1px solid #ddd",
  borderRadius: 10,
  background: "#fff",
  width: "100%",
  minWidth: 0
};

const statusText = {
  stored: "已存",
  consumed: "已取完",
  frozen: "冻结"
};

export default function WineStorage() {
  const [items, setItems] = useState([]);
  const [members, setMembers] = useState([]);
  const [goods, setGoods] = useState([]);
  const [message, setMessage] = useState("");
  const [filters, setFilters] = useState({ category: "all", stock: "all" });
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({
    memberId: "",
    customerName: "",
    phone: "",
    productId: "",
    category: "",
    quantity: 1,
    unit: "瓶",
    status: "stored",
    remark: ""
  });

  const load = async () => {
    try {
      const [storageList, memberList, goodsList] = await Promise.all([
        getCollection("wine_storage", {}, { field: "createTime", dir: "desc" }, 200),
        getCollection("members", {}, { field: "createTime", dir: "desc" }, 200),
        getCollection("goods", {}, { field: "category", dir: "asc" }, 300)
      ]);
      const activeGoods = goodsList.filter(item => item.status !== "off" && item.status !== false);
      setItems(storageList);
      setMembers(memberList);
      setGoods(activeGoods);
      setForm(prev => ({
        ...prev,
        memberId: prev.memberId,
        productId: prev.productId || activeGoods[0]?._id || activeGoods[0]?.id || "",
        category: prev.category || activeGoods[0]?.category || ""
      }));
      setMessage("");
    } catch (e) {
      setMessage("存酒读取失败：" + getErrorMessage(e));
    }
  };

  useEffect(() => { load(); }, []);

  const categories = useMemo(() => {
    return Array.from(new Set(goods.map(item => item.category || "未分类")));
  }, [goods]);

  const selectedMember = members.find(item => item._id === form.memberId);
  const selectedProduct = goods.find(item => (item._id || item.id) === form.productId);

  const visibleItems = items.filter(item => {
    const categoryOk = filters.category === "all" || (item.category || "未分类") === filters.category;
    const qty = Number(item.quantity ?? item.left ?? 0);
    const stockOk =
      filters.stock === "all" ||
      (filters.stock === "has" && qty > 0 && item.status !== "consumed") ||
      (filters.stock === "empty" && (qty <= 0 || item.status === "consumed"));
    const needle = search.trim().toLowerCase();
    const searchOk = !needle || [item.customerName, item.memberName, item.phone, item.openid, item.memberId].some(value => String(value || "").toLowerCase().includes(needle));
    return categoryOk && stockOk && searchOk;
  });

  const updateForm = (key, value) => {
    if (key === "productId") {
      const product = goods.find(item => (item._id || item.id) === value);
      setForm(prev => ({ ...prev, productId: value, category: product?.category || prev.category }));
      return;
    }
    setForm(prev => ({ ...prev, [key]: value }));
  };

  const createStorage = async () => {
    if (!selectedProduct) return setMessage("请先选择酒水");
    const quantity = Math.max(0, Number(form.quantity) || 0);
    if (quantity <= 0) return setMessage("请填写大于 0 的数量");
    try {
      await addDoc("wine_storage", {
        memberId: selectedMember?._id || "",
        openid: selectedMember?.openid || "",
        customerName: selectedMember?.name || selectedMember?.nickName || form.customerName || "散客",
        memberName: selectedMember?.name || selectedMember?.nickName || form.customerName || "散客",
        phone: selectedMember?.phone || selectedMember?.mobile || form.phone || "",
        productId: selectedProduct._id || selectedProduct.id || "",
        name: selectedProduct.name,
        wineName: selectedProduct.name,
        category: selectedProduct.category || form.category || "未分类",
        quantity,
        left: quantity,
        unit: form.unit || "瓶",
        status: form.status,
        remark: form.remark,
        createTime: new Date().toISOString(),
        updateTime: new Date().toISOString()
      });
      setForm(prev => ({ ...prev, quantity: 1, remark: "", customerName: "", phone: "" }));
      await load();
      setMessage("存酒已登记，小程序端会同步显示");
    } catch (e) {
      setMessage("新增失败：" + getErrorMessage(e));
    }
  };

  const takeOne = async item => {
    try {
      await consumeWine(item._id, 1);
      await load();
    } catch (e) {
      setMessage("取酒失败：" + getErrorMessage(e));
    }
  };

  const takeAll = async item => {
    try {
      await consumeWine(item._id, Number(item.left ?? item.quantity ?? 0));
      await load();
    } catch (e) {
      setMessage("取完失败：" + getErrorMessage(e));
    }
  };

  return (
    <div>
      <h2 style={{ fontSize: 24, fontWeight: 900, marginBottom: 16 }}>存酒管理</h2>

      <div style={{ background: "#fff", borderRadius: 16, padding: 16, marginBottom: 14 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1.1fr .9fr .9fr 1.1fr .8fr .6fr .6fr 1fr 100px", gap: 10, alignItems: "end" }}>
          <label>
            <div style={labelStyle}>会员（可选）</div>
            <select value={form.memberId} onChange={e => updateForm("memberId", e.target.value)} style={field}>
              <option value="">散客 / 不绑定会员</option>
              {members.map(member => <option key={member._id} value={member._id}>{member.name || member.nickName || "UNO会员"} {member.phone || ""}</option>)}
            </select>
          </label>
          <label><div style={labelStyle}>姓名</div><input value={form.customerName} onChange={e => updateForm("customerName", e.target.value)} placeholder="散客姓名" style={field} /></label>
          <label><div style={labelStyle}>手机号</div><input value={form.phone} onChange={e => updateForm("phone", e.target.value)} placeholder="手机号" style={field} /></label>
          <label>
            <div style={labelStyle}>酒水</div>
            <select value={form.productId} onChange={e => updateForm("productId", e.target.value)} style={field}>
              {goods.map(product => <option key={product._id || product.id} value={product._id || product.id}>{product.name}</option>)}
            </select>
          </label>
          <label>
            <div style={labelStyle}>酒的类型</div>
            <input value={form.category} onChange={e => updateForm("category", e.target.value)} style={field} />
          </label>
          <label>
            <div style={labelStyle}>数量</div>
            <input type="number" min="1" value={form.quantity} onChange={e => updateForm("quantity", e.target.value)} style={field} />
          </label>
          <label>
            <div style={labelStyle}>单位</div>
            <input value={form.unit} onChange={e => updateForm("unit", e.target.value)} style={field} />
          </label>
          <label>
            <div style={labelStyle}>备注</div>
            <input value={form.remark} onChange={e => updateForm("remark", e.target.value)} placeholder="可选" style={field} />
          </label>
          <button onClick={createStorage} style={{ height: 42, border: 0, borderRadius: 10, background: "#1a1a1a", color: "#e8b4be", fontWeight: 900 }}>登记</button>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="姓名 / 手机号查找存酒" style={{ ...field, width: 240 }} />
        <select value={filters.category} onChange={e => setFilters({ ...filters, category: e.target.value })} style={{ ...field, width: 180 }}>
          <option value="all">全部酒类型</option>
          {categories.map(category => <option key={category} value={category}>{category}</option>)}
        </select>
        <select value={filters.stock} onChange={e => setFilters({ ...filters, stock: e.target.value })} style={{ ...field, width: 180 }}>
          <option value="all">全部数量</option>
          <option value="has">仍有存酒</option>
          <option value="empty">已取完</option>
        </select>
        <button onClick={load} style={{ border: "1px solid #ddd", background: "#fff", borderRadius: 10, padding: "9px 14px", fontWeight: 800 }}>刷新</button>
      </div>

      {message && <div style={{ background: "#fff", padding: 12, borderRadius: 12, marginBottom: 12, color: message.includes("失败") ? "#c0392b" : "#666" }}>{message}</div>}
      {visibleItems.length === 0 && <div style={{ background: "#fff", borderRadius: 16, padding: 36, textAlign: "center", color: "#aaa" }}>暂无存酒记录</div>}

      {visibleItems.map(item => {
        const qty = Number(item.quantity ?? item.left ?? 0);
        return (
          <div key={item._id} style={{ background: "#fff", borderRadius: 16, padding: 18, marginBottom: 12 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1.3fr .8fr .8fr .7fr 220px", gap: 12, alignItems: "center" }}>
              <div>
                <div style={{ fontSize: 18, fontWeight: 900 }}>{item.wineName || item.name}</div>
                <div style={{ color: "#999", fontSize: 12, marginTop: 5 }}>{item.category || "未分类"} · {item.remark || "无备注"}</div>
              </div>
              <div>
                <div style={{ fontWeight: 900 }}>{item.customerName || item.memberName || "散客"}</div>
                <div style={{ color: "#999", fontSize: 12, marginTop: 5 }}>{item.phone || item.openid || item.memberId || "-"}</div>
              </div>
              <div style={{ fontSize: 18, fontWeight: 900 }}>{qty} {item.unit || "瓶"}</div>
              <div style={{ color: qty > 0 ? "#155724" : "#999", fontWeight: 900 }}>{statusText[item.status] || item.status || "已存"}</div>
              <div style={{ display: "flex", gap: 6 }}>
                {qty > 0 && <button onClick={() => takeOne(item)} style={smallButton}>取1</button>}
                {qty > 0 && <button onClick={() => takeAll(item)} style={smallButton}>取完删除</button>}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

const labelStyle = { fontSize: 12, color: "#8f7a82", fontWeight: 900, marginBottom: 6 };
const smallButton = {
  flex: 1,
  padding: "8px 6px",
  border: "1px solid #ddd",
  borderRadius: 8,
  background: "#fff",
  fontWeight: 800,
  cursor: "pointer"
};
