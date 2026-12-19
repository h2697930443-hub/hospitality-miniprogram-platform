import { useEffect, useRef, useState } from "react";
import { addDoc, adjustMemberBalance, getAdminUser, getCollection, getErrorMessage } from "../utils/cloud";

export default function Members() {
  const [members, setMembers] = useState([]);
  const [balanceLogs, setBalanceLogs] = useState([]);
  const [form, setForm] = useState({ name: "", phone: "", balance: 0 });
  const formInputs = useRef({});
  const balanceInputs = useRef({});
  const [message, setMessage] = useState("");
  const [keyword, setKeyword] = useState("");
  const canManageBalance = getAdminUser()?.role === "admin";

  const levelFromPoints = points => {
    const value = Number(points) || 0;
    if (value >= 10000) return 5;
    if (value >= 4000) return 4;
    if (value >= 1500) return 3;
    if (value >= 500) return 2;
    if (value >= 100) return 1;
    return 0;
  };

  const discountFromLevel = level => ({ 0: 10, 1: 9.8, 2: 9.5, 3: 9.2, 4: 8.8, 5: 8.5 }[level] || 10);

  const nextLevelText = points => {
    const value = Number(points) || 0;
    const next = [
      { level: 1, threshold: 100 },
      { level: 2, threshold: 500 },
      { level: 3, threshold: 1500 },
      { level: 4, threshold: 4000 },
      { level: 5, threshold: 10000 }
    ].find(item => item.threshold > value);
    return next ? `距 LEVEL${next.level} 还差 ${next.threshold - value} 酒量值` : "已达到最高等级";
  };

  const load = async () => {
    try {
      const list = await getCollection("members", {}, { field: "createTime", dir: "desc" }, 100);
      setMembers(list);
      try {
        const logs = await getCollection("member_balance_logs", {}, { field: "createTime", dir: "desc" }, 300);
        setBalanceLogs(logs);
      } catch {
        setBalanceLogs([]);
      }
      setMessage("");
    } catch (e) {
      setMessage("会员读取失败：" + getErrorMessage(e));
    }
  };

  useEffect(() => { load(); }, []);

  const addMember = async () => {
    const currentForm = {
      name: formInputs.current.name?.value ?? "",
      phone: formInputs.current.phone?.value ?? "",
      balance: formInputs.current.balance?.value ?? "0"
    };
    if (!currentForm.name.trim()) return setMessage("请填写会员名称");
    // 酒量值只能由已完成订单累计，新建会员始终从 0 开始。
    const points = 0;
    const level = levelFromPoints(points);
    try {
      await addDoc("members", {
        ...currentForm,
        points,
        balance: canManageBalance ? (Number(currentForm.balance) || 0) : 0,
        level,
        discount: discountFromLevel(level),
        nextLevelText: nextLevelText(points),
        createTime: new Date().toISOString()
      });
      setForm({ name: "", phone: "", balance: 0 });
      Object.values(formInputs.current).forEach(input => { if (input) input.value = ""; });
      await load();
    } catch (e) {
      setMessage("新增失败：" + getErrorMessage(e));
    }
  };

  const adjustBalance = async (member, direction) => {
    const amount = Number(balanceInputs.current[member._id]?.value || "");
    if (!(amount > 0)) return setMessage("请输入大于 0 的余额金额");
    try {
      setMessage("");
      await adjustMemberBalance(member._id, direction * amount, direction > 0 ? "后台增加余额" : "后台扣减余额");
      if (balanceInputs.current[member._id]) balanceInputs.current[member._id].value = "";
      setMessage(direction > 0 ? "余额已增加" : "余额已扣减");
      await load();
    } catch (e) {
      setMessage("操作失败：" + getErrorMessage(e));
    }
  };

  const inputStyle = { padding: 10, border: "1px solid #ddd", borderRadius: 10, width: "100%", minWidth: 0, boxSizing: "border-box" };
  const labelStyle = { fontSize: 12, color: "#8f7a82", fontWeight: 900, marginBottom: 6 };
  const Field = ({ label, children }) => (
    <label>
      <div style={labelStyle}>{label}</div>
      {children}
    </label>
  );

  return (
    <div>
      <h2 style={{ fontSize: 24, fontWeight: 900, marginBottom: 16 }}>会员管理</h2>
      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 1fr .8fr 100px", gap: 10, background: "#fff", borderRadius: 16, padding: 16, marginBottom: 14, alignItems: "end" }}>
        <Field label="会员名">
          <input name="memberName" autoComplete="off" defaultValue={form.name}
            ref={node => { formInputs.current.name = node; }} placeholder="例如 张三" style={inputStyle} />
        </Field>
        <Field label="手机号">
          <input name="memberPhone" autoComplete="off" defaultValue={form.phone}
            ref={node => { formInputs.current.phone = node; }} placeholder="可选" style={inputStyle} />
        </Field>
        <Field label="余额">
            <input name="memberBalance" autoComplete="off" defaultValue={form.balance}
              ref={node => { formInputs.current.balance = node; }} type="text" inputMode="decimal" placeholder={canManageBalance ? "0" : "仅管理员可改"} disabled={!canManageBalance} style={inputStyle} />
        </Field>
        <button onClick={addMember} style={{ height: 42, border: 0, borderRadius: 10, background: "#1a1a1a", color: "#e8b4be", fontWeight: 900 }}>新增</button>
      </div>
      <div style={{ background: "#fff", padding: 14, borderRadius: 14, marginBottom: 14, color: "#666", fontSize: 13, lineHeight: 1.7 }}>
        等级规则：LEVEL0 无折扣；LEVEL1 100酒量值 98折；LEVEL2 500酒量值 95折；LEVEL3 1500酒量值 92折；LEVEL4 4000酒量值 88折；LEVEL5 10000酒量值 85折。酒量值不能抵钱，只用于升级；订单完成后按实付金额 1元=1酒量值。
      </div>
      <input value={keyword} onChange={e => setKeyword(e.target.value)} placeholder="搜索会员姓名、手机号或微信身份" style={{ width: "100%", boxSizing: "border-box", padding: 11, border: "1px solid #ddd", borderRadius: 10, marginBottom: 14 }} />
      {message && <div style={{ background: "#fff", padding: 12, borderRadius: 12, marginBottom: 12, color: message.includes("失败") ? "#c0392b" : "#666" }}>{message}</div>}
      {members.length === 0 && <div style={{ background: "#fff", borderRadius: 16, padding: 36, textAlign: "center", color: "#aaa" }}>暂无会员</div>}
      {members.filter(member => {
        const q = keyword.trim().toLowerCase();
        return !q || [member.name, member.nickName, member.phone, member.mobile, member.openid].join(" ").toLowerCase().includes(q);
      }).map(member => {
        const memberLogs = balanceLogs.filter(log => log.memberId === member._id).slice(0, 5);
        return (
        <div key={member._id} style={{ display: "grid", gridTemplateColumns: "1.5fr .7fr 1fr 1fr 1.2fr 270px", gap: 12, alignItems: "center", background: "#fff", borderRadius: 16, padding: 16, marginBottom: 10 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 900 }}>{member.name || member.nickName || "UNO会员"}</div>
            <div style={{ color: "#999", fontSize: 12, marginTop: 4 }}>{member.phone || member.mobile || "-"}</div>
            <div style={{ color: member.openid ? "#999" : "#c0392b", fontSize: 12, marginTop: 4 }}>
              {member.openid ? `已绑定微信 ${String(member.openid).slice(0, 8)}...` : "未绑定微信身份"}
            </div>
          </div>
          <div>LEVEL{member.level || levelFromPoints(member.points)}</div>
            <div>酒量值：{Number(member.points || 0).toLocaleString("zh-CN")}</div>
          <div>余额：¥{Number(member.balance || 0).toFixed(2)}</div>
          <div>{Number(member.discount || discountFromLevel(member.level || levelFromPoints(member.points))) < 10 ? `${member.discount || discountFromLevel(member.level || levelFromPoints(member.points))}折` : "无折扣"}<br /><span style={{ color: "#999", fontSize: 12 }}>{member.nextLevelText || nextLevelText(member.points)}</span></div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0 }}>
            {canManageBalance && <>
              <input
                type="text"
                inputMode="decimal"
                name={`balance-${member._id}`}
                autoComplete="off"
                defaultValue=""
                ref={node => { balanceInputs.current[member._id] = node; }}
                placeholder="金额"
                style={{ ...inputStyle, width: 76, padding: 8 }}
              />
              <button onClick={() => adjustBalance(member, 1)} style={{ padding: "8px 10px", border: 0, borderRadius: 8, background: "#1a1a1a", color: "#e8b4be", fontWeight: 900 }}>增加</button>
              <button onClick={() => adjustBalance(member, -1)} style={{ padding: "8px 10px", border: "1px solid #c0392b", borderRadius: 8, background: "#fff", color: "#c0392b", fontWeight: 900 }}>扣减</button>
            </>}
            {!canManageBalance && <span style={{ color: "#999", fontSize: 12 }}>仅可查看</span>}
          </div>
          <div style={{ gridColumn: "1 / -1", borderTop: "1px solid #f0e3e7", paddingTop: 10, color: "#777", fontSize: 12 }}>
            <strong style={{ color: "#5f4d54" }}>余额变化明细</strong>
            {memberLogs.length === 0 && <span style={{ marginLeft: 12 }}>暂无余额变动</span>}
            {memberLogs.map(log => (
              <div key={log._id || `${log.createTime}-${log.amount}`} style={{ marginTop: 5 }}>
                <span style={{ color: Number(log.amount) >= 0 ? "#218c5a" : "#c0392b", fontWeight: 900 }}>{Number(log.amount) >= 0 ? "+" : ""}¥{Number(log.amount || 0).toFixed(2)}</span>
                <span style={{ marginLeft: 10 }}>¥{Number(log.before || 0).toFixed(2)} → ¥{Number(log.after || 0).toFixed(2)}</span>
                <span style={{ marginLeft: 10 }}>{log.reason || "余额调整"}</span>
                <span style={{ marginLeft: 10, color: "#aaa" }}>{log.createTime ? new Date(log.createTime).toLocaleString("zh-CN", { hour12: false }) : ""}</span>
              </div>
            ))}
          </div>
        </div>
        );
      })}
    </div>
  );
}
