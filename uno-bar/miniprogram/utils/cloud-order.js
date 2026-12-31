// UNO 云订单工具
const db = wx.cloud.database();

function createOrder(order){
  return db.collection("orders").add({
    data:{
      ...order,
      orderStatus:"pending",
      paymentStatus:"unpaid",
      createTime: new Date()
    }
  });
}

function watchOrder(orderId, callback){
  return db.collection("orders").doc(orderId).watch({
    onChange: callback,
    onError: console.error
  });
}

function updateStatus(orderId,status){
  return db.collection("orders").doc(orderId).update({
    data:{
      orderStatus:status,
      updatedAt:new Date()
    }
  });
}

module.exports={createOrder,watchOrder,updateStatus};
