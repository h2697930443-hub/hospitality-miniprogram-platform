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
  // Sanitized placeholder for public showcase.
  // Production deployments must authenticate via server-side Cloud Functions / env-configured credentials.
  const demoPassword = (import.meta.env.VITE_DEMO_ADMIN_PASSWORD || "").trim();
  const accounts = {
    "demo-admin": { password: demoPassword, role: "admin", name: "Demo Admin" },
    "demo-staff": { password: (import.meta.env.VITE_DEMO_STAFF_PASSWORD || "").trim(), role: "staff", name: "Demo Staff" }
  };
  if (accounts[username] && accounts[username].password && password === accounts[username].password) {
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
