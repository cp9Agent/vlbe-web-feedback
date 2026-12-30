import assert from "node:assert/strict";
import {test} from "node:test";
import {refreshAuthenticatedUser} from "../src/authRefresh.ts";
const noWait = {delays:[0,0], sleep:async()=>{}};
test("recover transient network failures without signing out", async () => {
  let calls=0;
  const result=await refreshAuthenticatedUser(async()=>{if (++calls<3) throw Error("offline"); return {id:"user"}},()=>1,noWait);
  assert.equal(calls,3); assert.deepEqual(result,{kind:"success",user:{id:"user"}});
});
test("permanent outage is bounded and not an authentication rejection", async()=>{
  let calls=0;
  const result=await refreshAuthenticatedUser(async()=>{calls++;throw Error("offline")},()=>1,noWait);
  assert.equal(calls,3); assert.equal(result.kind,"unavailable");
});
test("a current 401 is not retried",async()=>{
  let calls=0;
  const result=await refreshAuthenticatedUser(async()=>{calls++;throw Object.assign(Error("auth"),{status:401})},()=>1,noWait);
  assert.equal(calls,1); assert.equal(result.kind,"unauthorized");
});
test("an old session response cannot replace the current one",async()=>{
  let generation=1;
  const result=await refreshAuthenticatedUser(async()=>{generation++;return {id:"old"}},()=>generation,noWait);
  assert.equal(result.kind,"stale");
});
test("a session change between retries stops requests",async()=>{
  let generation=1,calls=0;
  const result=await refreshAuthenticatedUser(async()=>{calls++;throw Error("offline")},()=>generation,{delays:[0],sleep:async()=>{generation++}});
  assert.equal(calls,1);assert.equal(result.kind,"stale");
});
test("timeout aborts an attempted GET and releases the caller",async()=>{
 const result=await refreshAuthenticatedUser(signal=>new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(Error("timed out")),{once:true})),()=>1,{delays:[],timeoutMs:10});
 assert.equal(result.kind,"unavailable");
});
