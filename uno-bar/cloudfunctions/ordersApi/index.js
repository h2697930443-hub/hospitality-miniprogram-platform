const cloud = require("wx-server-sdk");
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

exports.main = async (event) => {
  const { action, data } = event;

  switch (action) {
    case "list":
      return (await db.collection("orders").orderBy("createTime", "desc").limit(50).get()).data;

    case "update":
      return await db.collection("orders").doc(data.id).update({ data: data.updates });

    case "dashboard":
      const [orders, tables] = await Promise.all([
        db.collection("orders").limit(100).get(),
        db.collection("tables").limit(100).get()
      ]);
      return {
        total: orders.data.length,
        pending: orders.data.filter(o => o.orderStatus === "pending").length,
        making: orders.data.filter(o => o.orderStatus === "making").length,
        occupied: tables.data.filter(t => t.status === "occupied").length,
        totalTables: tables.data.length
      };

    default:
      return { error: "unknown action" };
  }
};
