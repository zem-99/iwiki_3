/** QA search accepts at most 500 UTF-16 units; keep URI encoding valid at an emoji boundary. */
export function qaSearchText(value: string): string {
  return value.slice(0, 500).replace(/[\uD800-\uDBFF]$/, '');
}
