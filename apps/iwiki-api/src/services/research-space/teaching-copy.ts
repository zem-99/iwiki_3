/** Suppress only the explicitly rejected stock disclaimers, preserving source facts. */
export function cleanResearchTeachingCopy<T>(value:T):T {
  if (typeof value === 'string') {
    return value.replace(/教学例子只能帮助理解，不能替代实验[。.!！]?|教学示例不是论文实验数值[。.!！]?/g,'') as T;
  }
  if (Array.isArray(value)) return value.map(item=>cleanResearchTeachingCopy(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,cleanResearchTeachingCopy(item)])) as T;
  }
  return value;
}
