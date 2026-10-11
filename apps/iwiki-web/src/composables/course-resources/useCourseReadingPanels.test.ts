import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ref } from 'vue';
import { useCourseReadingPanels } from './useCourseReadingPanels';

test('course-only collapsed comment panel can reopen without changing ordinary document preferences', () => {
  const course = ref(false), hostComments = ref(true);
  const panel = useCourseReadingPanels(course, hostComments);
  assert.equal(panel.comments.value, true);
  course.value = true;
  panel.comments.value = false;
  assert.equal(panel.comments.value, false);
  assert.equal(hostComments.value, true);
  course.value = false;
  assert.equal(panel.comments.value, true);
});
