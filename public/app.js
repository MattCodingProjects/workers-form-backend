const $ = (sel) => document.querySelector(sel);

const state = { user: null, currentForm: null, showSpam: false };

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 401 && path !== "/api/me") {
    showLogin();
    throw new Error("Unauthorized");
  }
  return res;
}

function show(viewId) {
  for (const id of ["view-login", "view-forms", "view-detail"]) {
    $("#" + id).hidden = id !== viewId;
  }
}

function esc(s) {
  const div = document.createElement("div");
  div.textContent = String(s);
  return div.innerHTML;
}

// ---------- Login ----------

function showLogin() {
  state.user = null;
  $("#user-area").hidden = true;
  show("view-login");
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#login-error").hidden = true;
  const res = await api("/api/login", {
    method: "POST",
    body: JSON.stringify({
      email: $("#login-email").value,
      password: $("#login-password").value,
    }),
  });
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({ error: "Login failed" }));
    $("#login-error").textContent = error || "Login failed";
    $("#login-error").hidden = false;
    return;
  }
  state.user = await res.json();
  enterApp();
});

$("#logout-btn").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  showLogin();
});

function enterApp() {
  $("#user-name").textContent = state.user.name;
  $("#user-area").hidden = false;
  loadForms();
}

// ---------- Forms list ----------

async function loadForms() {
  show("view-forms");
  const res = await api("/api/forms");
  const { forms } = await res.json();
  const list = $("#forms-list");
  if (forms.length === 0) {
    list.innerHTML = '<p class="empty">No forms yet. Create your first one!</p>';
    return;
  }
  list.innerHTML = forms
    .map(
      (f) => `
      <div class="card form-card" data-id="${f.id}" data-name="${esc(f.name)}" data-key="${f.access_key}" data-spam="${f.spam_count}">
        <div class="row-between">
          <strong>${esc(f.name)}</strong>
          <span>${f.submission_count} submission${f.submission_count === 1 ? "" : "s"}${
            f.unread_count > 0 ? `<span class="badge">${f.unread_count} new</span>` : ""
          }</span>
        </div>
        <div class="meta">Notifies ${esc(f.notify_email)} · created ${f.created_at}${
          f.spam_count > 0 ? ` · ${f.spam_count} spam` : ""
        }</div>
      </div>`
    )
    .join("");
  for (const card of list.querySelectorAll(".form-card")) {
    card.addEventListener("click", () =>
      openForm({
        id: Number(card.dataset.id),
        name: card.dataset.name,
        access_key: card.dataset.key,
        spam_count: Number(card.dataset.spam),
      })
    );
  }
}

$("#new-form-btn").addEventListener("click", () => {
  $("#create-form").hidden = false;
  $("#form-name").focus();
});
$("#create-cancel").addEventListener("click", () => {
  $("#create-form").hidden = true;
});

$("#create-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const res = await api("/api/forms", {
    method: "POST",
    body: JSON.stringify({
      name: $("#form-name").value,
      notify_email: $("#form-notify").value,
    }),
  });
  if (res.ok) {
    $("#create-form").hidden = true;
    $("#form-name").value = "";
    $("#form-notify").value = "";
    loadForms();
  }
});

// ---------- Form detail ----------

function snippetFor(accessKey) {
  const base = location.origin;
  return `<form action="${base}/api/submit" method="POST">
  <input type="hidden" name="access_key" value="${accessKey}">
  <!-- Honeypot: humans never see or fill this; bots that do are flagged as spam. -->
  <input type="text" name="botcheck" style="display:none" tabindex="-1" autocomplete="off">

  <!-- Optional: send visitors to your own thank-you page after they submit -->
  <!-- <input type="hidden" name="redirect" value="https://yoursite.com/thank-you"> -->

  <!-- Add, remove, or rename any fields below. Every field is emailed to you
       and shown in the dashboard. Keep an "email" field to enable reply-to. -->
  <input type="text" name="name" placeholder="Your name" required>
  <input type="email" name="email" placeholder="Your email" required>
  <textarea name="message" placeholder="Your message" required></textarea>

  <button type="submit">Send</button>
</form>`;
}

async function openForm(form) {
  state.currentForm = form;
  show("view-detail");
  $("#detail-title").textContent = form.name;
  $("#snippet").textContent = snippetFor(form.access_key);
  $("#csv-link").href = `/api/forms/${form.id}/submissions.csv`;
  state.showSpam = false;
  updateTabs();
  await loadSubmissions();
}

function updateTabs() {
  $("#tab-inbox").classList.toggle("active", !state.showSpam);
  $("#tab-spam").classList.toggle("active", state.showSpam);
  $("#spam-help").hidden = !state.showSpam;
  const n = state.currentForm.spam_count || 0;
  $("#spam-count").textContent = n > 0 ? `(${n})` : "";
}

$("#tab-inbox").addEventListener("click", () => {
  state.showSpam = false;
  updateTabs();
  loadSubmissions();
});
$("#tab-spam").addEventListener("click", () => {
  state.showSpam = true;
  updateTabs();
  loadSubmissions();
});

const REASON_LABELS = {
  honeypot: "filled the hidden field",
  link: "contains a link",
  "repeated-text": "same text pasted into several fields",
  manual: "marked by you",
};

async function loadSubmissions() {
  const query = state.showSpam ? "?spam=1" : "";
  const res = await api(`/api/forms/${state.currentForm.id}/submissions${query}`);
  const { submissions } = await res.json();
  const list = $("#submissions-list");
  if (submissions.length === 0) {
    list.innerHTML = state.showSpam
      ? '<p class="empty">No spam caught.</p>'
      : '<p class="empty">No submissions yet.</p>';
    return;
  }
  list.innerHTML = submissions
    .map(
      (s) => `
      <div class="card submission ${s.is_read || s.is_spam ? "" : "unread"}" data-id="${s.id}">
        ${
          s.is_spam
            ? `<div class="spam-reason">Spam: ${esc(REASON_LABELS[s.spam_reason] || s.spam_reason || "flagged")}</div>`
            : ""
        }
        <dl>
          ${Object.entries(s.payload)
            .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
            .join("")}
        </dl>
        <div class="sub-meta">
          ${s.created_at} UTC${s.source_url ? ` · from ${esc(s.source_url)}` : ""}
        </div>
        <div class="actions">
          ${s.is_read || s.is_spam ? "" : '<button class="btn btn-ghost mark-read">Mark read</button>'}
          ${
            s.is_spam
              ? '<button class="btn btn-ghost not-spam">Not spam</button>'
              : '<button class="btn btn-ghost mark-spam">Mark as spam</button>'
          }
          <button class="btn btn-ghost delete-sub">Delete</button>
        </div>
      </div>`
    )
    .join("");
  for (const el of list.querySelectorAll(".mark-read")) {
    el.addEventListener("click", async (e) => {
      const id = e.target.closest(".submission").dataset.id;
      await api(`/api/submissions/${id}/read`, { method: "POST" });
      loadSubmissions();
    });
  }
  for (const el of list.querySelectorAll(".not-spam, .mark-spam")) {
    el.addEventListener("click", async (e) => {
      const id = e.target.closest(".submission").dataset.id;
      const isSpam = e.target.classList.contains("mark-spam");
      await api(`/api/submissions/${id}/spam`, {
        method: "POST",
        body: JSON.stringify({ is_spam: isSpam }),
      });
      state.currentForm.spam_count = (state.currentForm.spam_count || 0) + (isSpam ? 1 : -1);
      updateTabs();
      loadSubmissions();
    });
  }
  for (const el of list.querySelectorAll(".delete-sub")) {
    el.addEventListener("click", async (e) => {
      if (!confirm("Delete this submission?")) return;
      const id = e.target.closest(".submission").dataset.id;
      await api(`/api/submissions/${id}`, { method: "DELETE" });
      loadSubmissions();
    });
  }
}

$("#back-btn").addEventListener("click", loadForms);

$("#copy-snippet").addEventListener("click", () => {
  navigator.clipboard.writeText($("#snippet").textContent);
  $("#copy-snippet").textContent = "Copied!";
  setTimeout(() => ($("#copy-snippet").textContent = "Copy snippet"), 1500);
});

$("#delete-form-btn").addEventListener("click", async () => {
  if (!confirm(`Delete "${state.currentForm.name}" and all its submissions?`)) return;
  await api(`/api/forms/${state.currentForm.id}`, { method: "DELETE" });
  loadForms();
});

// ---------- Boot ----------

(async function boot() {
  const res = await fetch("/api/me");
  if (res.ok) {
    state.user = await res.json();
    enterApp();
  } else {
    showLogin();
  }
})();
