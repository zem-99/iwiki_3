import type Database from 'better-sqlite3';
import { db } from '../db/init.js';
import { pinSessionToken } from '../services/session.js';

/**
 * 测试专用：给库里每个用户 pin 一个固定会话凭证（凭证字符串 = 用户 id）。
 *
 * 生产鉴权只认服务端签发的随机 token（见 services/session.ts）——「Bearer <用户 id>」
 * 已经不再是有效凭证。既有测试大量用 `Authorization: Bearer owner` 这种写法，它们要验的
 * 是路由/权限/数据行为，不是凭证本身；所以由这里给每个测试用户建一行固定会话，
 * 请求写法与断言都不变，但走的是真实的会话校验路径（而不是被删掉的那条「按用户 id 放行」后门）。
 *
 * 凭证可被猜到，因此只允许在测试进程调用；生产代码不得 import 本模块。
 * 「用户 id 当凭证不再等于登录」这条回归由 services/session.test.ts 直接断言。
 *
 * 调用时机：initSchema() 与用户插入/seed 之后。用户是测试中途插入的，就在插入后再调一次
 * （函数幂等，重复 pin 只会刷新同一行）。
 */
export function pinTestSessionsForAllUsers(): number {
  const users = db.prepare('SELECT id FROM users').all() as { id: string }[];
  for (const user of users) pinSessionToken(user.id, user.id, { userAgent: 'test-pin' });
  return users.length;
}

/** 给另一个数据库连接（例如测试另起的子进程库）pin 一个用户的固定会话凭证 */
export function pinTestSession(database: Database.Database, userId: string): void {
  pinSessionToken(userId, userId, { userAgent: 'test-pin' }, database);
}
