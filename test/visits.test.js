import {test} from "node:test";
import assert from "node:assert/strict";
import {countryOf,deviceOf,visitData,visitReport} from "../src/visits.js";

test("country lookup runs locally and aggregates anonymized visits and legacy rows",()=>{
  assert.equal(countryOf("127.0.0.1"),null);
  assert.equal(countryOf("8.8.8.8"),"US");
  assert.equal(countryOf("2001:4860:4860::8888"),"US");
  const req={ip:"8.8.8.8",get:n=>n==="user-agent"?"iPhone Mobile":null,query:{view:"search"}};
  const [ip,country,device,entry]=visitData(req);
  assert.ok(ip.startsWith("h:") && ip.length<=45);
  assert.equal(country,"US");
  assert.equal(device,"mobile");
  assert.equal(entry,"search");
  const now=new Date("2026-12-17T23:49:00Z");
  const hour=Math.floor(now/3600000);
  const data=visitReport([{ip,country,device,entry,n:2,hour},{ip:"8.8.8.8",agent:"iPad",n:1,hour:hour-1},
    {ip:"127.0.0.1",n:10,hour:hour-24*9}],7,now);
  assert.equal(data.unique,1);
  assert.equal(data.views,3);
  assert.deepEqual(data.daily.at(-1),{date:"2026-12-18",count:2});
  assert.deepEqual(data.countries,[{key:"US",count:3}]);
  assert.equal(JSON.stringify(data).includes("8.8.8.8"),false);
  assert.equal(deviceOf("Googlebot"),"bot");
});
