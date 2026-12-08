// Admin tools: sign-in, editing pop-ups and the request queue.
// Everything here is only a convenience: the database itself refuses
// changes from anyone who isn't a signed-in admin.
(() => {
  "use strict";
  const DL = window.DL;
  const { CFG, S, html, esc, safeUrl, rankText, raw } = DL;
  const SKEY = "dl_admin_session";
  let session = null, admin = false, pendingCount = 0;

  // ---------- session ----------
  const readStore = () => { try { return JSON.parse(localStorage.getItem(SKEY)); } catch { return null; } };
  const writeStore = s => { try { s ? localStorage.setItem(SKEY, JSON.stringify(s)) : localStorage.removeItem(SKEY); } catch { /* storage blocked */ } };
  const authHeaders = { apikey: CFG.publishableKey, "Content-Type": "application/json" };

  function setSession(j) {
    session = {
      access_token: j.access_token, refresh_token: j.refresh_token,
      expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
      email: (j.user && j.user.email) || (session && session.email) || ""
    };
    writeStore(session);
  }
  function dropSession() { session = null; admin = false; writeStore(null); }

  async function signIn(email, password) {
    const res = await fetch(`${CFG.supabaseUrl}/auth/v1/token?grant_type=password`, { method: "POST", headers: authHeaders, body: JSON.stringify({ email, password }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 400 ? "Wrong email or password." : (j.msg || j.error_description || j.message || "Sign in failed."));
    setSession(j);
  }
  async function refresh() {
    const res = await fetch(`${CFG.supabaseUrl}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers: authHeaders, body: JSON.stringify({ refresh_token: session.refresh_token }) });
    if (!res.ok) { dropSession(); throw new Error("Your session expired. Please sign in again."); }
    setSession(await res.json());
  }
  async function token() {
    if (!session) throw new Error("Please sign in first.");
    if (session.expires_at - 60 < Date.now() / 1000) await refresh();
    return session.access_token;
  }
  async function signOut() {
    try { await fetch(`${CFG.supabaseUrl}/auth/v1/logout`, { method: "POST", headers: { ...authHeaders, Authorization: "Bearer " + session.access_token } }); } catch { /* ignore */ }
    dropSession(); pendingCount = 0; fillSlots(); DL.route();
  }

  // ---------- database calls (signed in) ----------
  async function niceError(res) {
    let j = {}; try { j = await res.json(); } catch { /* no body */ }
    if (j.code === "23505") return "That name is already used by something else.";
    if (j.code === "23503") return "That can't be removed because other records still use it.";
    if (j.code === "23514") return "One of the values isn't allowed. Check the fields and try again.";
    if (j.code === "42501") return "You don't have permission to do that.";
    if (res.status === 401) return "Your session expired. Please sign in again.";
    return j.message || `Request failed (HTTP ${res.status}).`;
  }
  async function db(method, path, body, expectRows) {
    const t = await token();
    const res = await fetch(`${CFG.supabaseUrl}/rest/v1/${path}`, {
      method, headers: { ...authHeaders, Authorization: "Bearer " + t, Prefer: "return=representation" },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (!res.ok) throw new Error(await niceError(res));
    const text = await res.text();
    const out = text ? JSON.parse(text) : null;
    if (expectRows && Array.isArray(out) && out.length === 0) throw new Error("Nothing was changed. You may not be signed in as an admin.");
    return out;
  }
  const rpc = (name, args) => db("POST", "rpc/" + name, args);
  const blank = v => { v = (v ?? "").toString().trim(); return v === "" ? null : v; };

  async function checkAdmin() {
    admin = false;
    if (!session) return;
    try { admin = (await db("GET", "admins?select=user_id")).length > 0; }
    catch (e) { if (!session) return; }
    if (admin) await countPending();
  }
  async function countPending() {
    try { pendingCount = (await db("GET", "submission_requests?select=id&status=eq.pending")).length; } catch { pendingCount = 0; }
  }

  // ---------- pop-up forms ----------
  const COUNTRIES = "AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FO FR GA GB GD GE GH GI GL GM GN GQ GR GT GU GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NZ OM PA PE PF PG PH PK PL PR PS PT PW PY QA RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WS YE ZA ZM ZW".split(" ");
  const regionNames = (() => { try { return new Intl.DisplayNames(["en"], { type: "region" }); } catch { return null; } })();
  const countryOptions = () => [{ value: "", label: "Not set" }].concat(
    COUNTRIES.map(c => ({ value: c, label: regionNames ? regionNames.of(c) : c })).sort((a, b) => a.label.localeCompare(b.label)));

  function fieldHTML(f) {
    const common = `name="${esc(f.name)}"${f.required ? " required" : ""}${f.maxlength ? ` maxlength="${f.maxlength}"` : ""}`;
    let control;
    if (f.type === "textarea") control = `<textarea ${common} rows="3">${esc(f.value ?? "")}</textarea>`;
    else if (f.type === "select") control = `<select ${common}>${f.options.map(o => `<option value="${esc(o.value)}"${String(o.value) === String(f.value ?? "") ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select>`;
    else control = `<input ${common} type="${f.type || "text"}" value="${esc(f.value ?? "")}" autocomplete="off"${f.min != null ? ` min="${f.min}"` : ""}${f.max != null ? ` max="${f.max}"` : ""}${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ""}${f.list ? ` list="dl-${esc(f.name)}"` : ""}>` +
      (f.list ? `<datalist id="dl-${esc(f.name)}">${f.list.map(x => `<option value="${esc(x)}">`).join("")}</datalist>` : "");
    return `<label class="field"><span>${esc(f.label)}</span>${control}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</label>`;
  }

  // Generic form pop-up: describe fields, get the values back.
  function openForm({ title, intro, fields, submit = "Save", onSubmit }) {
    const d = document.createElement("dialog");
    d.className = "dlg";
    d.innerHTML = `<form><h2>${esc(title)}</h2>${intro ? `<p class="dlg-intro">${esc(intro)}</p>` : ""}
      ${fields.map(fieldHTML).join("")}
      <p class="form-error" role="alert"></p>
      <div class="dlg-actions"><button type="button" class="btn ghost" data-cancel>Cancel</button><button type="submit" class="btn">${esc(submit)}</button></div></form>`;
    document.body.appendChild(d);
    const form = d.querySelector("form"), err = d.querySelector(".form-error"), btn = form.querySelector("[type=submit]");
    d.querySelector("[data-cancel]").addEventListener("click", () => d.close());
    d.addEventListener("close", () => d.remove());
    form.addEventListener("submit", async e => {
      e.preventDefault(); err.textContent = ""; btn.disabled = true;
      try { await onSubmit(Object.fromEntries(new FormData(form))); d.close(); }
      catch (ex) { err.textContent = ex.message; btn.disabled = false; }
    });
    d.showModal();
    const first = form.querySelector("input,select,textarea"); if (first) first.focus();
  }

  function confirmBox({ title, message, confirm = "Confirm", danger = false }) {
    return new Promise(resolve => {
      const d = document.createElement("dialog");
      d.className = "dlg";
      d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p class="dlg-intro">${esc(message)}</p>
        <div class="dlg-actions"><button type="button" class="btn ghost" data-no>Cancel</button><button type="button" class="btn${danger ? " danger" : ""}" data-yes>${esc(confirm)}</button></div></form>`;
      document.body.appendChild(d);
      let answer = false;
      d.querySelector("[data-yes]").addEventListener("click", () => { answer = true; d.close(); });
      d.querySelector("[data-no]").addEventListener("click", () => d.close());
      d.addEventListener("close", () => { d.remove(); resolve(answer); });
      d.showModal();
      d.querySelector("[data-no]").focus();
    });
  }

  // After any change: re-read the data and redraw the current page.
  async function changed(msg, hash) {
    await DL.refreshData();
    await countPending();
    if (msg) DL.toast(msg);
    if (hash && location.hash !== hash) location.hash = hash; else DL.route(true);
  }
  const playerNames = () => S.players.map(p => p.name);

  // ---------- actions ----------
  const actions = {
    "add-level"(prefill = {}, requestId = null) {
      openForm({
        title: "Add a level", submit: "Add level",
        intro: "The verifier's completion is recorded too. Leave the rank empty to add it as legacy.",
        fields: [
          { name: "name", label: "Level name", required: true, maxlength: 100, value: prefill.name },
          { name: "creator", label: "Creator", maxlength: 100, value: prefill.creator },
          { name: "verifier", label: "Verifier", required: true, maxlength: 60, list: playerNames(), value: prefill.verifier, hint: "Pick an existing player or type a new name." },
          { name: "date", label: "Date verified", type: "date", value: prefill.date },
          { name: "video", label: "Verification video", type: "url", maxlength: 300, value: prefill.video },
          { name: "rank", label: "Rank on the list", type: "number", min: 1, max: 100, value: prefill.rank, hint: "Levels at or below this rank move down by one." },
          { name: "legacy", label: "Legacy position", type: "number", min: 1, hint: "Only used when the rank is empty. 1 = hardest legacy level. Empty = bottom of legacy." },
          { name: "notes", label: "Notes", type: "textarea", value: prefill.notes }
        ],
        onSubmit: async v => {
          const id = await rpc("add_level", { p_name: v.name, p_creator: blank(v.creator), p_verifier: v.verifier, p_date: blank(v.date), p_video: blank(v.video), p_rank: blank(v.rank) === null ? null : Number(v.rank), p_notes: blank(v.notes), p_request: requestId, p_legacy_rank: blank(v.rank) === null && blank(v.legacy) !== null ? Number(v.legacy) : null });
          await changed("Level added.", "#/level/" + id);
        }
      });
    },

    "edit-level"({ id }) {
      const l = S.byId.get(Number(id));
      const vid = S.players.find(p => p.name === l.verifier);
      openForm({
        title: "Edit " + l.name,
        fields: [
          { name: "name", label: "Level name", required: true, maxlength: 100, value: l.name },
          { name: "creator", label: "Creator", maxlength: 100, value: l.creator },
          { name: "verifier", label: "Verifier", type: "select", value: vid ? vid.id : "", options: [{ value: "", label: "Unknown" }].concat(S.players.map(p => ({ value: p.id, label: p.name }))) },
          { name: "date", label: "Date verified", type: "date", value: l.date_verified },
          { name: "notes", label: "Notes", type: "textarea", value: l.notes, hint: "Shown on the level page." }
        ],
        onSubmit: async v => {
          await db("PATCH", `levels?id=eq.${l.id}`, { name: v.name.trim(), creator: blank(v.creator), verifier_id: v.verifier ? Number(v.verifier) : null, date_verified: blank(v.date), notes: blank(v.notes) }, true);
          await changed("Level updated.");
        }
      });
    },

    "move-level"({ id }) {
      const l = S.byId.get(Number(id));
      openForm({
        title: "Move " + l.name, submit: "Move level",
        intro: `Currently ${rankText(l.list_rank)}${l.list_rank == null && l.legacy_rank ? ` (position ${l.legacy_rank} among legacy levels)` : ""}. Levels in between shift automatically, and the whole list is saved to the archive.`,
        fields: [
          { name: "rank", label: "New rank", type: "number", min: 1, max: 100, value: l.list_rank, hint: "Leave empty to make it a legacy level." },
          { name: "legacy", label: "Legacy position", type: "number", min: 1, value: l.legacy_rank, hint: "Only used for legacy levels. 1 = hardest legacy level. Empty = top of legacy when moving a level off the list." },
          { name: "note", label: "Reason (shown in the history)", maxlength: 200, placeholder: l.name + " moved because…" }
        ],
        onSubmit: async v => {
          const toLegacy = blank(v.rank) === null;
          await rpc("place_level", { p_level: l.id, p_new_rank: toLegacy ? null : Number(v.rank), p_note: blank(v.note), p_legacy_rank: toLegacy && blank(v.legacy) !== null ? Number(v.legacy) : null });
          await changed("Level moved.");
        }
      });
    },

    "add-completion"({ id }) {
      const l = S.byId.get(Number(id));
      openForm({
        title: "Add a completion of " + l.name, submit: "Add completion",
        fields: [
          { name: "player", label: "Player", required: true, maxlength: 60, list: playerNames(), hint: "Pick an existing player or type a new name." },
          { name: "date", label: "Date beaten", type: "date" },
          { name: "video", label: "Video link", type: "url", maxlength: 300 }
        ],
        onSubmit: async v => {
          await rpc("add_completion", { p_level: l.id, p_player: v.player, p_date: blank(v.date), p_video: blank(v.video) });
          await changed("Completion added.");
        }
      });
    },

    "edit-completion"({ sub }) {
      const s = S.subs.find(x => x.id === Number(sub));
      openForm({
        title: `${s.player.name} on ${s.level.name}`,
        fields: [
          { name: "date", label: "Date beaten", type: "date", value: s.completed_on },
          { name: "video", label: "Video link", type: "url", maxlength: 300, value: s.video_url }
        ],
        onSubmit: async v => {
          await db("PATCH", `submissions?id=eq.${s.id}`, { completed_on: blank(v.date), video_url: blank(v.video) }, true);
          await changed("Completion updated.");
        }
      });
    },

    async "remove-completion"({ sub }) {
      const s = S.subs.find(x => x.id === Number(sub));
      const isVerifier = s.level.verifier === s.player.name;
      const ok = await confirmBox({
        title: "Remove this completion?", danger: true, confirm: "Remove",
        message: `${s.player.name}'s completion of ${s.level.name} will be deleted and their points go down.` + (isVerifier ? " They are also the verifier of this level." : "")
      });
      if (!ok) return;
      try { await db("DELETE", `submissions?id=eq.${s.id}`, undefined, true); await changed("Completion removed."); }
      catch (e) { DL.toast(e.message); }
    },

    "edit-player"({ id }) {
      const p = S.players.find(x => x.id === Number(id));
      openForm({
        title: "Edit " + p.name,
        fields: [
          { name: "name", label: "Player name", required: true, maxlength: 60, value: p.name },
          { name: "nationality", label: "Country", type: "select", value: p.nationality || "", options: countryOptions() }
        ],
        onSubmit: async v => {
          const name = v.name.trim();
          await db("PATCH", `players?id=eq.${p.id}`, { name, nationality: v.nationality || null }, true);
          await changed("Player updated.", "#/player/" + encodeURIComponent(name));
        }
      });
    },

    "snapshot"() {
      openForm({
        title: "Save a snapshot", submit: "Save snapshot",
        intro: "Saves the whole list as it is right now. Moves already do this automatically; use this after renaming levels or other edits.",
        fields: [{ name: "reason", label: "Reason", maxlength: 200, placeholder: "e.g. Renamed levels" }],
        onSubmit: async v => { await rpc("take_snapshot", { p_reason: blank(v.reason) || "Manual snapshot" }); await changed("Snapshot saved."); }
      });
    },

    "sign-out"() { signOut(); }
  };

  document.addEventListener("click", e => {
    const b = e.target.closest("[data-act]");
    if (!b || !admin) return;
    const fn = actions[b.dataset.act];
    if (fn) { e.preventDefault(); fn({ ...b.dataset }); }
  });

  // ---------- buttons injected into the public pages ----------
  const btn = (act, label, data = {}, cls = "") =>
    `<button type="button" class="btn small ${cls}" data-act="${act}"${Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join("")}>${esc(label)}</button>`;

  function fillSlots() {
    document.querySelectorAll("[data-slot]").forEach(el => {
      const kind = el.dataset.slot;
      if (!admin) { el.innerHTML = ""; return; }
      if (kind === "nav-admin") el.innerHTML = `<a href="#/admin" data-nav="admin">Admin${pendingCount ? ` <b class="count-badge">${pendingCount}</b>` : ""}</a>`;
      else if (kind === "list-tools") el.innerHTML = `<section class="panel"><h2>Admin</h2><div class="panel-body"><div class="toolbar">${btn("add-level", "Add a level")}</div></div></section>`;
      else if (kind === "level-tools") el.innerHTML = `<div class="toolbar">${btn("edit-level", "Edit details", { id: el.dataset.level })}${btn("move-level", "Move on the list", { id: el.dataset.level })}${btn("add-completion", "Add a completion", { id: el.dataset.level })}</div>`;
      else if (kind === "player-tools") el.innerHTML = `<div class="toolbar">${btn("edit-player", "Edit player", { id: el.dataset.player })}</div>`;
      else if (kind === "victor") el.innerHTML = ` ${btn("edit-completion", "Edit", { sub: el.dataset.sub }, "ghost")}${btn("remove-completion", "Remove", { sub: el.dataset.sub }, "ghost danger-text")}`;
    });
    const cur = location.hash.replace(/^#\/?/, "").split("/")[0];
    document.querySelectorAll("[data-nav]").forEach(a => { if (a.dataset.nav === "admin") { if (cur === "admin") a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); } });
  }
  DL.onRender(fillSlots);

  // ---------- the #/admin page ----------
  const matchLevel = name => S.levels.find(l => l.name.toLowerCase() === (name || "").trim().toLowerCase());
  const matchPlayer = name => S.players.find(p => p.name.toLowerCase() === (name || "").trim().toLowerCase());
  const when = iso => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

  function loginView(message) {
    DL.set(html`<h1>Admin sign in</h1>
      <form id="login" class="form narrow">
        <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="username"></label>
        <label class="field"><span>Password</span><input name="password" type="password" required autocomplete="current-password"></label>
        <p class="form-error" role="alert">${message || ""}</p>
        <button class="btn" type="submit">Sign in</button>
      </form>`);
    document.title = "Admin · " + CFG.siteName;
    const form = document.getElementById("login");
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const err = form.querySelector(".form-error"), b = form.querySelector("[type=submit]");
      err.textContent = ""; b.disabled = true;
      try {
        await signIn(form.email.value.trim(), form.password.value);
        await checkAdmin();
        fillSlots();
        await adminView();
      } catch (ex) { err.textContent = ex.message; b.disabled = false; }
    });
  }

  function requestCard(r) {
    const lvl = matchLevel(r.level_name), ply = matchPlayer(r.player_name);
    return html`<article class="req" data-req="${r.id}">
      <p class="req-meta"><b>${r.player_name}</b> sent this on ${when(r.created_at)}</p>
      <div class="req-grid">
        <label class="field"><span>Player</span><input name="player" value="${r.player_name}" maxlength="60" list="dl-req-players"><small data-hint="player">${ply ? "Existing player" : "New player will be created"}</small></label>
        <label class="field"><span>Level</span><input name="level" value="${r.level_name}" maxlength="100" list="dl-req-levels"><small data-hint="level">${lvl ? "On the list: " + rankText(lvl.list_rank) : "Not on the list yet"}</small></label>
        <label class="field"><span>Date beaten</span><input name="date" type="date" value="${r.completed_on || ""}"></label>
        <label class="field"><span>Video link</span><input name="video" type="url" value="${r.video_url || ""}" maxlength="300"></label>
      </div>
      ${r.video_url && safeUrl(r.video_url) ? html`<p class="req-extra"><a href="${safeUrl(r.video_url)}" target="_blank" rel="noopener">Open the video</a></p>` : ""}
      ${r.rank_opinion ? html`<p class="req-extra">Rank opinion: ${r.rank_opinion}</p>` : ""}
      ${r.notes ? html`<p class="req-extra note">${r.notes}</p>` : ""}
      <p class="form-error" role="alert"></p>
      <div class="req-actions">
        <button type="button" class="btn small" data-do="approve">Approve</button>
        <button type="button" class="btn small ghost" data-do="addlevel">Add this level first</button>
        <button type="button" class="btn small ghost danger-text" data-do="reject">Reject</button>
      </div></article>`;
  }

  async function adminView() {
    document.title = "Admin · " + CFG.siteName;
    if (!session) return loginView();
    if (!admin) await checkAdmin();
    if (!admin) {
      DL.set(html`<h1>Admin</h1><p class="lead">You're signed in as ${session.email}, but this account isn't an admin for the list.</p>
        <button class="btn" type="button" data-act="sign-out" id="so">Sign out</button>`);
      document.getElementById("so").addEventListener("click", signOut); return;
    }
    DL.set(html`<p class="status">Loading requests…</p>`);
    let reqs = [], snaps = [];
    try {
      reqs = await db("GET", "submission_requests?select=*&status=eq.pending&order=created_at.asc");
      snaps = await db("GET", "list_snapshots?select=id,taken_at,reason&order=id.desc&limit=8");
    } catch (e) { DL.set(html`<div class="error"><b>Couldn't load admin data.</b><p>${e.message}</p><button class="btn" type="button" id="re">Try again</button></div>`); document.getElementById("re").addEventListener("click", adminView); return; }
    pendingCount = reqs.length; fillSlots();

    DL.set(html`
      <div class="admin-head"><h1>Admin</h1><p>Signed in as ${session.email} <button type="button" class="btn small ghost" id="so">Sign out</button></p></div>
      <div class="toolbar">${raw(btn("add-level", "Add a level"))}${raw(btn("snapshot", "Save a snapshot"))}</div>
      <h2>Requests ${reqs.length ? html`<span class="count-badge">${reqs.length}</span>` : ""}</h2>
      <datalist id="dl-req-players">${S.players.map(p => html`<option value="${p.name}">`)}</datalist>
      <datalist id="dl-req-levels">${S.levels.map(l => html`<option value="${l.name}">`)}</datalist>
      ${reqs.length ? html`<div class="reqs">${reqs.map(requestCard)}</div>` : html`<p class="empty">No pending requests. New ones from the Submit page will show up here.</p>`}
      <h2>Recent list changes</h2>
      ${snaps.length ? html`<div class="table-wrap"><table><thead><tr><th>Date</th><th>What changed</th></tr></thead>
        <tbody>${snaps.map(s => html`<tr><td>${when(s.taken_at)}</td><td>${s.reason || ""}</td></tr>`)}</tbody></table></div>` : ""}`);
    document.getElementById("so").addEventListener("click", signOut);
    wireRequests(reqs);
  }

  function wireRequests(reqs) {
    document.querySelectorAll(".req").forEach(card => {
      const id = Number(card.dataset.req), r = reqs.find(x => x.id === id);
      const val = n => card.querySelector(`[name=${n}]`).value;
      const err = card.querySelector(".form-error");
      const approve = card.querySelector('[data-do=approve]'), addLevel = card.querySelector('[data-do=addlevel]');
      const refreshHints = () => {
        const lvl = matchLevel(val("level")), ply = matchPlayer(val("player"));
        card.querySelector('[data-hint=level]').textContent = lvl ? "On the list: " + rankText(lvl.list_rank) : "Not on the list yet";
        card.querySelector('[data-hint=player]').textContent = ply ? "Existing player" : "New player will be created";
        approve.hidden = !lvl; addLevel.hidden = !!lvl;
      };
      card.addEventListener("input", refreshHints); refreshHints();

      approve.addEventListener("click", async () => {
        err.textContent = ""; approve.disabled = true;
        try {
          await rpc("approve_request", { p_request: id, p_player: val("player"), p_level: val("level"), p_date: blank(val("date")), p_video: blank(val("video")) });
          await DL.refreshData(); DL.toast("Approved."); await adminView();
        } catch (e) { err.textContent = e.message; approve.disabled = false; }
      });
      addLevel.addEventListener("click", () => actions["add-level"]({
        name: val("level").trim(), verifier: val("player").trim(), date: val("date"), video: val("video"), rank: r.rank_opinion || ""
      }, id));
      card.querySelector('[data-do=reject]').addEventListener("click", async () => {
        const ok = await confirmBox({ title: "Reject this request?", message: `${r.player_name}'s submission for ${r.level_name} will be marked as rejected.`, confirm: "Reject", danger: true });
        if (!ok) return;
        try { await db("PATCH", `submission_requests?id=eq.${id}`, { status: "rejected" }, true); DL.toast("Rejected."); await adminView(); }
        catch (e) { err.textContent = e.message; }
      });
    });
  }

  DL.adminView = adminView;

  // ---------- start: restore a saved session ----------
  (async () => {
    session = readStore();
    if (!session) return;
    try { await token(); await checkAdmin(); } catch { dropSession(); }
    fillSlots();
  })();
})();
