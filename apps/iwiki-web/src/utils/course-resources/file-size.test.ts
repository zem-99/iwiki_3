import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatCourseFileSize } from './file-size';
test('course sizes never round a nonempty sub-KiB file to zero MiB',()=>{
 assert.equal(formatCourseFileSize(0),'0 B');assert.equal(formatCourseFileSize(3),'3 B');
 assert.equal(formatCourseFileSize(1023),'1023 B');assert.equal(formatCourseFileSize(1024),'1.0 KiB');assert.equal(formatCourseFileSize(1048576),'1.0 MiB');
});
