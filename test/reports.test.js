import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {once} from "node:events";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {smtpOptions,smtpFailure} from "../src/smtp.js";
import {installReports,reportMailer,reportRecipient} from "../src/reports.js";

test("Brevo SMTP normalizes pasted keys and only reports safe diagnostic codes",()=>{
  const env={SMTP_HOST:"smtp-relay.brevo.com ",SMTP_USER:" login@example.org ",SMTP_PASS:" key\n"};
  const options=smtpOptions(env);
  assert.equal(options.host,"smtp-relay.brevo.com");
  assert.deepEqual(options.auth,{user:"login@example.org",pass:"key"});
  assert.equal(smtpOptions({...env,SMTP_HOST:"other.example.org"}).auth.pass,env.SMTP_PASS);
  for(const responseCode of [525,535]) assert.equal(smtpFailure({responseCode,code:"EAUTH",response:"private"}),"smtp-"+responseCode);
  assert.equal(smtpFailure({code:"secret"}),"smtp-failed");
});

test("an unrelated notification address is never used for reports",()=>{
  const wrong={NOTIFY_EMAIL:"example@example.org",BREVO_API_KEY:"mock",NOTIFY_FROM:"test@example.org"};
  assert.equal(reportRecipient(wrong),undefined);
  assert.equal(reportMailer(null,wrong),null);
});

test("reports require a valid form, enforce quotas and handle delivery failures",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"reports-"));
  const cwd=process.cwd();
  delete process.env.DATABASE_URL;
  process.chdir(dir);
  const db=await import("../src/db.js");
  t.after(async()=>{
    db.default.close();
    process.chdir(cwd);
    await rm(dir,{recursive:true,force:true});
  });
  const app=express();
  app.use(express.json());
  app.use((req,res,next)=>{req.session={isAdmin:req.get("x-test-admin")==="yes"};next();});
  let now=Date.UTC(2026,11,10),fail=true;
  const sent=[];
  installReports(app,db,async mail=>{
    if (fail) throw Error("no mail transport");
    sent.push(mail);
  },()=>now);
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const url="http://127.0.0.1:"+server.address().port+"/api/reports";
  const ticket=async()=> (await (await fetch(url+"/token")).json()).token;
  const input={category:"site",message:"Test message for a technical problem",website:"",songId:null,token:await ticket()};
  const submit=async(changes={})=>(await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...input,...changes})})).status;
  assert.equal(await submit(),403);
  now+=3000;
  assert.equal(await submit({website:"bot"}),400);
  assert.equal(await submit({recipient:"bad@example.org"}),400);
  assert.equal(await submit({songId:12345}),400);
  assert.equal(await submit(),202);
  const privateUrl="http://127.0.0.1:"+server.address().port+"/api/admin/reports";
  const headers={"x-test-admin":"yes"};
  const inbox=async()=> (await fetch(privateUrl,{headers})).json();
  assert.equal((await fetch(privateUrl)).status,401);
  assert.equal((await fetch(privateUrl+"?overview=1")).status,401);
  const overview=await (await fetch(privateUrl+"?overview=1",{headers})).json();
  assert.deepEqual(overview.reports,await inbox());
  assert.equal(overview.smtp,null);
  const [saved]=await inbox();
  assert.equal(saved.state,"failed");
  assert.ok(saved.body.includes(input.message));
  assert.ok(!saved.body.includes(input.token));
  const sendAgain=privateUrl+"/"+saved.ticket+"/retry";
  assert.equal((await fetch(sendAgain,{method:"POST"})).status,401);
  fail=false;
  assert.equal((await fetch(sendAgain,{method:"POST",headers})).status,200);
  assert.equal((await fetch(sendAgain,{method:"POST",headers})).status,409);
  assert.equal((await inbox())[0].state,"sent");
  assert.equal(await submit(),409);
  const retry=await ticket();
  now+=3000;
  assert.equal(await submit({token:retry,message:input.message.toUpperCase()}),409);
  assert.equal(await submit({message:"A different message"}),409);
  assert.equal(sent.length,1);
  assert.match(sent[0].text,/Test message/);
  assert.equal(Object.hasOwn(sent[0],"to"),false);
  const at=now+2*86400000;
  const report={subject:"test",text:"saved"};
  assert.equal(await db.reserveReport("extra","another","another-hash",now,report),"send");
  const claims=await Promise.all([db.claimReport("extra",now,false),db.claimReport("extra",now,false)]);
  assert.equal(claims.filter(Boolean).length,1);
  assert.equal(await db.claimReport("extra",now+119999,false),undefined);
  assert.equal((await db.claimReport("extra",now+120000,false)).attempts,2);
  await db.finishReport("extra",2,"queued","brevo-network",now+200000);
  assert.equal((await db.dueReports(now+190000)).length,0);
  assert.equal((await db.dueReports(now+200000)).length,1);
  await db.dueReports(now+31*86400000);
  assert.deepEqual(await inbox(),[]);
  for (let i=0;i<10;i++) {
    assert.equal(await db.reserveReport(String(i),String(i>>1),"f"+i,at),"send");
    if (i===1) assert.equal(await db.reserveReport("additional","0","more",at),"limited");
  }
  assert.equal(await db.reserveReport("additional","new","more",at),"limited");
  assert.equal(await db.reserveReport("additional","new","more",at+86400000),"send");
});

test("editor applications send only validated contact information to the owner and never grant access",async t=>{
  let now=Date.now();
  const sent=[],records=new Map();
  const db={
    async reserveReport(ticket,sender,hash,stamp,mail){
      if (records.has(ticket)) return "duplicate";
      records.set(ticket,mail);
      return "send";
    },
    async claimReport(ticket){const {subject,text}=records.get(ticket);return {subject,body:text,attempts:1};},
    async finishReport(){},
    async dueReports(){return [];}
  };
  const app=express();
  app.use(express.json());
  installReports(app,db,async mail=>sent.push(mail),()=>now);
  const server=app.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>server.close());
  const url="http://127.0.0.1:"+server.address().port+"/api/reports";
  const apply=async fields=>fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({category:"editor",website:"",...fields})});
  const {token}=await (await fetch(url+"/token")).json();
  const application={name:"Alex Example",email:"alex@example.org",token};
  assert.equal((await apply(application)).status,403);
  now+=2500;
  assert.equal((await apply({...application,email:"invalid"})).status,400);
  assert.equal((await apply({...application,website:"spam"})).status,400);
  assert.equal((await apply({...application,role:"admin"})).status,400);
  assert.equal((await apply(application)).status,200);
  assert.equal((await apply(application)).status,409);
  assert.equal(sent.length,1);
  assert.ok(sent[0].text.includes(application.name) && sent[0].text.includes(application.email));
  assert.deepEqual([...records.values()][0].application,{name:application.name,email:application.email});
});
