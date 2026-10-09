import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanResearchTeachingCopy } from './teaching-copy.js';
test('showcase suppresses the two prohibited disclaimer sentences and retains actual teaching event facts',()=>{
  const actual=cleanResearchTeachingCopy({intro:'算法课程每周举行教学例会。教学例子只能帮助理解，不能替代实验。',example:{note:'教学示例不是论文实验数值。',event:'教师在实验课演示了真实代码。'}});
  assert.deepEqual(actual,{intro:'算法课程每周举行教学例会。',example:{note:'',event:'教师在实验课演示了真实代码。'}});
});
