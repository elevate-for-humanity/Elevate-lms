import test from 'node:test';
import assert from 'node:assert/strict';
import { isFreeCareerRoute, isCompletedLearnerRecordRoute } from '../../lib/career/free-career-routes.mjs';
import { isApprovedPaidEnrollment, hasCompletedLearnerRecordAccess } from '../../lib/learner/approved-paid-admission.mjs';
test('completed legacy enrollment can reach authenticated free career tools without changing paid admission',()=>{
 const enrollment={status:'completed',access_status:'active',access_granted_at:'2026-10-01',funding_source:'SELF_PAY',payment_status:'pending'};
 assert.equal(isApprovedPaidEnrollment(enrollment),false);
 for(const path of ['/lms/career','/lms/resume-builder','/lms/jobs','/lms/placement','/lms/jobs/00000000-0000-4000-8000-000000000001']) assert.equal(isFreeCareerRoute(path),true,path);
});
test('career route classification cannot admit paid learning or path lookalikes',()=>{
 for(const path of ['/lms/career/job-ready','/lms/career/coursework','/lms/resume-builder/coursework','/lms/jobs/coursework','/lms/jobs-extra','/lms/placement/coursework','/lms/quizzes','/lms/assignments','/lms/courses','/lms/career/../courses',null]) assert.equal(isFreeCareerRoute(path),false,String(path));
});

test('alumni historical records require prior granted access and reject revoked, foreign or incomplete rows',async()=>{
 const valid={user_id:'learner',student_id:null,status:'completed',access_status:'active',access_granted_at:'2026-10-01',revoked_at:null,cancelled_at:null,suspended_at:null,refunded_at:null};
 const check=async row=>{const q={select(){return q},or(){return q},limit:async()=>({data:[row],error:null})};return hasCompletedLearnerRecordAccess({from:()=>q},'learner');};
 assert.equal(await check(valid),true);
 for(const field of ['revoked_at','cancelled_at','suspended_at','refunded_at']) assert.equal(await check({...valid,[field]:'2026-12-01'}),false,field);
 for(const changed of [{user_id:'other'},{student_id:'other'},{status:'pending'},{access_granted_at:null},{access_status:'pending'},{revoked_at:undefined}]) assert.equal(await check({...valid,...changed}),false);
 assert.equal(isCompletedLearnerRecordRoute('/lms/dashboard'),true);
 for(const path of ['/lms/assignments','/lms/quizzes','/lms/courses','/lms/career/job-ready']) assert.equal(isCompletedLearnerRecordRoute(path),false);
});
