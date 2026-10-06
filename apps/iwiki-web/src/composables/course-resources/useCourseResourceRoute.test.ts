import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectScope, reactive } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import { useCourseResourceRoute } from './useCourseResourceRoute';

test('same document query supports focus, back and refreshed deep links while clearing selection',async()=>{
 const router=createRouter({history:createMemoryHistory(),routes:[{path:'/space/:spaceId/page/:pageId',component:{render:()=>null}}]});
 await router.push('/space/g1/page/index?keep=yes');
 const route=reactive({get query(){return router.currentRoute.value.query;}});let cleared=0;
 const scope=effectScope();const state=scope.run(()=>useCourseResourceRoute(route,router,()=>{cleared++;}))!;
 try{assert.equal(state.focusedKind.value,null);await state.setFocusedKind('课件');assert.equal(state.focusedKind.value,'课件');assert.equal(router.currentRoute.value.params.pageId,'index');assert.equal(router.currentRoute.value.query.keep,'yes');assert.equal(cleared,1);
 const refreshed=scope.run(()=>useCourseResourceRoute(route,router,()=>{}))!;assert.equal(refreshed.focusedKind.value,'课件');
 await state.setFocusedKind('真题');assert.equal(state.focusedKind.value,'真题');assert.equal(cleared,2);
 router.back();await new Promise(r=>setImmediate(r));assert.equal(state.focusedKind.value,'课件');assert.equal(cleared,3);
 await state.setFocusedKind(null);assert.equal(state.focusedKind.value,null);assert.equal(router.currentRoute.value.query.courseType,undefined);assert.equal(router.currentRoute.value.params.pageId,'index');
 }finally{scope.stop();}
});
