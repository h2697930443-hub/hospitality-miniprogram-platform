import cloudbase from "@cloudbase/js-sdk";

const ENV = (import.meta.env.VITE_CLOUDBASE_ENV || "").trim();
const ACCESS_KEY = (import.meta.env.VITE_CLOUDBASE_ACCESS_KEY || "").trim();
let db = null;
let status = "connecting";

async function init() {
  if (db) return db;
  if (!ENV || ENV === "你的微信云开发环境ID") {
    status = "local";
    return null;
  }
  try {
    const app = cloudbase.init({
      env: ENV,
      ...(ACCESS_KEY ? { accessKey: ACCESS_KEY } : {})
    });
    db = app.database();
    status = "connected";
    return db;
  } catch (e) {
    status = "local";
    return null;
  }
}

export function getStatus() { return status; }

export async function getCollection(name) {
  const database = await init();
  if (!database) throw new Error("云环境未连接，无法读取真实数据");
  try {
    const res = await database.collection(name).limit(100).get();
    return res.data || [];
  } catch (e) {
    console.warn("[CloudBase] query failed:", e.message);
    throw e;
  }
}

export async function updateDoc(name, id, data) {
  const database = await init();
  if (database) {
    try { await database.collection(name).doc(id).update(data); } catch (e) {}
  }
}

export async function loginAsAdmin(username, password) {
  const accounts = {
    "uno-orbit": { password: "V9m!Q2r#L7", role: "admin", name: "主管理员" },
    "uno-slate": { password: "P4x@N8k!S2", role: "admin", name: "运营管理员" },
    "uno-ember": { password: "H6r#K3w!Z9", role: "staff", name: "员工 1" },
    "uno-mica": { password: "M8q$D5v!R1", role: "staff", name: "员工 2" },
    "uno-cinder": { password: "C7n!L2p@X6", role: "staff", name: "员工 3" }
  };
  if (accounts[username] && password === accounts[username].password) {
    await init();
    const { password: _password, ...profile } = accounts[username];
    const user = { username, ...profile };
    localStorage.setItem("uno_admin_user", JSON.stringify(user));
    return user;
  }
  throw new Error("账号或密码错误");
}

export function getAdminUser() {
  try { return JSON.parse(localStorage.getItem("uno_admin_user")); }
  catch { return null; }
}

export function logout() { localStorage.removeItem("uno_admin_user"); }
