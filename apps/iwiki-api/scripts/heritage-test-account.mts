/** 传承库测试账号名单维护：list / mark <userId> [note] / unmark <userId>。需要 IWIKI_DATA_DIR。 */
import { db, initSchema } from "../src/db/init.js";
import { initHeritageSchema } from "../src/services/heritage/schema.js";

const args = process.argv.slice(2);
const [command, userId, note] = args;
if (!process.env.IWIKI_DATA_DIR) throw new Error("需要显式 IWIKI_DATA_DIR");
initSchema();
initHeritageSchema(db);

if (command === "list") {
  const rows = db
    .prepare(
      "SELECT a.userId,u.name AS userName,a.note,a.createdAt FROM heritage_test_accounts a JOIN users u ON u.id=a.userId ORDER BY a.createdAt",
    )
    .all();
  console.log(JSON.stringify(rows, null, 2));
} else if (command === "mark") {
  if (!userId) throw new Error("mark 需要 userId");
  const target = db.prepare("SELECT id,name FROM users WHERE id=?").get(userId);
  if (!target) throw new Error(`用户不存在：${userId}`);
  db.prepare(
    "INSERT INTO heritage_test_accounts(userId,note,createdAt) VALUES (?,?,?) ON CONFLICT(userId) DO NOTHING",
  ).run(userId, note ?? "operator test account", new Date().toISOString());
  console.log(`已开通测试身份切换：${userId}(${(target as any).name})`);
} else if (command === "unmark") {
  if (!userId) throw new Error("unmark 需要 userId");
  db.prepare("DELETE FROM heritage_test_accounts WHERE userId=?").run(userId);
  console.log(`已关闭测试身份切换：${userId}`);
} else {
  console.error(
    "用法：node --import tsx scripts/heritage-test-account.mts list | mark <userId> [note] | unmark <userId>",
  );
  process.exit(2);
}
db.close();
