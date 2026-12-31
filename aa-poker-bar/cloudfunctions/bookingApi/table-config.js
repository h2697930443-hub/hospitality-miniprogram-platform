const TABLES = ["外一", "外二", "窗一", "窗二", "窗三", "门口一", "门口二", "吧一", "吧二", "吧三", "吧四", "吧五", "吧六", "过道一", "懒人沙发一", "懒人沙发二", "大沙发", "小沙发", "德州一", "德州二", "德州三", "内一", "内二", "内三"].map((name, index) => ({ id: `table-${String(index + 1).padStart(2, "0")}`, name }));
const TABLE_MAP = Object.fromEntries(TABLES.map((table) => [table.id, table]));
module.exports = { TABLES, TABLE_MAP };
