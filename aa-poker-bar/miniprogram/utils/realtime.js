// 云数据库实时监听工具：监听失败时由页面自己的轮询兜底。
function watchCollection(collection, options, onChange, onError) {
  if (!wx.cloud || !wx.cloud.database) return null;
  try {
    const db = wx.cloud.database();
    const query = options && options.where ? db.collection(collection).where(options.where) : db.collection(collection);
    return query.watch({
      onChange: (snapshot) => onChange && onChange(snapshot),
      onError: (error) => onError && onError(error)
    });
  } catch (error) {
    if (onError) onError(error);
    return null;
  }
}

function closeWatchers(page) {
  (page._watchers || []).forEach((watcher) => {
    if (watcher && typeof watcher.close === 'function') watcher.close();
  });
  page._watchers = [];
}

module.exports = { watchCollection, closeWatchers };
