(() => {
  "use strict";
  const CFG = window.DEMON_LIST;
  const app = document.getElementById("app");

  // ---------- safe HTML helpers (everything is escaped unless wrapped in raw) ----------
  class Raw { constructor(s) { this.s = s; } }
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const str = v => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(str).join("") : (v == null || v === false) ? "" : esc(v);
  const html = (parts, ...vals) => new Raw(parts.reduce((o, p, i) => o + p + (i < vals.length ? str(vals[i]) : ""), ""));
  const safeUrl = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch { return ""; } };

  // ---------- formatting ----------
  const fmtDate = iso => iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const fmtDateTime = iso => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const fmtPts = n => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 3 });
  const days = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
  const rankText = r => r == null ? "Legacy" : "#" + r;
  const ytId = u => { const m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(u || ""); return m ? m[1] : null; };

  const regionNames = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();
  const countryName = c => { try { return regionNames ? regionNames.of(c) : c; } catch { return c; } };
  const flag = (code, big) => /^[A-Z]{2}$/.test(code || "")
    ? html`<img class="flag" src="https://flagcdn.com/w40/${code.toLowerCase()}.png" alt="${countryName(code)}" title="${countryName(code)}">` : "";

  const thumb = (url, cls = "thumb", large = false) => {
    const id = ytId(url);
    return id ? html`<img class="${cls}" loading="lazy" alt="" src="https://i.ytimg.com/vi/${id}/${large ? "hqdefault" : "mqdefault"}.jpg">`
              : html`<div class="${cls} none">no video</div>`;
  };

  const tierFor = l => l.list_rank == null
    ? CFG.tiers.find(t => t.id === "legacy")
    : CFG.tiers.find(t => t.min != null && l.list_rank >= t.min && l.list_rank <= t.max) || CFG.tiers[CFG.tiers.length - 2];

  // ---------- data ----------
  const S = { levels: [], byId: new Map(), players: [], lb: [], subs: [], changes: [], snaps: [], version: 0 };
  const H = { apikey: CFG.publishableKey };   // publishable key goes in "apikey" only

  async function getAll(path, pageSize = 1000, onlyFirstPage = false) {
    const out = [], size = pageSize;
    for (let offset = 0; ; offset += size) {
      const res = await fetch(`${CFG.supabaseUrl}/rest/v1/${path}&limit=${size}&offset=${offset}`, { headers: H });
      if (!res.ok) throw new Error(`${path.split("?")[0]}: HTTP ${res.status}`);
      const rows = await res.json();
      out.push(...rows);
      if (onlyFirstPage || rows.length < size) return out;
    }
  }

  async function load() {
    const [levels, lb, players, subs, changes, snaps] = await Promise.all([
      getAll("level_stats?select=*&order=list_rank.asc.nullslast,legacy_rank.asc.nullslast,name.asc"),
      getAll("leaderboard?select=*&order=rank.asc"),
      getAll("players?select=id,name,nationality&order=name.asc"),
      getAll("submissions?select=id,player_id,level_id,completed_on,video_url&order=id.asc"),
      getAll("rank_changes?select=*&order=snapshot_id.asc"),
      getAll("list_snapshots?select=id,taken_at,reason&order=id.desc", 6, true)
    ]);
    S.snaps = snaps;
    S.levels = levels; S.lb = lb; S.players = players; S.changes = changes; S.version++;
    S.byId = new Map(levels.map(l => [l.id, l]));
    const pById = new Map(players.map(p => [p.id, p]));
    S.subs = subs.map(s => ({ ...s, player: pById.get(s.player_id), level: S.byId.get(s.level_id) })).filter(s => s.player && s.level);
  }

  // ---------- views ----------
  const set = view => { app.innerHTML = view.s; };

  // Demon list ------------------------------------------------------
  const F = { q: "", tier: "all" };

  function rowHTML(l) {
    const t = tierFor(l), legacy = l.list_rank == null;
    return html`<a class="row${legacy ? " legacy" : ""}" href="#/level/${l.id}" style="--tier:${t.color}">
      <span class="rank">${legacy ? "" : l.list_rank}</span>
      ${thumb(l.video_url)}
      <span class="main"><span class="name">${l.name}</span>
        <span class="sub">${l.creator ? html`<span>Made by ${l.creator}</span>` : ""}${l.verifier ? html`<span>Verified by ${l.verifier}</span>` : ""}</span></span>
      <span class="vic">${l.victors} ${l.victors === 1 ? "victor" : "victors"}</span>
      <span class="pts">${legacy ? "—" : fmtPts(l.points)}</span>
    </a>`;
  }

  function resultsHTML() {
    const q = F.q.trim().toLowerCase();
    const shown = S.levels.filter(l => {
      if (F.tier !== "all" && tierFor(l).id !== F.tier) return false;
      return !q || [l.name, l.creator, l.verifier].some(v => v && v.toLowerCase().includes(q));
    });
    if (!shown.length) return html`<p class="empty">No levels match your search. Try a level, creator or verifier name.</p>`;
    const main = CFG.mainListMax, maxRank = Math.max(...S.levels.map(l => l.list_rank || 0));
    const groups = [
      { title: "Main list", range: `ranks 1–${main}`, rows: shown.filter(l => l.list_rank != null && l.list_rank <= main) },
      { title: "Extended list", range: `ranks ${main + 1}–${maxRank}`, rows: shown.filter(l => l.list_rank > main) },
      { title: "Legacy", range: "no rank, 0 points", rows: shown.filter(l => l.list_rank == null) }
    ];
    return html`<p class="count">${shown.length} ${shown.length === 1 ? "level" : "levels"} shown</p>
      ${groups.filter(g => g.rows.length).map(g => html`<h2 class="group">${g.title} <small>${g.range}</small></h2>
        <div class="rows">${g.rows.map(rowHTML)}</div>`)}`;
  }

  function tiersHTML() {
    const counts = new Map();
    for (const l of S.levels) { const id = tierFor(l).id; counts.set(id, (counts.get(id) || 0) + 1); }
    const btn = (id, label, color, n) => html`<button type="button" class="tier-btn" data-tier="${id}" aria-pressed="${String(F.tier === id)}" ${color ? html`style="--tier:${color}"` : ""}>${color ? html`<i></i>` : ""}${label}<span>${n}</span></button>`;
    return html`${btn("all", "All levels", null, S.levels.length)}${CFG.tiers.map(t => btn(t.id, t.label, t.color, counts.get(t.id) || 0))}`;
  }

  function changesHTML() {
    if (!S.snaps.length) return html`<p class="empty">No changes recorded yet.</p>`;
    return html`<ul class="changes">${S.snaps.map(s => html`<li>${s.reason || "List updated"}<time datetime="${s.taken_at}">${fmtDateTime(s.taken_at)}</time></li>`)}</ul>`;
  }

  function viewList() {
    const ranked = S.levels.filter(l => l.list_rank != null).length;
    set(html`
      <div class="page-head"><h1>Demon list</h1><p>${ranked} ranked levels and ${S.levels.length - ranked} legacy levels</p></div>
      <div class="layout">
        <div class="main-col">
          <input class="search" type="search" id="q" placeholder="Search levels, creators or verifiers" aria-label="Search levels" value="${F.q}">
          <div id="results">${resultsHTML()}</div>
        </div>
        <aside class="side-col">
          <div data-slot="list-tools"></div>
          <section class="panel filter"><h2>Filter by tier</h2><div class="tier-list" id="chips" role="group" aria-label="Filter by tier">${tiersHTML()}</div></section>
          <section class="panel"><h2>Beat a level?</h2><div class="panel-body"><p>Send in your completion and an admin will add it to the list.</p><a class="btn" href="#/submit">Submit a completion</a></div></section>
          <section class="panel"><h2>Recent changes</h2>${changesHTML()}</section>
        </aside>
      </div>`);
    document.getElementById("q").addEventListener("input", e => { F.q = e.target.value; document.getElementById("results").innerHTML = resultsHTML().s; });
    document.getElementById("chips").addEventListener("click", e => {
      const b = e.target.closest("[data-tier]"); if (!b) return;
      F.tier = b.dataset.tier;
      document.getElementById("chips").innerHTML = tiersHTML().s;
      document.getElementById("results").innerHTML = resultsHTML().s;
    });
    document.title = CFG.siteName;
  }

  // Level page ------------------------------------------------------
  function viewLevel(id) {
    const l = S.byId.get(Number(id));
    if (!l) return viewMissing("level");
    const t = tierFor(l), video = safeUrl(l.video_url), vid = ytId(l.video_url);
    const victors = S.subs.filter(s => s.level_id === l.id)
      .sort((a, b) => (a.completed_on || "9999").localeCompare(b.completed_on || "9999") || a.id - b.id);
    const moves = S.changes.filter(c => c.level_id === l.id).sort((a, b) => b.snapshot_id - a.snapshot_id);
    const listName = l.list_type === "main" ? "Main list" : l.list_type === "extended" ? "Extended list" : "Legacy";
    set(html`
      <a class="back" href="#/">Back to the list</a>
      <div class="level-title" style="--tier:${t.color}"><span class="badge">${l.list_rank == null ? "Legacy" : "#" + l.list_rank}</span><h1>${l.name}</h1></div>
      <div class="layout">
        <div class="main-col">
          ${vid ? html`<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${vid}" title="Video of ${l.name}" loading="lazy" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
                       <p class="video-link"><a href="${video}" target="_blank" rel="noopener">Open on YouTube</a>${l.video_by ? " (video by " + l.video_by + ")" : ""}</p>`
                 : video ? html`<p><a class="btn" href="${video}" target="_blank" rel="noopener">Watch video</a></p>` : html`<p class="empty">No video yet.</p>`}
          <h2>Victors</h2>
          ${victors.length ? html`<div class="table-wrap"><table>
            <thead><tr><th>Player</th><th>Date beaten</th><th>Video</th></tr></thead>
            <tbody>${victors.map(s => html`<tr>
              <td>${flag(s.player.nationality)}<a class="player-link" href="#/player/${encodeURIComponent(s.player.name)}">${s.player.name}</a>${s.player.name === l.verifier ? html`<span class="tag">Verifier</span>` : ""}</td>
              <td>${fmtDate(s.completed_on)}</td>
              <td class="vid-cell">${safeUrl(s.video_url) ? html`<a href="${safeUrl(s.video_url)}" target="_blank" rel="noopener">Watch</a>` : "—"}<span data-slot="victor" data-sub="${s.id}"></span></td></tr>`)}</tbody>
          </table></div>` : html`<p class="empty">No victors recorded yet.</p>`}
          <h2>Rank history</h2>
          ${moves.length ? html`<div class="table-wrap"><table>
            <thead><tr><th>Date</th><th>Move</th><th>Reason</th></tr></thead>
            <tbody>${moves.map(m => html`<tr><td>${fmtDateTime(m.taken_at)}</td><td>${rankText(m.old_rank)} → ${rankText(m.new_rank)}</td><td>${m.reason || ""}</td></tr>`)}</tbody>
          </table></div>` : html`<p class="empty">No moves recorded yet. Any time this level changes rank, it will show up here.</p>`}
        </div>
        <aside class="side-col">
          <section class="panel"><h2>Details</h2><div class="panel-body">
            <dl class="facts">
              <dt>List</dt><dd>${listName}</dd>
              <dt>Points</dt><dd>${l.list_rank == null ? "0 (legacy)" : fmtPts(l.points)}</dd>
              <dt>Made by</dt><dd>${l.creator || "Unknown"}</dd>
              <dt>Verified by</dt><dd>${l.verifier ? html`<a class="player-link" href="#/player/${encodeURIComponent(l.verifier)}">${l.verifier}</a>` : "Unknown"}</dd>
              <dt>Date verified</dt><dd>${fmtDate(l.date_verified)}</dd>
              <dt>Victors</dt><dd>${l.victors}</dd>
            </dl>
            ${l.notes ? html`<p class="note">${l.notes}</p>` : ""}
            <div data-slot="level-tools" data-level="${l.id}"></div>
          </div></section>
        </aside>
      </div>`);
    document.title = `${l.name} · ${CFG.siteName}`;
  }

  // Time machine ----------------------------------------------------
  const TM = { v: -1, snaps: [], top1: [], lists: new Map() };
  const todayStr = () => new Date().toISOString().slice(0, 10);
  const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || "") && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
  const onTM = () => location.hash.replace(/^#\/?/, "").startsWith("time-machine");

  async function tmLoad() {
    if (TM.v === S.version) return;
    const [snaps, top1] = await Promise.all([
      getAll("list_snapshots?select=id,taken_at,reason&order=id.asc"),
      getAll("top1_history?select=*&order=seq.asc")
    ]);
    TM.snaps = snaps; TM.top1 = top1; TM.lists.clear(); TM.v = S.version;
  }
  async function tmList(date) {
    if (TM.lists.has(date)) return TM.lists.get(date);
    const res = await fetch(`${CFG.supabaseUrl}/rest/v1/rpc/time_machine`, { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ as_of: date }) });
    if (!res.ok) throw new Error(`time_machine: HTTP ${res.status}`);
    const rows = await res.json();
    TM.lists.set(date, rows);
    return rows;
  }

  function tmTopHTML(date) {
    if (!TM.top1.length) return html`<p class="panel-body">No history yet.</p>`;
    let active = -1;
    TM.top1.forEach((r, i) => { if (r.became <= date) active = i; });
    const archiveStart = TM.snaps.length ? TM.snaps[0].taken_at.slice(0, 10) : null;
    return html`<ol class="top1">${TM.top1.map((r, i) => {
      const lvl = S.byId.get(r.level_id);
      return html`<li${i === active ? html` aria-current="true"` : ""}>
        <span class="t1-name">${lvl ? html`<a href="#/level/${lvl.id}">${r.level}</a>` : r.level}${r.status === "Current #1" ? html`<span class="tag">Current #1</span>` : ""}</span>
        <span class="t1-days">${r.days_at_top} ${r.days_at_top === 1 ? "day" : "days"}</span>
        <span class="t1-sub">${r.verifier || "Unknown"}, ${fmtDate(r.became)}</span></li>`;
    })}</ol>
    <p class="panel-body note-small">${archiveStart ? "Before " + fmtDate(archiveStart) + " this is worked out from verification dates. After that it follows the real list changes." : ""}</p>`;
  }

  function tmTableHTML(rows) {
    const main = CFG.mainListMax;
    const groups = [
      { title: "Main list", rows: rows.filter(r => r.pos != null && r.pos <= main) },
      { title: "Extended list", rows: rows.filter(r => r.pos != null && r.pos > main) },
      { title: "Legacy", rows: rows.filter(r => r.pos == null) }
    ].filter(g => g.rows.length);
    const rowHTML = r => {
      const lvl = S.byId.get(r.level_id), legacy = r.pos == null;
      const t = tierFor({ list_rank: r.pos });
      return html`<tr class="${legacy ? "legacy" : ""}" style="--tier:${t.color}">
        <td class="rank-cell">${legacy ? "" : r.pos}</td>
        <td>${lvl ? html`<a class="player-link" href="#/level/${lvl.id}">${r.name}</a>` : r.name}</td>
        <td class="col-hide">${r.creator || "—"}</td><td>${r.verifier || "—"}</td>
        <td class="col-hide">${fmtDate(r.date_verified)}</td>
        <td class="num now">${lvl ? rankText(lvl.list_rank) : "—"}</td></tr>`;
    };
    return html`<div class="table-wrap"><table class="tm-table">
      <thead><tr><th class="num">Rank</th><th>Level</th><th class="col-hide">Creator</th><th>Verifier</th><th class="col-hide">Verified</th><th class="num">Now</th></tr></thead>
      ${groups.map(g => html`<tbody><tr class="grp"><th colspan="6">${g.title} <small>${g.rows.length}</small></th></tr>${g.rows.map(rowHTML)}</tbody>`)}
    </table></div>`;
  }

  async function renderTM(date) {
    const out = document.getElementById("tm-out"); if (!out) return;
    document.getElementById("tm-top").innerHTML = tmTopHTML(date).s;
    let rows;
    try { rows = await tmList(date); }
    catch (e) { if (document.getElementById("tm-out") === out) out.innerHTML = html`<div class="error"><b>Couldn't load that date.</b><p>${e.message}</p></div>`.s; return; }
    if (document.getElementById("tm-out") !== out || document.getElementById("tm-date").value !== date) return;   // user moved on
    const used = [...TM.snaps].reverse().find(s => s.taken_at.slice(0, 10) <= date);
    const ranked = rows.filter(r => r.pos != null).length;
    const banner = used
      ? html`<p class="notice"><b>Exact list.</b> This is the list as it stood on ${fmtDate(date)}. Last recorded change: ${used.reason || "list updated"} (${fmtDateTime(used.taken_at)}).</p>`
      : html`<p class="notice approx"><b>Best guess.</b> This date is before the archive started, so the list is rebuilt from verification dates. Levels keep the order they had when the archive began, and levels with no verified date are missing.</p>`;
    out.innerHTML = (rows.length
      ? html`${banner}<p class="count">${ranked} ranked ${ranked === 1 ? "level" : "levels"}${rows.length > ranked ? ` and ${rows.length - ranked} legacy` : ""}</p>${tmTableHTML(rows)}`
      : html`${banner}<p class="empty">No levels had been verified by this date.</p>`).s;
  }

  async function viewTimeMachine(arg) {
    let date = validDate(arg) ? arg : todayStr();
    if (date > todayStr()) date = todayStr();
    set(html`<p class="status">Loading the time machine…</p>`);
    document.title = `Time machine · ${CFG.siteName}`;
    await tmLoad();
    if (!onTM()) return;   // navigated away while loading
    set(html`
      <div class="page-head"><h1>Time machine</h1><p>See the list as it was on any date</p></div>
      <div class="layout">
        <div class="main-col">
          <div class="tm-bar"><label for="tm-date">Travel to</label>
            <input type="date" id="tm-date" value="${date}" max="${todayStr()}">
            <button type="button" class="btn ghost small" id="tm-today">Today</button></div>
          <div id="tm-out"><p class="status">Loading…</p></div>
        </div>
        <aside class="side-col"><section class="panel"><h2>Top 1 history</h2><div id="tm-top"></div></section></aside>
      </div>`);
    const input = document.getElementById("tm-date");
    const go = v => {
      if (!validDate(v)) return;
      if (v > todayStr()) v = input.value = todayStr();
      history.replaceState(null, "", "#/time-machine/" + v);   // keeps the link shareable without redrawing the page
      renderTM(v);
    };
    input.addEventListener("change", () => go(input.value));
    document.getElementById("tm-today").addEventListener("click", () => { input.value = todayStr(); go(input.value); });
    renderTM(date);
  }

  // Leaderboard + player panel (split view) -------------------------
  let lbQuery = "";

  function playerPanelHTML(p) {
    const lb = S.lb.find(x => x.player === p.name);
    // Difficulty order: ranked levels first, then legacy levels in their hidden legacy order.
    const key = l => l.list_rank != null ? l.list_rank : 1000 + (l.legacy_rank ?? 999);
    const subs = S.subs.filter(s => s.player_id === p.id)
      .sort((a, b) => key(a.level) - key(b.level) || a.level.name.localeCompare(b.level.name));
    const hardest = subs.find(s => s.level.list_rank != null);

    // "Hardest progression": each time the player beat something harder than anything before it
    // (legacy levels count, using their hidden order)
    const dated = subs.filter(s => s.completed_on)
      .sort((a, b) => a.completed_on.localeCompare(b.completed_on) || key(a.level) - key(b.level));
    let best = Infinity; const recs = [];
    for (const s of dated) if (key(s.level) < best) { best = key(s.level); recs.push(s); }
    const today = new Date().toISOString().slice(0, 10);

    return html`<div class="panel-body">
      <a class="back back-mobile" href="#/leaderboard">Back to the leaderboard</a>
      <div class="player-head">${flag(p.nationality)}<h2>${p.name}</h2></div>
      <p class="player-title">${lb ? lb.title : "No completions yet"}</p>
      <div data-slot="player-tools" data-player="${p.id}"></div>
      <div class="stats">
        <div class="stat"><b>${lb ? fmtPts(lb.total_points) : 0}</b><span>Points${lb ? ", #" + lb.rank + " on the leaderboard" : ""}</span></div>
        <div class="stat"><b>${lb ? lb.completions : 0}</b><span>Completions</span></div>
        <div class="stat"><b>${lb ? lb.main_completions : 0}</b><span>Main list</span></div>
        <div class="stat"><b>${lb ? lb.extended_completions : 0}</b><span>Extended list</span></div>
        <div class="stat"><b>${lb ? lb.legacy_completions : 0}</b><span>Legacy</span></div>
        ${hardest ? html`<div class="stat hardest" style="--tier:${tierFor(hardest.level).color}"><b><a class="player-link" href="#/level/${hardest.level.id}">${hardest.level.name}</a></b><span>Hardest, #${hardest.level.list_rank}</span></div>` : ""}
      </div>
      <h3>Completed levels</h3>
      ${subs.length ? html`<div class="table-wrap"><table>
        <thead><tr><th>Rank</th><th>Level</th><th>Date beaten</th><th class="num">Points</th><th>Video</th></tr></thead>
        <tbody>${subs.map(s => html`<tr style="--tier:${tierFor(s.level).color}">
          <td><span class="pill"></span>${rankText(s.level.list_rank)}</td>
          <td><a class="player-link" href="#/level/${s.level.id}">${s.level.name}</a></td>
          <td>${fmtDate(s.completed_on)}</td>
          <td class="num">${s.level.list_rank == null ? "—" : fmtPts(s.level.points)}</td>
          <td class="vid-cell">${safeUrl(s.video_url) ? html`<a href="${safeUrl(s.video_url)}" target="_blank" rel="noopener">Watch</a>` : "—"}<span data-slot="victor" data-sub="${s.id}"></span></td></tr>`)}</tbody>
      </table></div>` : html`<p class="empty">No completions yet.</p>`}
      ${recs.length ? html`<h3>Hardest progression</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>Date beaten</th><th>Level</th><th>Current rank</th><th class="num">Days as hardest</th></tr></thead>
          <tbody>${recs.map((s, i) => html`<tr style="--tier:${tierFor(s.level).color}">
            <td>${fmtDate(s.completed_on)}</td>
            <td><a class="player-link" href="#/level/${s.level.id}">${s.level.name}</a></td>
            <td><span class="pill"></span>${rankText(s.level.list_rank)}</td>
            <td class="num">${days(s.completed_on, i + 1 < recs.length ? recs[i + 1].completed_on : today)}${i + 1 === recs.length ? " (current)" : ""}</td></tr>`)}</tbody>
        </table></div>` : ""}
    </div>`;
  }

  function lbRowsHTML() {
    const q = lbQuery.trim().toLowerCase();
    const best = new Map();   // player id -> hardest ranked level
    for (const s of S.subs) if (s.level.list_rank != null && (!best.has(s.player_id) || s.level.list_rank < best.get(s.player_id).list_rank)) best.set(s.player_id, s.level);
    const pid = new Map(S.players.map(p => [p.name, p.id]));
    const rows = S.lb.filter(p => !q || p.player.toLowerCase().includes(q));
    if (!rows.length) return html`<li class="empty">No players match “${lbQuery}”.</li>`;
    const items = rows.map(p => {
      const h = best.get(pid.get(p.player));
      const color = (h ? tierFor(h) : CFG.tiers.find(t => t.id === "legacy")).color;
      return html`<li><a class="lb-row" href="#/player/${encodeURIComponent(p.player)}" data-player="${p.player}" style="--tier:${color}" title="${h ? "Hardest: " + h.name + " (#" + h.list_rank + ")" : "No ranked completions"}">
        <span class="lb-rank">${p.rank}</span>
        <span class="lb-name">${flag(p.nationality)}${p.player}</span>
        <span class="lb-pts">${fmtPts(p.total_points)}</span></a></li>`;
    });
    return html`${items}`;
  }

  // Draws the split view once, then only updates the parts that changed
  // (so the list keeps its scroll position while you click through players).
  function viewLeaderboard(name) {
    let split = document.getElementById("lb-split");
    if (!split) {
      set(html`<div class="split" id="lb-split">
        <aside class="lb-list" aria-label="Leaderboard">
          <h1>Leaderboard</h1>
          <input class="search" type="search" id="lbq" placeholder="Search players" aria-label="Search players" value="${lbQuery}">
          <ol class="lb-rows" id="lb-rows"></ol>
        </aside>
        <section class="lb-panel" id="lb-panel" aria-live="polite"></section>
      </div>`);
      split = document.getElementById("lb-split");
      document.getElementById("lbq").addEventListener("input", e => {
        lbQuery = e.target.value; document.getElementById("lb-rows").innerHTML = lbRowsHTML().s; markSelected();
      });
      split.dataset.v = "";
    }
    if (split.dataset.v !== String(S.version)) {
      document.getElementById("lb-rows").innerHTML = lbRowsHTML().s;
      split.dataset.v = String(S.version);
    }

    // which player's panel? (none chosen on desktop = show the #1 player)
    const chosen = name ? S.players.find(x => x.name === name) : null;
    const shown = chosen || (name ? null : S.players.find(x => S.lb[0] && x.name === S.lb[0].player));
    split.classList.toggle("is-player", !!name);
    split.dataset.player = chosen ? chosen.name : (shown ? shown.name : "");
    const panel = document.getElementById("lb-panel");
    panel.innerHTML = shown ? playerPanelHTML(shown).s
      : html`<div class="panel-body"><a class="back back-mobile" href="#/leaderboard">Back to the leaderboard</a><p class="empty">We couldn't find that player.</p></div>`.s;
    panel.classList.remove("enter"); void panel.offsetWidth; panel.classList.add("enter");
    panel.scrollTop = 0;
    markSelected();
    document.title = (chosen ? chosen.name + " · " : "Leaderboard · ") + CFG.siteName;
  }

  function markSelected() {
    const split = document.getElementById("lb-split"); if (!split) return;
    const sel = split.dataset.player;
    document.querySelectorAll("#lb-rows .lb-row").forEach(a => {
      if (a.dataset.player === sel) { a.setAttribute("aria-current", "true"); a.scrollIntoView({ block: "nearest" }); }
      else a.removeAttribute("aria-current");
    });
  }

  function viewMissing(what) {
    set(html`<a class="back" href="#/">Back to the list</a><p class="empty">We couldn't find that ${what}. It may have been renamed or removed.</p>`);
  }

  // ---------- router ----------
  function setNav(page) {
    document.querySelectorAll("[data-nav]").forEach(a => {
      const on = (a.dataset.nav === "leaderboard" && (page === "leaderboard" || page === "player")) || (a.dataset.nav === "list" && (page === "" || page === "level")) || a.dataset.nav === page;
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
  }
  const renderHooks = [];
  function route(keepScroll) {
    const [page = "", ...rest] = location.hash.replace(/^#\/?/, "").split("/");
    const arg = decodeURIComponent(rest.join("/"));
    setNav(page);
    const y = window.scrollY;
    if (page === "leaderboard") viewLeaderboard(null);
    else if (page === "level") viewLevel(arg);
    else if (page === "player") viewLeaderboard(arg);
    else if (page === "time-machine") viewTimeMachine(arg).catch(err => { console.error(err); set(html`<div class="error"><b>Couldn't load the time machine.</b><p>${err.message}</p></div>`); });
    else if (page === "submit") viewSubmit();
    else if (page === "admin") { if (DL.adminView) DL.adminView(); else set(html`<p class="empty">Admin tools failed to load.</p>`); }
    else viewList();
    renderHooks.forEach(fn => fn());
    window.scrollTo(0, keepScroll === true ? y : 0);
  }

  // images that fail to load (e.g. flags) just disappear
  document.addEventListener("error", e => {
    const el = e.target;
    if (el && el.tagName === "IMG") { el.style.display = "none"; }
  }, true);

  // Public submit form --------------------------------------------------
  function viewSubmit() {
    set(html`<h1>Submit a completion</h1>
      <p class="lead">Beat a level on the list, or one you think belongs on it? Send it in and an admin will review it.</p>
      <form id="sub-form" class="form" autocomplete="off">
        <label class="field"><span>Your player name</span>
          <input name="player" required maxlength="60" list="dl-players"><datalist id="dl-players">${S.players.map(p => html`<option value="${p.name}">`)}</datalist></label>
        <label class="field"><span>Level</span>
          <input name="level" required maxlength="100" list="dl-levels"><datalist id="dl-levels">${S.levels.map(l => html`<option value="${l.name}">`)}</datalist>
          <small>Pick a level from the list, or type the name of a new one.</small></label>
        <label class="field"><span>Date you beat it</span>
          <input name="date" type="date" max="${new Date().toISOString().slice(0, 10)}"></label>
        <label class="field"><span>Video link</span>
          <input name="video" type="url" maxlength="300" placeholder="https://www.youtube.com/watch?v=…"><small>Recommended. It must start with http or https.</small></label>
        <label class="field"><span>Where do you think it belongs?</span>
          <input name="opinion" type="number" min="1" max="100" inputmode="numeric"><small>Optional. Only needed for levels that aren't on the list yet.</small></label>
        <label class="field"><span>Notes</span>
          <textarea name="notes" rows="3" maxlength="1000"></textarea></label>
        <input class="hp" name="website" tabindex="-1" aria-hidden="true" autocomplete="off">
        <p class="form-error" role="alert"></p>
        <button class="btn" type="submit">Send for review</button>
      </form>`);
    document.title = `Submit a completion · ${CFG.siteName}`;
    const form = document.getElementById("sub-form");
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const err = form.querySelector(".form-error"), btn = form.querySelector("button[type=submit]");
      err.textContent = "";
      const f = Object.fromEntries(new FormData(form));
      const video = (f.video || "").trim();
      if (video && !safeUrl(video)) { err.textContent = "The video link must start with http:// or https://"; return; }
      btn.disabled = true;
      try {
        if (!f.website) {   // the hidden "website" box is a spam trap: real people leave it empty
          const res = await fetch(`${CFG.supabaseUrl}/rest/v1/submission_requests`, {
            method: "POST",
            headers: { ...H, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify({
              player_name: f.player.trim(), level_name: f.level.trim(),
              completed_on: f.date || null, video_url: video || null,
              rank_opinion: f.opinion ? Number(f.opinion) : null, notes: (f.notes || "").trim() || null
            })
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        }
        set(html`<h1>Thanks, ${f.player.trim()}!</h1>
          <p class="lead">Your completion of ${f.level.trim()} was sent. An admin will review it soon.</p>
          <a class="btn" href="#/submit" id="again">Send another</a>`);
        document.getElementById("again").addEventListener("click", e2 => { e2.preventDefault(); viewSubmit(); });
      } catch (ex) {
        err.textContent = "Couldn't send that. Check your details and try again. (" + ex.message + ")";
        btn.disabled = false;
      }
    });
  }

  // Small toast message ------------------------------------------------------
  function toast(msg) {
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 4000);
  }

  const DL = window.DL = {
    CFG, S, html, esc, safeUrl, fmtDate, fmtPts, tierFor, rankText, route, toast, set, raw: s => new Raw(s),
    onRender: fn => renderHooks.push(fn),
    refreshData: load
  };

  document.documentElement.dataset.theme = CFG.theme || "dark";
  const brand = document.querySelector(".brand"); if (brand) brand.textContent = CFG.siteName;

  async function start() {
    app.innerHTML = '<p class="status">Loading the list…</p>';
    try {
      await load();
      route();
      window.addEventListener("hashchange", route);
    } catch (err) {
      console.error(err);
      app.innerHTML = `<div class="error"><b>Couldn't load the list.</b>
        <p>The database may be paused or offline. Open your Supabase dashboard, check the project is running, then try again.</p>
        <p><small>${esc(err.message)}</small></p><button type="button" id="retry">Try again</button></div>`;
      document.getElementById("retry").addEventListener("click", start);
    }
  }
  start();
})();
