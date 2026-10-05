import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ref } from 'vue';
import { useCourseReadingPanels } from './useCourseReadingPanels';

test('course-only collapsed panels can reopen without changing ordinary document preferences', () => {
  const course = ref(false), hostOutline = ref(false), hostComments = ref(true);
  const panel = useCourseReadingPanels(course,hostOutline,hostComments);
  assert.equal(panel.outline.value,false); assert.equal(panel.comments.value,true);
  course.value=true;
  assert.equal(panel.outline.value,true); assert.equal(panel.comments.value,true);
  panel.outline.value=false; panel.comments.value=false;
  assert.equal(panel.outline.value,false); assert.equal(panel.comments.value,false);
  assert.equal(hostOutline.value,false); assert.equal(hostComments.value,true);
  course.value=false;
  assert.equal(panel.outline.value,false); assert.equal(panel.comments.value,true);
  panel.outline.value=true; assert.equal(hostOutline.value,true);
  course.value=true; assert.equal(panel.outline.value,false);
});
