/** 公开路径（无需登录即可渲染）：与路由 meta.public 配合 */
export function isPublicPath(path: string) {
  // 学生组织传承库（/bluehub）已接入真实账号体系：不再作为公开演示路径，
  // 与其他业务路由一样要求登录。Keep the segment boundary so other routes remain protected.
  return path === '/login' || path.startsWith('/join-org');
}
