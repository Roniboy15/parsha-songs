import {api,escape as esc} from "./ui.js";

let days=30;

export function showStatistics(container,lang,t) {
  container.innerHTML=`<div class="stats-head"><h3>${t("stats")}</h3>
    <select aria-label="${t("stats")}">${[7,30,90].map(n=>`<option value="${n}" ${n===days?"selected":""}>${t("period",n)}</option>`).join("")}</select>
    </div><div class="stats-content" aria-live="polite"></div>`;
  const select=container.querySelector("select"), content=container.querySelector(".stats-content");
  const countryNames=new Intl.DisplayNames([lang],{type:"region"});
  const label=(group,key)=>{
    if (key==="unknown") return t("unknown");
    if (group==="countries") return /^[A-Z]{2}$/.test(key) ? countryNames.of(key) : t("unknown");
    return t(key);
  };
  const format=value=>value.toLocaleString(lang);
  const dayLabel=date=>new Date(date+"T12:00:00Z").toLocaleDateString(lang,{day:"numeric",month:"short",timeZone:"UTC"});
  async function load() {
    days=Number(select.value);
    content.innerHTML='<div class="loader"></div>';
    try {
      const {period,total,today}=await api("/api/stats?days="+days);
      if (!container.isConnected || period.days!==days) return;
      const max=Math.max(1,...period.daily.map(d=>d.count));
      const ranks=group=>`<div class="ranking"><h4>${t(group)}</h4>
        <div>${period[group].map(({key,count})=>`<div class="rank">
          <div><span>${esc(label(group,key))}</span><b>${format(count)}</b></div>
          <progress max="${period.views}" value="${count}" aria-label="${esc(label(group,key))}"></progress>
        </div>`).join("")}</div></div>`;
      content.innerHTML=`<div class="totals">
        ${[["views",period.views],["unique",period.unique],["today",today],["visits",total]].map(([key,n])=>
          `<div><small>${t(key)}</small><b>${format(n)}</b></div>`).join("")}</div>
        ${period.views?`<h4>${t("trend")}</h4><div class="daily" dir="ltr" aria-hidden="true">
          ${period.daily.map(d=>`<span title="${dayLabel(d.date)} · ${d.count}" style="height:${d.count*100/max}%"></span>`).join("")}</div>
          <div class="bounds" dir="ltr"><span>${dayLabel(period.daily[0].date)}</span><span>${dayLabel(period.daily.at(-1).date)}</span></div>
          <details><summary>${t("dayTable")}</summary><div class="days">${period.daily.slice().reverse().map(d=>
            `<div>${dayLabel(d.date)}<b>${format(d.count)}</b></div>`).join("")}</div></details>
          <div class="breakdowns">${["countries","devices","entries"].map(ranks).join("")}</div>`:`<p>${t("emptyStats")}</p>`}
        <small class="stat-note">${t("statsNote")} <a href="https://github.com/sapics/ip-location-db" target="_blank" rel="noopener">IP Location DB</a> · <a href="https://www.nro.net/" target="_blank" rel="noopener">NRO</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>)</small>`;
    } catch {
      content.innerHTML=`<button class="link">${t("retry")}</button>`;
      content.querySelector("button").onclick=load;
    }
  }
  select.onchange=load;
  load();
}
